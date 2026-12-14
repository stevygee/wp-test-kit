// The pages in env/urls.json (written by env:urls / env:reset-db).
import { existsSync } from 'node:fs';
import { URLS_FILE } from '../config.mjs';
import { readJson, rel } from '../lib.mjs';

export function requireUrls() {
	if ( ! existsSync( URLS_FILE ) ) {
		throw new Error( `${ rel( URLS_FILE ) } is missing: run \`npm run env:reset-db\` (or \`npm run env:urls\`) first.` );
	}
}

/** All pages: [{ name, path, id?, user? }]. */
export function sitePages() {
	requireUrls();
	return readJson( URLS_FILE );
}

/** A page by name, or null. */
export function sitePage( name ) {
	return sitePages().find( ( p ) => p.name === name ) ?? null;
}
