// The pages the smoke test visits (and the other tests look up by name),
// saved to env/urls.json: [{ name, path, id?, user? }]. The project's `urls`
// hook picks them from the database; without one, only the home page.
// Extra pages come from tests/fixtures.json ({ "pages": [ { "name", "path", "user"? } ] }).
// Runs at the end of env:reset-db; again with env:urls.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, URLS_FILE, config, projectHooks } from '../config.mjs';
import { readJson, rel, writeJson } from '../lib.mjs';

export async function discoverUrls() {
	const hook = ( await projectHooks() ).urls;
	const pages = hook ? await hook() : [ { name: 'home', path: '/' } ];
	const fixtures = join( ROOT, config.fixtures );
	if ( existsSync( fixtures ) ) {
		pages.push( ...( readJson( fixtures ).pages ?? [] ) );
	}
	writeJson( URLS_FILE, pages );
	console.log( `Saved ${ pages.length } pages to ${ rel( URLS_FILE ) }` );
	return pages;
}

export default discoverUrls;
