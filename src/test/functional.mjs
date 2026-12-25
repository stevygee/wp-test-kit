// Run the functional tests, all or by suite.
//
//   test:functional                     all suites
//   test:functional catalog cart        the named suites
//   test:functional changed             suites for the uncommitted changes (incl. untracked files)
//   test:functional changed:main        … for the changes since branching off main, plus uncommitted ones
//   test:functional list                list the suites
//
// Other arguments go to Playwright, e.g. `product --project desktop`.
// Tests that change the database (the specs in config.functional.groups) run
// as a second step, one at a time per group, the groups side by side;
// `--project mutating` runs only those.
//
// Suites ({ name: { description, specs: [ 'spec name without .spec.mjs' ] } })
// and the changed file → suite rules ([{ match: RegExp, suites: [] | ( match ) => [], hint? }],
// first match wins) come from config.functional.
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, config } from '../config.mjs';
import { isInteractive, waitForTurn } from '../queue.mjs';

const HINTS = {
	visual: 'npm run test:visual (layout or templates changed)',
	smoke: 'npm run test:smoke (changed code has no functional suite yet)',
};

/** { suites: Set, hints: Set } for a list of changed paths. */
export function suitesFor( paths, rules = config.functional.rules ) {
	const suites = new Set();
	const hints = new Set();
	for ( const path of paths ) {
		for ( const rule of rules ) {
			const m = path.match( rule.match );
			if ( ! m ) {
				continue;
			}
			const found = typeof rule.suites === 'function' ? rule.suites( m ) : rule.suites;
			found.forEach( ( s ) => suites.add( s ) );
			if ( rule.hint ) {
				hints.add( rule.hint );
			}
			break;
		}
	}
	return { suites, hints };
}

const git = ( args ) => execFileSync( 'git', args, { cwd: ROOT, encoding: 'utf8' } ).split( '\n' ).filter( Boolean );

/** Changed paths: uncommitted (staged, unstaged, untracked), plus commits since `base` if given. */
function changedFiles( base ) {
	const files = [
		...git( [ 'diff', '--name-only', 'HEAD' ] ),
		...git( [ 'ls-files', '--others', '--exclude-standard' ] ),
		...( base ? git( [ 'diff', '--name-only', `${ base }...HEAD` ] ) : [] ),
	];
	return [ ...new Set( files ) ];
}

export default function functional( args ) {
	const { suites: SUITES, groups: GROUPS, dir } = config.functional;
	const specDir = join( ROOT, dir );

	// Every spec file must belong to a suite, or `changed` and suite runs would miss it.
	const inSuites = new Set( Object.values( SUITES ).flatMap( ( s ) => s.specs ) );
	const allSpecs = readdirSync( specDir, { recursive: true } ).filter( ( f ) => f.endsWith( '.spec.mjs' ) ).map( ( f ) => f.replace( '.spec.mjs', '' ) );
	const orphans = allSpecs.filter( ( s ) => ! inSuites.has( s ) );
	if ( orphans.length ) {
		console.error( `Not in any suite (add to the functional suites): ${ orphans.join( ', ' ) }` );
		process.exit( 1 );
	}

	const selected = new Set();
	const passThrough = [];
	let hints = new Set();

	for ( const arg of args ) {
		if ( arg === 'list' ) {
			for ( const [ name, suite ] of Object.entries( SUITES ) ) {
				console.log( `${ name.padEnd( 8 ) } ${ suite.description ?? '' }\n         ${ suite.specs.map( ( s ) => `${ s }.spec.mjs` ).join( ', ' ) }` );
			}
			process.exit( 0 );
		} else if ( arg === 'all' ) {
			Object.keys( SUITES ).forEach( ( s ) => selected.add( s ) );
		} else if ( SUITES[ arg ] ) {
			selected.add( arg );
		} else if ( arg === 'changed' || arg.startsWith( 'changed:' ) ) {
			const files = changedFiles( arg.split( ':' )[ 1 ] );
			const result = suitesFor( files );
			console.log( `Changed files: ${ files.length ? files.join( ', ' ) : 'none' }` );
			result.suites.forEach( ( s ) => selected.add( s ) );
			hints = result.hints;
			if ( ! result.suites.size ) {
				console.log( 'No functional suite covers these changes.' );
			}
		} else {
			passThrough.push( arg );
		}
	}

	const changedMode = args.some( ( a ) => a.startsWith( 'changed' ) );
	if ( changedMode && ! selected.size ) {
		for ( const hint of hints ) {
			console.log( `Consider: ${ HINTS[ hint ] ?? hint }` );
		}
		process.exit( 0 );
	}

	const suites = selected.size ? [ ...selected ] : Object.keys( SUITES );
	const specs = [ ...new Set( suites.flatMap( ( s ) => SUITES[ s ].specs ) ) ];
	console.log( `Suites: ${ suites.join( ', ' ) }${ selected.size ? '' : ' (all)' }` );

	// Two steps: the read-only tests in parallel, then the ones that change the
	// database (one Playwright project per group, side by side). A --project
	// argument picks the steps it names ("mutating" means all groups).
	const groupProjects = Object.keys( GROUPS );
	const mutating = new Set( Object.values( GROUPS ).flat() );
	const projects = passThrough.flatMap( ( a, i ) => ( a === '--project' ? [ passThrough[ i + 1 ] ] : a.startsWith( '--project=' ) ? [ a.slice( 10 ) ] : [] ) );
	const rest = passThrough.filter( ( a, i ) => a !== '--project' && passThrough[ i - 1 ] !== '--project' && ! a.startsWith( '--project=' ) );
	const file = ( s ) => join( dir, `${ s }.spec.mjs` );
	const steps = [
		{ specs: specs.filter( ( s ) => ! mutating.has( s ) ), projects: projects.length ? projects.filter( ( p ) => ! groupProjects.includes( p ) && p !== 'mutating' ) : [ 'desktop', 'mobile' ] },
		{ specs: specs.filter( ( s ) => mutating.has( s ) ), projects: ! projects.length || projects.includes( 'mutating' ) ? groupProjects : projects.filter( ( p ) => groupProjects.includes( p ) ) },
	].filter( ( step ) => step.specs.length && step.projects.length );

	// One turn for both steps; the config would only wait for the first.
	if ( steps.length && ! isInteractive( rest ) ) {
		waitForTurn( 'functional' );
	}
	let status = 0;
	for ( const step of steps ) {
		const run = spawnSync( 'npx', [ 'playwright', 'test', '-c', config.functional.config, ...step.specs.map( file ), ...step.projects.flatMap( ( p ) => [ '--project', p ] ), '--no-deps', ...rest ], { cwd: ROOT, stdio: 'inherit' } );
		status ||= run.status ?? 1;
	}
	for ( const hint of hints ) {
		console.log( `Consider also: ${ HINTS[ hint ] ?? hint }` );
	}
	process.exit( status );
}
