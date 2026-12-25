// Global setup of other suites that use defineSmokeConfig(): the pages exist
// and the logins work. Only the smoke test itself writes a report.
import { ensureSessions } from './auth.mjs';
import { requireUrls } from './pages.mjs';

export default async function sessionsSetup() {
	requireUrls();
	await ensureSessions();
}
