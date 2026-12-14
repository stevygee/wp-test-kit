// Global setup of the smoke test: a fresh report folder env/reports/<label>/
// (TK_LABEL=before npm run test:smoke names it) and fresh per-request PHP logs.
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_DIR, REPORT_DIR } from '../config.mjs';
import { readActiveVersions, rel, writeJson } from '../lib.mjs';
import { ensureSessions } from './auth.mjs';
import { requireUrls } from './pages.mjs';

export default async function smokeSetup() {
	requireUrls();
	const stamp = new Date().toISOString().replace( /[:T]/g, '-' ).slice( 0, 16 );
	const label = process.env.TK_LABEL ? `${ stamp }-${ process.env.TK_LABEL.replace( /[^\w.-]+/g, '-' ) }` : stamp;
	process.env.TK_REPORT_LABEL = label;
	const dir = join( REPORT_DIR, label );
	rmSync( dir, { recursive: true, force: true } );
	mkdirSync( dir, { recursive: true } );
	writeJson( join( dir, '_meta.json' ), { label, date: new Date().toISOString(), versions: readActiveVersions() } );
	// Per-request PHP logs (X-Test-Id header), fresh for each run.
	rmSync( join( LOG_DIR, 'requests' ), { recursive: true, force: true } );
	mkdirSync( join( LOG_DIR, 'requests' ), { recursive: true } );
	// Logins for the pages that need one (`user` in env/urls.json).
	await ensureSessions();
	console.log( `Report: ${ rel( dir ) }/` );
}
