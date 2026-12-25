// Decides which runs may work at the same time, across all projects, because
// they share the computer. Each run leaves a ticket in ~/.wp-test-kit/running/,
// numbered in the order they were called, and waits for earlier ones:
//
//   - at most two runs at a time (TK_PARALLEL changes that)
//   - never the same suite of the same project twice
//   - `alone`: nothing else runs next to it
//
// A run only looks at the tickets before its own, so no lock is needed.
import { execFileSync } from 'node:child_process';
import { linkSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { ROOT } from './config.mjs';

/** Not in config.store, which can differ between projects. */
const DIR = join( homedir(), '.wp-test-kit', 'running' );
const POLL_MS = 500;

/** Set while a run has its turn. Playwright's workers and child processes inherit it. */
const HAS_TURN = 'TK_HAS_TURN';

const pause = ( ms ) => Atomics.wait( new Int32Array( new SharedArrayBuffer( 4 ) ), 0, 0, ms );

/** playwright.visual.config.mjs → visual, playwright.config.mjs → smoke */
export function suiteOf( configFile ) {
	const name = basename( configFile ).match( /^(?:playwright\.)?([\w.-]+)\.config\.\w+$/ )?.[ 1 ];
	return ! name || name === 'playwright' ? 'smoke' : name;
}

/** Whether these Playwright arguments only list tests or open the UI. */
export const isInteractive = ( args ) => args.some( ( arg ) => arg === '--list' || arg.startsWith( '--ui' ) );

/**
 * { pid: start time } of the processes that exist, or null where `ps` doesn't
 * work. A crashed run's process ID can belong to another program later, but
 * that one started at another time.
 */
function startTimes( pids ) {
	let output;
	try {
		output = execFileSync( 'ps', [ '-o', 'pid=,stat=,lstart=', '-p', pids.join( ',' ) ], {
			encoding: 'utf8',
			env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
			stdio: [ 'ignore', 'pipe', 'ignore' ],
		} );
	} catch ( error ) {
		if ( error.status !== 1 ) {
			return null;
		}
		output = error.stdout; // Some or all of them don't exist.
	}
	const lines = [ ...output.matchAll( /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/gm ) ];
	return Object.fromEntries( lines.filter( ( [ , , stat ] ) => ! stat.startsWith( 'Z' ) ).map( ( [ , pid, , start ] ) => [ pid, Date.parse( `${ start } UTC` ) ] ) );
}

function isRunning( pid ) {
	try {
		return process.kill( pid, 0 ); // Only checks.
	} catch ( error ) {
		return error.code === 'EPERM';
	}
}

/** The tickets of existing runs, in order. Deletes those of runs that crashed. */
function readTickets() {
	const tickets = readdirSync( DIR ).filter( ( name ) => /^\d+\.json$/.test( name ) ).flatMap( ( name ) => {
		try {
			return [ { ...JSON.parse( readFileSync( join( DIR, name ), 'utf8' ) ), number: parseInt( name, 10 ) } ];
		} catch {
			return []; // Finished in the meantime.
		}
	} );
	if ( ! tickets.length ) {
		return [];
	}
	const starts = startTimes( tickets.map( ( { pid } ) => pid ) );
	// Linux rounds the start time differently each time.
	const exists = ( { pid, start } ) => starts ? Math.abs( starts[ pid ] - start ) <= 2000 : isRunning( pid );
	tickets.filter( ( ticket ) => ! exists( ticket ) ).forEach( removeTicket );
	return tickets.filter( exists ).sort( ( a, b ) => a.number - b.number );
}

const removeTicket = ( { number } ) => rmSync( join( DIR, `${ number }.json` ), { force: true } );

/** Adds a ticket after all others. Numbers are times, so they are never used again. */
function addTicket( ticket ) {
	const draft = join( DIR, `${ process.pid }.tmp` );
	writeFileSync( draft, JSON.stringify( ticket ) );
	try {
		for ( ;; ) {
			const number = Math.max( Date.now(), ...readTickets().map( ( other ) => other.number + 1 ) );
			try {
				linkSync( draft, join( DIR, `${ number }.json` ) ); // Fails if another run was faster.
				return { ...ticket, number };
			} catch ( error ) {
				if ( error.code !== 'EEXIST' ) {
					throw error;
				}
			}
		}
	} finally {
		rmSync( draft, { force: true } );
	}
}

/** Which of the earlier runs have to finish first. */
function blockers( ticket, earlier ) {
	const limit = Math.max( 1, parseInt( process.env.TK_PARALLEL, 10 ) || 2 );
	return ticket.alone || earlier.length >= limit
		? earlier
		: earlier.filter( ( other ) => other.alone || ( other.root === ticket.root && other.suite === ticket.suite ) );
}

/**
 * Wait until this run may start. It keeps its turn until the process ends.
 * Blocks the process, because Playwright's config functions can't wait otherwise.
 */
export function waitForTurn( suite, { alone = false } = {} ) {
	if ( process.env[ HAS_TURN ] ) {
		return;
	}
	mkdirSync( DIR, { recursive: true } );
	const ticket = addTicket( { pid: process.pid, start: startTimes( [ process.pid ] )?.[ process.pid ], root: ROOT, suite, alone } );
	process.on( 'exit', () => removeTicket( ticket ) );

	let shown = '';
	for ( ;; ) {
		const before = blockers( ticket, readTickets().filter( ( { number } ) => number < ticket.number ) );
		if ( ! before.length ) {
			break;
		}
		const names = before.map( ( other ) => `${ other.suite } (${ basename( other.root ) })` ).join( ', ' );
		if ( names !== shown ) {
			console.error( `${ suite } is waiting for ${ names }` ); // stdout may be a report
			shown = names;
		}
		pause( POLL_MS );
	}
	process.env[ HAS_TURN ] = '1';
}
