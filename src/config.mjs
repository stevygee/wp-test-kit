// The project's wp-test-kit.config.mjs, with defaults filled in, and the paths
// derived from it. The project root is the nearest folder at or above the
// current directory that holds the config file.
//
// The config file must not import @stevygee/wp-test-kit itself (that would be
// an import cycle): name the hooks module by path instead (`hooks`).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CONFIG_FILE_NAME = 'wp-test-kit.config.mjs';

/** The package's own folder (mu-plugin, PHP helpers, templates). */
export const KIT_DIR = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );

function findRoot() {
	let dir = process.cwd();
	for ( ;; ) {
		if ( existsSync( join( dir, CONFIG_FILE_NAME ) ) ) {
			return dir;
		}
		const parent = dirname( dir );
		if ( parent === dir ) {
			return null;
		}
		dir = parent;
	}
}

export const ROOT = findRoot();
if ( ! ROOT ) {
	throw new Error( `No ${ CONFIG_FILE_NAME } in ${ process.cwd() } or above. Run \`npx wp-test-kit init\` in the theme folder.` );
}

const user = ( await import( pathToFileURL( join( ROOT, CONFIG_FILE_NAME ) ).href ) ).default ?? {};
const testsDir = user.testsDir ?? 'tests';

/**
 * The resolved configuration. Every field is optional in the config file;
 * see the README ("Configuration") for what each one does.
 */
export const config = {
	slug: user.slug ?? basename( ROOT ),
	host: user.host ?? 'localhost',
	admin: user.admin ?? 'test-admin',
	site: user.site,
	testsDir,
	versions: user.versions ?? `${ testsDir }/versions.json`,
	fixtures: user.fixtures ?? `${ testsDir }/fixtures.json`,
	muPlugins: user.muPlugins ?? `${ testsDir }/mu-plugins`,
	hooks: user.hooks ?? ( existsSync( join( ROOT, testsDir, 'hooks.mjs' ) ) ? `${ testsDir }/hooks.mjs` : null ),
	store: resolve( ( process.env.TK_STORE ?? user.store ?? join( homedir(), '.wp-test-kit' ) ).replace( /^~(?=\/|$)/, homedir() ) ),
	wpConfig: user.wpConfig ?? {},
	locale: user.locale,
	timezoneId: user.timezoneId,
	criticalErrorTexts: [ 'critical error', ...( user.criticalErrorTexts ?? [] ) ],
	hideSelectors: user.hideSelectors ?? [],
	blockAjaxActions: user.blockAjaxActions ?? [],
	overrides: user.overrides ?? {},
	functional: {
		dir: `${ testsDir }/e2e/functional`,
		config: `${ testsDir }/playwright.functional.config.mjs`,
		suites: {},
		rules: [],
		groups: {},
		...user.functional,
	},
	check: {
		php: [],
		...user.check,
	},
	a11y: {
		sites: {},
		postTypes: [ 'posts' ],
		baseline: `${ testsDir }/lighthouse-a11y.baseline.json`,
		...user.a11y,
	},
};

export const ENV_DIR = join( ROOT, 'env' );
export const DATA_DIR = join( ENV_DIR, 'data' );
export const LOG_DIR = join( ENV_DIR, 'logs' );
export const REPORT_DIR = join( ENV_DIR, 'reports' );
export const A11Y_DIR = join( ENV_DIR, 'a11y' );
export const DEBUG_LOG = join( LOG_DIR, 'debug.log' );
export const MAIL_DIR = join( LOG_DIR, 'mail' );
/** Progress of running tests, one file per run (progress-reporter.mjs). */
export const PROGRESS_DIR = join( ENV_DIR, 'progress' );
export const AUTH_DIR = join( ENV_DIR, 'auth' );
export const URLS_FILE = join( ENV_DIR, 'urls.json' );
export const TEST_USERS_FILE = join( ENV_DIR, 'test-users.json' );
export const ACTIVE_VERSIONS_FILE = join( ENV_DIR, 'active-versions.json' );
/** Multisite: the plugins active on the imported site (written by env:reset-db). */
export const SITE_PLUGINS_FILE = join( ENV_DIR, 'site-plugins.json' );
export const MU_PLUGINS_DIR = join( ENV_DIR, 'mu-plugins' );
/** Copies of the kit's PHP helpers, where the containers can see them. */
export const KIT_PHP_DIR = join( ENV_DIR, '.wp-test-kit' );

export const VERSIONS_FILE = join( ROOT, config.versions );
export const OVERRIDE_FILE = join( ROOT, '.wp-env.override.json' );

/** Plugin and theme store, shared by all projects: <store>/plugins/<slug>/<version>/. */
export const PLUGIN_STORE = join( config.store, 'plugins' );
export const THEME_STORE = join( config.store, 'themes' );

/** The theme inside the wp-env containers (wp-env mounts "." under its folder name). */
export const CONTAINER_PROJECT_DIR = `/var/www/html/wp-content/themes/${ config.slug }`;

/** Local admin created by env:reset-db. */
export const ADMIN = { login: config.admin, password: 'password', email: `${ config.admin }@example.test` };
/** Password of the test users the `users` hook creates (unless a user brings its own). */
export const TEST_USER_PASSWORD = 'password';

// TK_WP_ENV=tests targets the wp-env tests site (port 8889) instead of the development site.
const useTestsSite = process.env.TK_WP_ENV === 'tests';
export const CLI_CONTAINER = useTestsSite ? 'tests-cli' : 'cli';
export const SITE_URL = process.env.TK_BASE_URL || `http://${ config.host }:${ useTestsSite ? 8889 : 8888 }`;

let hooksModule;
/** The project's hooks module (`hooks` in the config): { users, urls, afterReset, afterUpdates }. */
export async function projectHooks() {
	if ( hooksModule === undefined ) {
		hooksModule = config.hooks ? await import( pathToFileURL( join( ROOT, config.hooks ) ).href ) : {};
	}
	return hooksModule;
}
