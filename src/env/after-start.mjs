// wp-env afterStart hook: configure PHP, copy the selected plugin and theme
// versions into wp-env's WordPress installs, activate the plugin set and run the
// DB updates, as production would after an update.
import { existsSync, mkdirSync } from 'node:fs';
import { LOG_DIR, OVERRIDE_FILE } from '../config.mjs';
import { activatePluginSet, configureContainers, syncCode, syncMuPlugins, wp } from '../lib.mjs';
import { runUpdates } from './updates.mjs';

export default async function afterStart() {
	if ( ! existsSync( OVERRIDE_FILE ) ) {
		console.log( 'No .wp-env.override.json: run `npm run env:use` to select the production plugin set.' );
		return;
	}
	mkdirSync( LOG_DIR, { recursive: true } );
	syncMuPlugins();
	configureContainers();
	syncCode();
	// WordPress caches where themes are; refresh it in case a theme folder changed.
	wp( [ 'transient', 'delete', 'theme_roots', '--network', '--skip-plugins', '--skip-themes' ], { allowFail: true, quiet: true } );
	activatePluginSet();
	await runUpdates();
}
