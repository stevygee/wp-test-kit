// Global setup of the block-editor check: the pages exist and the admin is logged in.
import { ADMIN } from '../config.mjs';
import { ensureSessions } from './auth.mjs';
import { requireUrls } from './pages.mjs';

export default async function editorSetup() {
	requireUrls();
	await ensureSessions( { only: [ ADMIN.login ] } );
}
