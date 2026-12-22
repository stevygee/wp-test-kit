// The project's own Lighthouse, an optional peer dependency (only test:a11y
// needs it). Loaded from the project's node_modules for the same reason as
// Playwright (see playwright/pw.mjs).
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../config.mjs';

export async function loadLighthouse() {
	let entry;
	try {
		entry = createRequire( join( ROOT, 'package.json' ) ).resolve( 'lighthouse' );
	} catch {
		throw new Error( 'Lighthouse is missing: npm install --save-dev lighthouse' );
	}
	return import( pathToFileURL( entry ).href );
}
