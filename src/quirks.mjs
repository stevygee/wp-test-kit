// What some common plugins need in a local copy of production. Applied when
// the plugin is in the selected plugin set; a project adds its own through
// the hooks module and the config (hideSelectors, blockAjaxActions).
import { readActiveVersions, wp, wpEnvRun, wpEvalFile } from './lib.mjs';
import { KIT_DIR } from './config.mjs';
import { join } from 'node:path';

export const QUIRKS = {
	woocommerce: {
		afterUpdates() {
			wp( [ 'wc', 'update' ], { allowFail: true } );
		},
	},
	elementor: {
		afterUpdates() {
			wp( [ 'elementor', 'update', 'db' ], { allowFail: true, quiet: true } );
			wp( [ 'elementor', 'flush-css' ], { allowFail: true, quiet: true } );
		},
	},
	'borlabs-cookie': {
		// With requests to other hosts blocked, the dialog's buttons never finish
		// saving, and consent doesn't matter for the tests.
		hideSelectors: [ '#BorlabsCookieBox' ],
		afterReset( { productionHost, localUrl } ) {
			// The cookie domain is the bare host name; the browser rejects it locally.
			wpEvalFile( join( KIT_DIR, 'php/replace-in-objects.php' ), [ productionHost.replace( /^\/\//, '' ), new URL( localUrl ).hostname, 'BorlabsCookie%' ], { allowFail: true } );
			// Borlabs builds its config file from those settings and caches it outside the mapped folders.
			wpEnvRun( [ 'rm', '-rf', 'wp-content/cache/borlabs-cookie' ], { allowFail: true } );
		},
	},
	'easy-woocommerce-discounts-pro': {
		// Discount Rules' analytics call: slow, and writes the plugin's statistics.
		blockAjaxActions: [ 'asnp_wccs_product_tracks' ],
	},
};

/** The quirks of the plugins in the selected set. */
export function activeQuirks() {
	const plugins = readActiveVersions().plugins;
	return Object.entries( QUIRKS ).filter( ( [ slug ] ) => slug in plugins ).map( ( [ , quirk ] ) => quirk );
}
