// Global setup of the visual tests: records which versions the baseline was
// taken with, and shows what changed since.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ENV_DIR } from '../config.mjs';
import { readActiveVersions, readJson, versionChanges, writeJson } from '../lib.mjs';
import { ensureSessions } from './auth.mjs';
import { requireUrls } from './pages.mjs';

export default async function visualSetup( config ) {
	requireUrls();
	// Logins for the logged-in screenshots.
	await ensureSessions();
	const dir = join( ENV_DIR, 'visual-baseline' );
	const metaFile = join( dir, '_meta.json' );
	const versions = readActiveVersions();

	if ( config.updateSnapshots === 'all' ) {
		mkdirSync( dir, { recursive: true } );
		writeJson( metaFile, { date: new Date().toISOString(), versions } );
		console.log( 'Recording a new visual baseline.' );
		return;
	}
	if ( ! existsSync( metaFile ) ) {
		throw new Error( 'No visual baseline yet: run `npm run test:visual:baseline` first.' );
	}
	const base = readJson( metaFile );
	const changes = versionChanges( base.versions, versions );
	console.log( `Comparing with the baseline from ${ base.date.slice( 0, 16 ).replace( 'T', ' ' ) }.` );
	console.log( changes.length ? `Changed since: ${ changes.join( ', ' ) }` : 'Same versions as the baseline (theme code may differ).' );
}
