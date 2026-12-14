// Global setup of the functional tests (runs before the project's own):
// every spec in a mutating/ folder is in a group, sessions work, the test
// users' carts are empty and the mail folder is fresh.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, config } from '../config.mjs';
import { emptyCarts, ensureSessions } from './auth.mjs';
import { resetMailDir } from './mail.mjs';
import { requireUrls } from './pages.mjs';

export default async function functionalSetup() {
	requireUrls();
	const grouped = new Set( Object.values( config.functional.groups ).flat() );
	const ungrouped = readdirSync( join( ROOT, config.functional.dir ), { recursive: true } )
		.filter( ( f ) => f.endsWith( '.spec.mjs' ) && /(^|[\\/])mutating[\\/]/.test( f ) )
		.map( ( f ) => f.replace( '.spec.mjs', '' ) )
		.filter( ( s ) => ! grouped.has( s ) );
	if ( ungrouped.length ) {
		throw new Error( `Add ${ ungrouped.join( ', ' ) } to a group in functional.groups (wp-test-kit.config.mjs).` );
	}
	await ensureSessions();
	emptyCarts();
	resetMailDir();
}
