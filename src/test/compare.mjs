// Compare two smoke-test reports and list what is new in the second one.
//
//   test:compare                      the two newest reports
//   test:compare <before> <after>     folder names in env/reports/
//
// Exit code 1 when the "after" run has new problems.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { REPORT_DIR } from '../config.mjs';
import { readJson, versionChanges } from '../lib.mjs';

export default function compareReports( args ) {
	const reports = existsSync( REPORT_DIR )
		? readdirSync( REPORT_DIR ).filter( ( d ) => existsSync( join( REPORT_DIR, d, '_meta.json' ) ) )
			.sort( ( a, b ) => statSync( join( REPORT_DIR, a ) ).mtimeMs - statSync( join( REPORT_DIR, b ) ).mtimeMs )
		: [];
	const [ before, after ] = args[ 0 ] ? args.slice( 0, 2 ) : reports.slice( -2 );
	if ( ! before || ! after ) {
		console.error( 'Need two reports in env/reports/ (run `npm run test:smoke` twice).' );
		process.exit( 1 );
	}

	const load = ( label ) => {
		const dir = join( REPORT_DIR, label );
		const pages = {};
		for ( const file of readdirSync( dir ).filter( ( f ) => f.endsWith( '.json' ) && f !== '_meta.json' ) ) {
			const page = readJson( join( dir, file ) );
			pages[ `${ page.project } ${ page.name }` ] = page;
		}
		return { meta: readJson( join( dir, '_meta.json' ) ), pages };
	};
	const a = load( before );
	const b = load( after );

	console.log( `Before: ${ before }\nAfter:  ${ after }\n` );
	const changes = versionChanges( a.meta.versions, b.meta.versions );
	console.log( changes.length ? `Changed: ${ changes.join( ', ' ) }\n` : 'Same versions in both runs.\n' );

	// Remove what changes between runs without meaning anything.
	const normalize = ( line ) => line
		.replace( /^\[[^\]]+\]\s*/, '' ) // log timestamp
		.replace( /\s+on line \d+/g, '' )
		.replace( /(\.m?js|\(index\)):\d+(:\d+)?/g, '$1' ) // JS line:column
		.replace( /\/wp-content\/uploads\/\S+/g, '/wp-content/uploads/…' ) // random related products / missing media
		.replace( /([?&])(ver|v|_)=[^&\s"')]+/g, '$1$2=…' )
		.replace( /\b[0-9a-f]{10,}\b/g, '…' ) // nonces, hashes
		.trim();
	// Browser messages that depend only on timing (e.g. load from parallel tests).
	const TIMING_NOISE = [
		/was preloaded using link preload but not used within a few seconds/,
	];
	const added = ( from = [], to = [] ) => {
		const old = new Set( from.map( normalize ) );
		return [ ...new Set( to.map( normalize ) ) ].filter( ( l ) => ! old.has( l ) && ! TIMING_NOISE.some( ( re ) => re.test( l ) ) );
	};

	let problems = 0;
	for ( const key of Object.keys( { ...a.pages, ...b.pages } ).sort() ) {
		const pa = a.pages[ key ];
		const pb = b.pages[ key ];
		const lines = [];
		if ( ! pb ) {
			lines.push( 'missing in "after" run' );
		} else if ( ! pa ) {
			lines.push( 'new page (no baseline)' );
		} else if ( pa.path !== pb.path ) {
			lines.push( `(different URL than the baseline: ${ pa.path } — run env:urls once and keep env/urls.json for both runs)` );
		} else {
			if ( pa.status !== pb.status ) {
				lines.push( `HTTP status ${ pa.status } → ${ pb.status }` );
			}
			if ( pa.finalUrl !== pb.finalUrl ) {
				lines.push( `redirects to ${ pb.finalUrl } (was ${ pa.finalUrl })` );
			}
			added( pa.phpLog, pb.phpLog ).forEach( ( l ) => lines.push( `PHP:     ${ l }` ) );
			added( pa.consoleErrors, pb.consoleErrors ).forEach( ( l ) => lines.push( `Console: ${ l }` ) );
			added( pa.failedRequests, pb.failedRequests ).forEach( ( l ) => lines.push( `Request: ${ l }` ) );
			const fixed = added( pb.phpLog, pa.phpLog ).length + added( pb.consoleErrors, pa.consoleErrors ).length;
			if ( fixed ) {
				lines.push( `(${ fixed } message(s) from the baseline are gone)` );
			}
		}
		const real = lines.filter( ( l ) => ! l.startsWith( '(' ) && l !== 'new page (no baseline)' );
		problems += real.length;
		if ( lines.length ) {
			console.log( `■ ${ key }  ${ pb?.path ?? pa.path }` );
			lines.forEach( ( l ) => console.log( `    ${ l }` ) );
		}
	}

	console.log( problems ? `\n${ problems } new problem(s).` : '\nNo new problems.' );
	console.log( `Screenshots: env/reports/${ before }/ and env/reports/${ after }/` );
	process.exit( problems ? 1 : 0 );
}
