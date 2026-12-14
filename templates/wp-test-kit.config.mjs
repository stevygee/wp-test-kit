// wp-test-kit configuration: see https://github.com/stevygee/wp-test-kit#configuration
// Must not import @stevygee/wp-test-kit (hooks go into tests/hooks.mjs).
import { RULES, SUITES } from './tests/e2e/functional/suites.mjs';

export default {
	// Host name of the local site (add it to /etc/hosts: 127.0.0.1 HOST).
	host: 'localhost',
	// Local admin created by env:reset-db (password "password").
	admin: 'test-admin',
	// Browser locale and time zone of the tests.
	// locale: 'de-AT',
	// timezoneId: 'Europe/Vienna',
	// The site language's "critical error" text, if not English.
	// criticalErrorTexts: [ 'kritischer Fehler' ],
	// Elements to hide in every test (e.g. a cookie dialog).
	// hideSelectors: [ '#cookie-notice' ],
	// Theme folder → [ plugin slug, template folder in the plugin ] (test:overrides).
	// overrides: { woocommerce: [ 'woocommerce', 'templates' ] },
	functional: {
		suites: SUITES,
		rules: RULES,
		// Specs that change the database, by group: one test at a time per group,
		// the groups side by side. Specs in a mutating/ folder must be in one.
		groups: {},
	},
};
