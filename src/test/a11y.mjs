// Lighthouse accessibility audits of all pages of a site, plus the newest entry
// of other post types, on mobile and desktop. Without --site it tests the local
// site; the project's config names others (`a11y.sites`), so this also works
// where there is no wp-env, e.g. in CI against a staging site.
//
//   wp-test-kit test:a11y [--site <name>] [--device mobile|desktop] [--filter <text>]
//                         [--limit <n>] [--workers <n>] [--baseline] [--update-baseline]
//
// Writes env/a11y/<site>-<date>/index.html. Exit code 1 when a page couldn't be
// tested, or with --baseline when there are issues that aren't in the baseline.
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { A11Y_DIR, ROOT, SITE_URL, config } from '../config.mjs';
import { groupIssues, markNewIssues, renderSummary, toBaseline } from '../a11y/report.mjs';
import { waitForTurn } from '../queue.mjs';
import { loadLighthouse } from '../a11y/lighthouse.mjs';
import { chromium } from '../playwright/pw.mjs';

const DEVICES = [ 'mobile', 'desktop' ];
const MAX_WORKERS = 10;
// Fast, but still only a handful of visitors for the server.
const DEFAULT_WORKERS = Math.min( 6, availableParallelism() );

const siteNames = () => [ 'local', ...Object.keys( config.a11y.sites ) ];

const usage = () => `Usage: npm run test:a11y -- [options]

  --site <${ siteNames().join( '|' ) }>  Site to test (default: local)
  --device <${ DEVICES.join( '|' ) }>  Test only one device (default: both)
  --filter <text>            Only pages whose path contains the text
  --limit <number>           Only the first <number> pages
  --workers <number>         Parallel audits, 1 to ${ MAX_WORKERS } (default: ${ DEFAULT_WORKERS })
  --baseline                 Fail on issues that are not in ${ config.a11y.baseline }
  --update-baseline          Write the issues found to that file`;

function readOptions( args ) {
	const { values } = parseArgs( {
		args,
		options: {
			site: { type: 'string', default: 'local' },
			device: { type: 'string' },
			filter: { type: 'string', default: '' },
			limit: { type: 'string' },
			workers: { type: 'string', default: String( DEFAULT_WORKERS ) },
			baseline: { type: 'boolean', default: false },
			'update-baseline': { type: 'boolean', default: false },
			help: { type: 'boolean', short: 'h', default: false },
		},
	} );

	const check = ( valid, message ) => {
		if ( ! valid ) {
			throw new Error( `${ message }\n\n${ usage() }` );
		}
	};
	check( siteNames().includes( values.site ), `Unknown site "${ values.site }" (add it to a11y.sites in the config).` );
	check( values.device === undefined || DEVICES.includes( values.device ), `Unknown device "${ values.device }".` );
	check( values.limit === undefined || /^[1-9]\d*$/.test( values.limit ), '--limit must be a positive number.' );
	check( /^\d+$/.test( values.workers ) && values.workers >= 1 && values.workers <= MAX_WORKERS, `--workers must be between 1 and ${ MAX_WORKERS }.` );
	check( ! values[ 'update-baseline' ] || ! ( values.device || values.filter || values.limit ), '--update-baseline needs a full run, without --device, --filter or --limit.' );
	return values;
}

/** { name, url, login? }: the login comes from <auth>_USER and <auth>_PASSWORD. */
function getSite( name ) {
	if ( name === 'local' ) {
		return { name, url: SITE_URL };
	}
	const entry = config.a11y.sites[ name ];
	const { url, auth } = typeof entry === 'string' ? { url: entry } : entry;
	if ( ! auth ) {
		return { name, url };
	}
	const username = process.env[ `${ auth }_USER` ];
	const password = process.env[ `${ auth }_PASSWORD` ];
	if ( ! username || ! password ) {
		throw new Error( `Set ${ auth }_USER and ${ auth }_PASSWORD to test the ${ name } site.` );
	}
	return { name, url, login: { username, password } };
}

async function fetchLinks( { url, login }, restBase, query ) {
	const endpoint = `${ url }/wp-json/wp/v2/${ restBase }?${ query }&_fields=link`;
	const headers = login && {
		Authorization: `Basic ${ Buffer.from( `${ login.username }:${ login.password }` ).toString( 'base64' ) }`,
	};
	const response = await fetch( endpoint, { headers, signal: AbortSignal.timeout( 30_000 ) } );
	if ( ! response.ok ) {
		throw new Error( `${ endpoint } returned HTTP ${ response.status }` );
	}
	return {
		links: ( await response.json() ).map( ( { link } ) => link ),
		totalPages: Number( response.headers.get( 'x-wp-totalpages' ) ) || 1,
	};
}

/**
 * All pages, then the newest entry of each post type in the config. From the
 * REST API, because sitemaps can leave out pages (noindex, the posts page).
 */
async function fetchUrls( site ) {
	const pages = [];
	let totalPages = 1;
	for ( let page = 1; page <= totalPages; page++ ) {
		const result = await fetchLinks( site, 'pages', `per_page=100&page=${ page }` );
		totalPages = result.totalPages;
		pages.push( ...result.links );
	}

	const newest = await Promise.all( config.a11y.postTypes.map( async ( restBase ) => {
		const { links } = await fetchLinks( site, restBase, 'per_page=1&orderby=date&order=desc' );
		if ( ! links.length ) {
			console.log( `No published entry of post type "${ restBase }", skipping it.` );
		}
		return links;
	} ) );

	return [ ...new Set( [ ...pages.sort(), ...newest.flat() ] ) ];
}

async function freePort() {
	const server = createServer().listen( 0, '127.0.0.1' );
	await once( server, 'listening' );
	const { port } = server.address();
	server.close();
	await once( server, 'close' );
	return port;
}

/**
 * Playwright's Chromium (or the browser in CHROME_PATH) with a port for
 * Lighthouse. It doesn't identify itself as automated: cookie dialogs often
 * stay hidden from bots, but visitors get them.
 */
async function launchChrome( site, port ) {
	return chromium.launch( {
		executablePath: process.env.CHROME_PATH || undefined,
		ignoreDefaultArgs: [ '--enable-automation' ],
		args: [
			`--remote-debugging-port=${ port }`,
			'--disable-blink-features=AutomationControlled',
			// CI containers have little shared memory.
			...( process.env.CI ? [ '--disable-dev-shm-usage' ] : [] ),
		],
		// The local copy never contacts other hosts (see playwright/fixtures.mjs).
		...( site.name === 'local'
			? { proxy: { server: 'http://127.0.0.1:9', bypass: `${ new URL( site.url ).hostname },localhost,127.0.0.1` } }
			: {} ),
	} );
}

/**
 * Log Chrome in to a site with HTTP basic auth. Chrome then remembers the login
 * for this site only; Lighthouse's extraHeaders would send it to every host.
 */
async function logIn( { name, url, login }, port ) {
	const target = new URL( '/robots.txt', url );
	target.username = encodeURIComponent( login.username );
	target.password = encodeURIComponent( login.password );

	const browser = await chromium.connectOverCDP( `http://127.0.0.1:${ port }` );
	try {
		const page = await browser.contexts()[ 0 ].newPage();
		const response = await page.goto( target.href ).catch( () => null );
		await page.close();
		// Not the original error: it can contain the URL with the login.
		if ( ! response?.ok() ) {
			throw new Error( `Could not log in to the ${ name } site (HTTP ${ response?.status() ?? 'error' }).` );
		}
	} finally {
		await browser.close(); // Only disconnects.
	}
}

/** Audits all tasks with one Chrome and one thread per worker. */
async function runTasks( site, tasks, workerCount, onResult ) {
	const queue = [ ...tasks ];

	const work = async () => {
		const port = await freePort();
		const chrome = await launchChrome( site, port );
		let worker;
		try {
			if ( site.login ) {
				await logIn( site, port );
			}
			worker = new Worker( new URL( '../a11y/worker.mjs', import.meta.url ), { workerData: { port } } );
			while ( queue.length ) {
				const task = queue.shift();
				worker.postMessage( { url: task.url, device: task.device } );
				const [ result ] = await once( worker, 'message' );
				onResult( task, result );
			}
		} finally {
			await worker?.terminate();
			await chrome.close();
		}
	};

	await Promise.all( Array.from( { length: Math.min( workerCount, tasks.length ) }, work ) );
}

async function run( args ) {
	const options = readOptions( args );
	if ( options.help ) {
		console.log( usage() );
		return;
	}
	await loadLighthouse(); // Fail early when it's missing.

	const site = getSite( options.site );
	const devices = options.device ? [ options.device ] : DEVICES;
	const updateBaseline = options[ 'update-baseline' ];
	const baselineFile = join( ROOT, config.a11y.baseline );
	if ( options.baseline && ! updateBaseline && ! existsSync( baselineFile ) ) {
		throw new Error( `No ${ config.a11y.baseline }: create it with --update-baseline.` );
	}
	const baseline = options.baseline && ! updateBaseline ? JSON.parse( readFileSync( baselineFile, 'utf8' ) ) : null;

	waitForTurn( 'a11y', { alone: true } ); // Lighthouse needs a quiet computer.

	let urls;
	try {
		urls = await fetchUrls( site );
	} catch ( error ) {
		const hint = site.name === 'local' ? ' Is it running (npx wp-env start)?' : '';
		throw new Error( `Could not load the page list of ${ site.url }: ${ error.cause?.code ?? error.message }.${ hint }` );
	}
	urls = urls
		.filter( ( url ) => new URL( url ).pathname.includes( options.filter ) )
		.slice( 0, options.limit ? Number( options.limit ) : undefined );
	if ( ! urls.length ) {
		throw new Error( 'No pages to test.' );
	}

	const date = new Date().toISOString();
	const reportDir = join( A11Y_DIR, `${ site.name }-${ date.slice( 0, 19 ).replaceAll( ':', '-' ) }` );
	mkdirSync( join( reportDir, 'pages' ), { recursive: true } );
	console.log( `Testing ${ urls.length } pages of ${ site.url } (${ devices.join( ', ' ) })\n` );

	const tasks = urls.flatMap( ( url ) => devices.map( ( device ) => ( { url, device, path: new URL( url ).pathname } ) ) );
	let done = 0;
	await runTasks( site, tasks, Number( options.workers ), ( task, { html, ...result } ) => {
		task.result = { path: task.path, device: task.device, ...result };
		if ( html ) {
			const slug = task.path.replace( /^\/|\/$/g, '' ).replace( /[^\w-]+/g, '_' ) || 'home';
			task.result.report = `pages/${ slug }-${ task.device }.html`;
			writeFileSync( join( reportDir, task.result.report ), html );
		}
		done++;
		const outcome = result.error ? `ERROR ${ result.error }` : String( result.score ).padStart( 3 );
		console.log( `[${ done }/${ tasks.length }] ${ task.device.padEnd( 7 ) } ${ outcome }  ${ task.path }` );
	} );

	const results = tasks.map( ( { result } ) => result );
	const summary = { site: site.name, baseUrl: new URL( site.url ).origin, date, devices, results, issues: groupIssues( results ) };
	const newIssues = baseline ? markNewIssues( summary.issues, baseline ) : 0;
	writeFileSync( join( reportDir, 'summary.json' ), JSON.stringify( summary, null, '\t' ) );
	const summaryFile = join( reportDir, 'index.html' );
	writeFileSync( summaryFile, renderSummary( summary ) );

	console.log( '\nIssues by rule:' );
	for ( const { title, pages, elements, isNew } of summary.issues ) {
		console.log( `- ${ isNew ? 'NEW: ' : '' }${ title } (pages: ${ pages.length }, elements: ${ elements.length })` );
	}
	if ( ! summary.issues.length ) {
		console.log( 'none' );
	}

	const errors = results.filter( ( { error } ) => error ).length;
	if ( errors ) {
		console.log( `\n${ errors } audits failed to run, see above.` );
		process.exitCode = 1;
	}
	if ( newIssues ) {
		console.log( `\n${ newIssues } new issues that are not in ${ config.a11y.baseline }, marked as "New" in the report.` );
		process.exitCode = 1;
	}
	if ( updateBaseline && errors ) {
		console.log( 'Did not write the baseline, because the run is incomplete.' );
	} else if ( updateBaseline ) {
		writeFileSync( baselineFile, JSON.stringify( toBaseline( summary.issues ), null, '\t' ) + '\n' );
		console.log( `\nWrote the baseline to ${ config.a11y.baseline }.` );
	}
	console.log( `\nReport: ${ pathToFileURL( summaryFile ) }` );
}

export default async function a11y( args ) {
	try {
		await run( args );
	} catch ( error ) {
		console.error( error.message );
		process.exitCode = 1;
	}
}
