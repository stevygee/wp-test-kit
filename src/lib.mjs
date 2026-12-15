// Shared helpers: WP-CLI in the wp-env containers, versions, plugin store.
import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import {
	ACTIVE_VERSIONS_FILE, CLI_CONTAINER, CONTAINER_PROJECT_DIR, KIT_DIR, KIT_PHP_DIR, MU_PLUGINS_DIR,
	PLUGIN_STORE, ROOT, SITE_PLUGINS_FILE, THEME_STORE, VERSIONS_FILE, config,
} from './config.mjs';

export function readJson( file ) {
	return JSON.parse( readFileSync( file, 'utf8' ) );
}

export function writeJson( file, data ) {
	writeFileSync( file, JSON.stringify( data, null, '\t' ) + '\n' );
}

/** The versions running on production (tests/versions.json). */
export function readVersions() {
	const versions = readJson( VERSIONS_FILE );
	versions.themes ??= {};
	versions.plugins ??= {};
	return versions;
}

/**
 * The versions selected right now (written by env:use next to the override),
 * falling back to tests/versions.json.
 */
export function readActiveVersions() {
	return existsSync( ACTIVE_VERSIONS_FILE ) ? readJson( ACTIVE_VERSIONS_FILE ) : readVersions();
}

/** Whether a plugin is in the selected plugin set. */
export function hasPlugin( slug ) {
	return slug in readActiveVersions().plugins;
}

/** A path relative to the project root, for messages. */
export const rel = ( path ) => relative( ROOT, path ) || '.';

/**
 * Docker container of a wp-env service ("cli", "wordpress", "tests-cli", …) of
 * this project, found by its theme mount. Null when wp-env isn't running.
 */
const containerCache = new Map();
export function container( service ) {
	if ( ! containerCache.has( service ) ) {
		let name = null;
		try {
			const ids = execFileSync( 'docker', [ 'ps', '-q', '--filter', `label=com.docker.compose.service=${ service }` ], { encoding: 'utf8' } ).split( '\n' ).filter( Boolean );
			if ( ids.length ) {
				const all = JSON.parse( execFileSync( 'docker', [ 'inspect', ...ids ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 } ) );
				// Docker Desktop may report the source as /host_mnt/Users/….
				const match = all.find( ( c ) => c.Mounts.some( ( m ) => m.Destination === CONTAINER_PROJECT_DIR && ( m.Source === ROOT || m.Source.endsWith( ROOT ) ) ) );
				name = match ? match.Name.replace( /^\//, '' ) : null;
			}
		} catch {
			// Docker not available: fall back to `wp-env run`.
		}
		containerCache.set( service, name );
	}
	return containerCache.get( service );
}

// WP-CLI with PHP's file cache: each call loads WordPress and all plugins,
// which takes ≈3 s compiled from source and ≈1 s from the cache. The cache is in
// the container's /tmp (gone after a restart); changed files are recompiled,
// as their timestamps are checked.
const WP_CLI_CACHED = [ 'php', '-d', 'opcache.enable_cli=1', '-d', 'opcache.file_cache=/tmp/wp-cli-opcache', '-d', 'opcache.file_cache_only=1', '/usr/local/bin/wp' ];

const cacheDirs = new Set();
/** The file cache's folder must exist (once per container and process). */
function ensureCacheDir( name ) {
	if ( ! cacheDirs.has( name ) ) {
		execFileSync( 'docker', [ 'exec', name, 'mkdir', '-p', '/tmp/wp-cli-opcache' ] );
		cacheDirs.add( name );
	}
}

/**
 * Run a command in the wp-env cli container and return stdout. Uses
 * `docker exec` (≈1 s for WP-CLI, with the file cache above) instead of
 * `wp-env run` (≈7 s) when the container is found; both run as the same user
 * in /var/www/html.
 */
export function wpEnvRun( args, { allowFail = false, quiet = false } = {} ) {
	const name = container( CLI_CONTAINER );
	if ( name && args[ 0 ] === 'wp' ) {
		ensureCacheDir( name );
		args = [ ...WP_CLI_CACHED, ...args.slice( 1 ) ];
	}
	const [ command, commandArgs ] = name
		? [ 'docker', [ 'exec', '-w', '/var/www/html', name, ...args ] ]
		: [ 'npx', [ 'wp-env', 'run', CLI_CONTAINER, ...args ] ];
	try {
		return execFileSync( command, commandArgs, {
			cwd: ROOT,
			encoding: 'utf8',
			maxBuffer: 256 * 1024 * 1024,
			stdio: [ 'ignore', 'pipe', 'pipe' ], // wp-env echoes the whole command on stderr
		} ).trim();
	} catch ( error ) {
		if ( ! quiet ) {
			// Drop wp-env's own "Starting…/Ran…" lines, keep the command's errors.
			const stderr = String( error.stderr ?? '' ).split( '\n' ).filter( ( l ) => /error|warning|fatal/i.test( l ) && ! /^[ℹ✔✖]/.test( l ) );
			console.error( `✖ ${ args.slice( 0, 3 ).join( ' ' ) }…\n${ stderr.join( '\n' ) }` );
		}
		if ( allowFail ) {
			return null;
		}
		throw new Error( `Command failed: ${ args.join( ' ' ).slice( 0, 200 ) }` );
	}
}

/** Run WP-CLI in the wp-env cli container. */
export function wp( args, options ) {
	return wpEnvRun( [ 'wp', ...args ], options );
}

/** Run SQL through WP-CLI. Tables always have the prefix wp_ (env:reset-db renames them). */
export function sql( query, options ) {
	return wp( [ 'db', 'query', query, '--skip-column-names' ], options );
}

/** Run PHP code with WordPress loaded (`wp eval`); returns its output. */
export function wpEval( code, options ) {
	return wp( [ 'eval', code ], options );
}

/**
 * The path of a file inside the containers. Files in the project are mounted
 * with the theme; others (the kit's own PHP helpers) are copied to
 * env/.wp-test-kit/ first.
 */
export function containerPath( file ) {
	const path = isAbsolute( file ) ? file : join( ROOT, file );
	if ( ! relative( ROOT, path ).startsWith( '..' ) ) {
		return `${ CONTAINER_PROJECT_DIR }/${ relative( ROOT, path ) }`;
	}
	mkdirSync( KIT_PHP_DIR, { recursive: true } );
	const copy = join( KIT_PHP_DIR, basename( path ) );
	if ( ! existsSync( copy ) || readFileSync( copy, 'utf8' ) !== readFileSync( path, 'utf8' ) ) {
		copyFileSync( path, copy );
	}
	return `${ CONTAINER_PROJECT_DIR }/${ relative( ROOT, copy ) }`;
}

/**
 * Run a PHP file with WordPress loaded (`wp eval-file`); `$args` holds the
 * arguments. A relative path is relative to the project root.
 */
export function wpEvalFile( file, args = [], options ) {
	return wp( [ 'eval-file', containerPath( file ), ...args.map( String ) ], options );
}

/** Parse the JSON a PHP script echoed (skipping notices printed before it). */
export function parseJsonOutput( out ) {
	const start = out.search( /[[{]/ );
	return JSON.parse( out.slice( start ) );
}

// PHP settings for the web servers. The default opcache holds 4,000 files; a
// production plugin set can have ~50,000: pages took 1.2 s instead of 0.65 s.
const PHP_INI = [
	'opcache.memory_consumption=512',
	'opcache.interned_strings_buffer=64',
	'opcache.max_accelerated_files=100000',
	'opcache.revalidate_freq=2',
].join( '\n' );

/**
 * Web server containers: write PHP_INI and reload Apache. Containers are
 * rebuilt now and then, so afterStart runs this on every start.
 */
export function configureContainers() {
	for ( const service of [ 'wordpress', 'tests-wordpress' ] ) {
		const name = container( service );
		if ( ! name ) {
			continue;
		}
		execFileSync( 'docker', [
			'exec', '-u', 'root', name, 'sh', '-c',
			'printf "%s\\n" "$1" > /usr/local/etc/php/conf.d/zz-wp-test-kit.ini && apache2ctl -k graceful',
			'sh', PHP_INI,
		], { stdio: [ 'ignore', 'ignore', 'pipe' ] } );
	}
	console.log( 'PHP opcache settings applied' );
}

/**
 * The folder on the host that wp-env mounts as /var/www/html for a web server
 * service (the site's WordPress install in ~/.wp-env/<hash>/). Null when the
 * container isn't running.
 */
export function wordpressDir( service ) {
	const mount = containerMounts( service ).find( ( m ) => m.Destination === '/var/www/html' );
	return mount ? mount.Source.replace( /^\/host_mnt/, '' ) : null;
}

/**
 * Plugins and themes wp-env mounts into a web server service on its own, from
 * .wp-env.json (or its override): local folders, git and zip sources, and
 * `mappings` into wp-content/plugins or wp-content/themes. As paths like
 * "plugins/my-plugin", relative to wp-content.
 */
export function mountedCode( service ) {
	return new Set( containerMounts( service )
		.map( ( m ) => m.Destination.match( /^\/var\/www\/html\/wp-content\/((?:plugins|themes)\/[^/]+)\/?$/ )?.[ 1 ] )
		.filter( Boolean ) );
}

function containerMounts( service ) {
	const name = container( service );
	if ( ! name ) {
		return [];
	}
	const [ info ] = JSON.parse( execFileSync( 'docker', [ 'inspect', name ], { encoding: 'utf8' } ) );
	return info.Mounts;
}

// Records which versions were copied into a site's wp-content.
const COPIED_FILE = '.wp-test-kit-versions.json';

/**
 * Copy the selected plugin and theme versions from the store into the
 * WordPress installs wp-env uses (wp-content/plugins and wp-content/themes in
 * ~/.wp-env/<hash>/wordpress-* and tests-wordpress-*; each is shared by the
 * site's web server and WP-CLI container). Only versions that changed since
 * the last copy are copied. APFS clones (cp -c) make a copy nearly instant
 * and take almost no disk space. Plugins and themes that .wp-env.json mounts
 * (mountedCode()) are left out, e.g. a plugin developed next to the theme: the
 * mounted folder is what runs, so a copy would only hide under the mount.
 */
export function syncCode( { force = false } = {} ) {
	const versions = readActiveVersions();
	const wanted = {};
	for ( const [ group, store, list ] of [ [ 'plugins', PLUGIN_STORE, versions.plugins ], [ 'themes', THEME_STORE, versions.themes ] ] ) {
		for ( const [ slug, version ] of Object.entries( list ) ) {
			if ( existsSync( join( store, slug, version ) ) ) {
				wanted[ `${ group }/${ slug }` ] = { source: join( store, slug, version ), version };
			}
		}
	}

	for ( const service of [ 'wordpress', 'tests-wordpress' ] ) {
		const dir = wordpressDir( service );
		if ( ! dir ) {
			continue;
		}
		const contentDir = join( dir, 'wp-content' );
		const recordFile = join( contentDir, COPIED_FILE );
		const copied = ! force && existsSync( recordFile ) ? readJson( recordFile ) : {};
		const mounted = mountedCode( service );
		const skipped = Object.keys( wanted ).filter( ( path ) => mounted.has( path ) );
		if ( skipped.length && service === 'wordpress' ) {
			console.log( `Mounted by .wp-env.json, not copied from the store: ${ skipped.join( ', ' ) }` );
		}
		const copy = Object.keys( wanted ).filter( ( path ) => ! mounted.has( path ) );
		const changed = copy.filter( ( path ) => copied[ path ] !== wanted[ path ].version );
		// Never delete a mounted path: on the host it's the mount point, and a
		// stale copy from before it was mounted only hides under the mount.
		const removed = Object.keys( copied ).filter( ( path ) => ! copy.includes( path ) && ! mounted.has( path ) );
		if ( ! changed.length && ! removed.length ) {
			if ( Object.keys( copied ).some( ( path ) => mounted.has( path ) ) ) {
				writeJson( recordFile, Object.fromEntries( copy.map( ( path ) => [ path, wanted[ path ].version ] ) ) );
			}
			continue;
		}
		const started = Date.now();
		for ( const path of [ ...changed, ...removed ] ) {
			rmSync( join( contentDir, path ), { recursive: true, force: true } );
		}
		for ( const path of changed ) {
			const target = join( contentDir, path );
			try {
				execFileSync( 'cp', [ '-Rc', wanted[ path ].source, target ], { stdio: 'ignore' } );
			} catch {
				// Not on APFS: a normal copy.
				rmSync( target, { recursive: true, force: true } );
				execFileSync( 'cp', [ '-R', wanted[ path ].source, target ] );
			}
		}
		writeJson( recordFile, Object.fromEntries( copy.map( ( path ) => [ path, wanted[ path ].version ] ) ) );
		console.log( `${ service }: copied ${ changed.length }, removed ${ removed.length } (${ ( ( Date.now() - started ) / 1000 ).toFixed( 1 ) } s) into ${ contentDir.replace( process.env.HOME, '~' ) }` );
	}
}

/**
 * Fill env/mu-plugins/ (mounted as wp-content/mu-plugins): the kit's test
 * mu-plugin plus the project's own (config `muPlugins`, if the folder exists).
 */
export function syncMuPlugins() {
	// Empty the folder instead of deleting it: it's bind-mounted into the
	// running containers, which would keep a stale handle to the old one.
	mkdirSync( MU_PLUGINS_DIR, { recursive: true } );
	for ( const entry of readdirSync( MU_PLUGINS_DIR ) ) {
		rmSync( join( MU_PLUGINS_DIR, entry ), { recursive: true, force: true } );
	}
	cpSync( join( KIT_DIR, 'mu-plugins' ), MU_PLUGINS_DIR, { recursive: true } );
	const own = join( ROOT, config.muPlugins );
	if ( existsSync( own ) ) {
		cpSync( own, MU_PLUGINS_DIR, { recursive: true } );
	}
}

export function listDirs( dir ) {
	if ( ! existsSync( dir ) ) {
		return [];
	}
	return readdirSync( dir, { withFileTypes: true } )
		.filter( ( entry ) => entry.isDirectory() )
		.map( ( entry ) => entry.name );
}

/**
 * Put the plugins from tests/versions.json (or the selected override) into
 * active_plugins without running activation hooks, like on production
 * where they were already active. Then activate the project's theme.
 * From a multisite, only those active on the imported site (env/site-plugins.json):
 * tests/versions.json then lists the plugins of all sites that are tested.
 */
export function activatePluginSet() {
	const versions = readActiveVersions();
	let wanted = new Set( Object.keys( versions.plugins ) );
	if ( existsSync( SITE_PLUGINS_FILE ) ) {
		const site = readJson( SITE_PLUGINS_FILE );
		const active = new Set( site.plugins );
		wanted = new Set( [ ...wanted ].filter( ( slug ) => active.has( slug ) ) );
		console.log( `Multisite: ${ wanted.size } of the ${ Object.keys( versions.plugins ).length } plugins in ${ relative( ROOT, VERSIONS_FILE ) } are active on site ${ site.site }` );
	}
	const installed = JSON.parse(
		wp( [ 'plugin', 'list', '--fields=name,file', '--format=json', '--skip-plugins', '--skip-themes' ] )
	);
	// Sorted like WordPress keeps active_plugins (sort() on the file paths), which
	// is also the load order: e.g. "woo-product-bundle-premium/…" loads before
	// "woo-product-bundle/…", so on production Premium's code wins.
	const files = installed.filter( ( p ) => wanted.has( p.name ) ).map( ( p ) => p.file ).sort();
	const missing = [ ...wanted ].filter( ( slug ) => ! installed.some( ( p ) => p.name === slug ) );
	if ( missing.length ) {
		console.warn( `Not installed, left inactive: ${ missing.join( ', ' ) }` );
	}
	wp( [
		'option', 'update', 'active_plugins', JSON.stringify( files ),
		'--format=json', '--skip-plugins', '--skip-themes',
	] );
	wp( [ 'theme', 'activate', config.slug, '--skip-plugins' ], { allowFail: true } );
	console.log( `Active plugins: ${ files.length }` );
}

/**
 * Install/update translations for the site language (production has them in
 * wp-content/languages, which isn't part of the plugin/upload backups).
 * Mounted from env/data/languages, so they survive core version changes.
 */
export function updateTranslations() {
	const locale = wp( [ 'option', 'get', 'WPLANG', '--skip-plugins', '--skip-themes' ], { allowFail: true, quiet: true } );
	if ( ! locale || locale === 'en_US' ) {
		return;
	}
	wp( [ 'language', 'core', 'install', locale ], { allowFail: true, quiet: true } );
	for ( const type of [ 'plugin', 'theme' ] ) {
		wp( [ 'language', type, 'install', '--all', locale ], { allowFail: true, quiet: true } );
		wp( [ 'language', type, 'update', '--all' ], { allowFail: true, quiet: true } );
	}
	wp( [ 'language', 'core', 'update' ], { allowFail: true, quiet: true } );
	console.log( `Translations (${ locale }) installed/updated` );
}

// Plugin and theme folders (used by the import scripts).

/** Move a folder (copy and delete when it's on another volume). */
export function moveDir( from, to ) {
	try {
		renameSync( from, to );
	} catch {
		cpSync( from, to, { recursive: true } );
		rmSync( from, { recursive: true, force: true } );
	}
}

/** A plugin folder's version from its main file's header (null without one). */
export function pluginVersion( dir, slug ) {
	const candidates = readdirSync( dir ).filter( ( f ) => f.endsWith( '.php' ) );
	// The main file is usually <slug>.php; otherwise the first file with a plugin header.
	candidates.sort( ( a, b ) => ( b === `${ slug }.php` ) - ( a === `${ slug }.php` ) );
	for ( const file of candidates ) {
		const header = readHead( join( dir, file ) );
		if ( /^[\s/*#@]*Plugin Name:/im.test( header ) ) {
			return header.match( /^[\s/*#@]*Version:\s*([^\s*]+)/im )?.[ 1 ] ?? null;
		}
	}
	return null;
}

/** A theme folder's version from style.css (null without one). */
export function themeVersion( dir ) {
	const style = join( dir, 'style.css' );
	return existsSync( style ) ? readHead( style ).match( /^[\s/*#@]*Version:\s*([^\s*]+)/im )?.[ 1 ] ?? null : null;
}

function readHead( file ) {
	const buffer = Buffer.alloc( 8192 );
	const fd = openSync( file, 'r' );
	const bytes = readSync( fd, buffer, 0, buffer.length, 0 );
	closeSync( fd );
	return buffer.toString( 'utf8', 0, bytes );
}

/** Compare version strings ("1.10.2" > "1.9"). */
export function compareVersions( a, b ) {
	const pa = String( a ).split( /[.-]/ );
	const pb = String( b ).split( /[.-]/ );
	for ( let i = 0; i < Math.max( pa.length, pb.length ); i++ ) {
		const x = pa[ i ] ?? '0';
		const y = pb[ i ] ?? '0';
		const diff = /^\d+$/.test( x ) && /^\d+$/.test( y ) ? Number( x ) - Number( y ) : x.localeCompare( y );
		if ( diff ) {
			return diff;
		}
	}
	return 0;
}

/** Version changes between two version sets, as "slug a → b" lines. */
export function versionChanges( from, to ) {
	const changes = [];
	if ( from.core !== to.core ) {
		changes.push( `WordPress ${ from.core } → ${ to.core }` );
	}
	for ( const group of [ 'themes', 'plugins' ] ) {
		for ( const slug of new Set( [ ...Object.keys( from[ group ] ?? {} ), ...Object.keys( to[ group ] ?? {} ) ] ) ) {
			if ( from[ group ]?.[ slug ] !== to[ group ]?.[ slug ] ) {
				changes.push( `${ slug } ${ from[ group ]?.[ slug ] ?? '–' } → ${ to[ group ]?.[ slug ] ?? '–' }` );
			}
		}
	}
	return changes;
}

export function fail( message ) {
	console.error( message );
	process.exit( 1 );
}

/** Expand ~ and resolve against the current directory. */
export const userPath = ( path ) => resolve( path.replace( /^~(?=\/|$)/, process.env.HOME ) );
