// Select which WordPress core / theme / plugin versions wp-env uses.
//
//   env:use                          production versions (tests/versions.json)
//   env:use woocommerce=11.4.0       production versions, one plugin swapped
//   env:use core=7.2 elementor=4.4.3 elementor-pro=4.4.3
//   env:use --allow-missing          use what's there, skip missing plugins
//   env:use woocommerce=latest       newest version of one plugin (or core/theme)
//   env:use --latest                 newest version of everything
//   env:use --latest elementor=4.4.1 everything newest except Elementor
//
// "latest" means the newest release on wordpress.org for core, themes and free
// plugins, and the newest version in the store for the premium plugins under
// "manual": add new premium versions with env:import-plugins first. --latest
// prints what differs from production.
//
// Each call starts again from tests/versions.json, so changes don't add up
// by accident. Then run `npx wp-env start` to apply: its afterStart hook
// copies the selected versions into wp-env's WordPress installs.
//
// Store layout: <store>/plugins/<slug>/<version>/ holds the plugin's files
// (the folder containing the main plugin file). A vendor zip at
// <store>/plugins/<slug>/<version>.zip is extracted automatically. Free plugins
// and themes are downloaded from wordpress.org.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	ACTIVE_VERSIONS_FILE, CONTAINER_PROJECT_DIR, DATA_DIR, DEBUG_LOG, LOG_DIR, MU_PLUGINS_DIR, OVERRIDE_FILE,
	PLUGIN_STORE, REPORT_DIR, THEME_STORE, VERSIONS_FILE, config,
} from '../config.mjs';
import { compareVersions, fail, readVersions, rel, syncMuPlugins, writeJson } from '../lib.mjs';

const storePath = ( path ) => path.replace( process.env.HOME, '~' );

export default function use( args ) {
	const allowMissing = args.includes( '--allow-missing' );
	const allLatest = args.includes( '--latest' );
	const versions = readVersions();
	const production = readVersions();
	const manual = new Set( versions.manual ?? [] );
	const missing = [];

	const explicit = args.filter( ( a ) => ! a.startsWith( '--' ) ).map( ( arg ) => {
		const [ slug, version ] = arg.split( '=' );
		if ( ! slug || ! version ) {
			fail( `Expected slug=version, got "${ arg }"` );
		}
		return [ slug, version ];
	} );
	// Explicit versions come after --latest's, so they win (one lookup per slug).
	const requests = new Map( [
		...( allLatest ? [
			[ 'core', 'latest' ],
			...Object.keys( versions.themes ).map( ( slug ) => [ slug, 'latest' ] ),
			...Object.keys( versions.plugins ).map( ( slug ) => [ slug, 'latest' ] ),
		] : [] ),
		...explicit,
	] );

	for ( let [ slug, version ] of requests ) {
		if ( version === 'latest' ) {
			version = resolveLatest( slug );
			if ( ! version ) {
				console.warn( `Note: no latest version found for ${ slug }, keeping ${ currentVersion( slug ) }.` );
				continue;
			}
		}
		if ( slug === 'core' ) {
			versions.core = version;
		} else if ( slug in versions.themes ) {
			versions.themes[ slug ] = version;
		} else {
			if ( ! ( slug in versions.plugins ) ) {
				console.warn( `Note: ${ slug } is not in ${ rel( VERSIONS_FILE ) }, adding it.` );
			}
			versions.plugins[ slug ] = version;
		}
	}

	for ( const dir of [ PLUGIN_STORE, THEME_STORE, join( DATA_DIR, 'db' ), join( DATA_DIR, 'uploads' ), join( DATA_DIR, 'languages' ), LOG_DIR, REPORT_DIR ] ) {
		mkdirSync( dir, { recursive: true } );
	}

	if ( allLatest || explicit.length ) {
		printChanges();
	}

	let available = 0;
	// Plugins and themes aren't mounted: the afterStart hook copies them into
	// wp-env's WordPress installs (syncCode()).
	for ( const [ slug, version ] of Object.entries( versions.themes ) ) {
		available += ensure( 'theme', THEME_STORE, slug, version, false ) ? 1 : 0;
	}
	for ( const [ slug, version ] of Object.entries( versions.plugins ) ) {
		available += ensure( 'plugin', PLUGIN_STORE, slug, version, manual.has( slug ) ) ? 1 : 0;
	}

	if ( missing.length && ! allowMissing ) {
		console.error( '\nMissing (put them into the store or pass --allow-missing):' );
		missing.forEach( ( m ) => console.error( `  ${ m }` ) );
		process.exit( 1 );
	}

	syncMuPlugins();
	writeJson( OVERRIDE_FILE, {
		core: `https://wordpress.org/wordpress-${ versions.core }.zip`,
		mappings: {
			'wp-content/uploads': `./${ rel( join( DATA_DIR, 'uploads' ) ) }`,
			'wp-content/languages': `./${ rel( join( DATA_DIR, 'languages' ) ) }`,
			'wp-content/mu-plugins': `./${ rel( MU_PLUGINS_DIR ) }`,
		},
		config: {
			WP_DEBUG: true,
			WP_DEBUG_LOG: `${ CONTAINER_PROJECT_DIR }/${ rel( DEBUG_LOG ) }`,
			WP_DEBUG_DISPLAY: false,
			SCRIPT_DEBUG: false,
			DISABLE_WP_CRON: true,
			// The imported database holds live API keys (payment, search, mail…):
			// stop the server from calling anything except wordpress.org.
			WP_HTTP_BLOCK_EXTERNAL: true,
			WP_ACCESSIBLE_HOSTS: 'api.wordpress.org,downloads.wordpress.org',
			WP_ENVIRONMENT_TYPE: 'local',
			WP_MEMORY_LIMIT: '512M',
			WP_MAX_MEMORY_LIMIT: '1024M',
			...config.wpConfig,
		},
	} );
	writeJson( ACTIVE_VERSIONS_FILE, versions );

	console.log( `\nWrote .wp-env.override.json: WordPress ${ versions.core }, ${ available } themes/plugins (copied into wp-env's WordPress installs on start).` );
	if ( missing.length ) {
		console.log( `Skipped (missing): ${ missing.map( ( m ) => m.split( ' ' )[ 0 ] ).join( ', ' ) }` );
	}
	console.log( 'Now run: npx wp-env start' );

	/** Make sure <store>/<slug>/<version>/ exists; returns its path or null. */
	function ensure( type, store, slug, version, isManual ) {
		const dir = join( store, slug, version );
		if ( existsSync( dir ) && readdirSync( dir ).length ) {
			return dir;
		}
		const zip = join( store, slug, `${ version }.zip` );
		if ( existsSync( zip ) ) {
			extract( zip, slug, dir );
			console.log( `Extracted ${ storePath( zip ) }` );
			return dir;
		}
		if ( isManual ) {
			missing.push( `${ slug } ${ version } → ${ storePath( dir ) }/ or ${ storePath( zip ) } (or env:import-plugins)` );
			return null;
		}
		const url = `https://downloads.wordpress.org/${ type }/${ slug }.${ version }.zip`;
		const tmpZip = join( mkdtempSync( join( tmpdir(), 'wp-test-kit-' ) ), `${ slug }.zip` );
		const download = ( from ) => {
			try {
				execFileSync( 'curl', [ '-fsSL', '-o', tmpZip, from ], { stdio: [ 'ignore', 'ignore', 'pipe' ] } );
				return true;
			} catch {
				return false;
			}
		};
		// Some plugins have no tagged zip: use the "latest" zip if it is that version.
		if ( ! download( url ) && ! ( latestVersion( type, slug ) === version && download( `https://downloads.wordpress.org/${ type }/${ slug }.zip` ) ) ) {
			missing.push( `${ slug } ${ version } (not on wordpress.org) → ${ storePath( dir ) }/ or ${ storePath( zip ) }` );
			return null;
		}
		extract( tmpZip, slug, dir );
		console.log( `Downloaded ${ slug } ${ version }` );
		return dir;
	}

	/** Newest version of core, a theme or a plugin (null when unknown). */
	function resolveLatest( slug ) {
		if ( slug === 'core' ) {
			try {
				const api = 'https://api.wordpress.org/core/version-check/1.7/';
				return JSON.parse( execFileSync( 'curl', [ '-fsSL', api ], { encoding: 'utf8' } ) ).offers?.[ 0 ]?.current ?? null;
			} catch {
				return null;
			}
		}
		if ( slug in versions.themes ) {
			return latestVersion( 'theme', slug );
		}
		if ( manual.has( slug ) ) {
			return newestInStore( slug );
		}
		return latestVersion( 'plugin', slug );
	}

	function currentVersion( slug ) {
		if ( slug === 'core' ) {
			return versions.core;
		}
		return versions.themes[ slug ] ?? versions.plugins[ slug ];
	}

	/** Table of the versions that differ from production. */
	function printChanges() {
		const rows = [];
		const add = ( slug, from, to ) => {
			if ( from !== to ) {
				rows.push( `  ${ slug.padEnd( 44 ) } ${ ( from ?? '–' ).padEnd( 10 ) } → ${ to }${ manual.has( slug ) ? '  (store)' : '' }` );
			}
		};
		add( 'core', production.core, versions.core );
		for ( const [ slug, version ] of Object.entries( versions.themes ) ) {
			add( slug, production.themes[ slug ], version );
		}
		for ( const [ slug, version ] of Object.entries( versions.plugins ) ) {
			add( slug, production.plugins[ slug ], version );
		}
		console.log( rows.length ? `Changed from production:\n${ rows.join( '\n' ) }\n` : 'Same versions as production.\n' );
		if ( allLatest ) {
			const same = [ ...manual ].filter( ( slug ) => slug in versions.plugins && versions.plugins[ slug ] === production.plugins[ slug ] );
			if ( same.length ) {
				console.log( `Premium plugins with no newer version in the store: ${ same.join( ', ' ) }\n` );
			}
		}
	}
}

/** Newest version in <store>/plugins/<slug>/ (folders and <version>.zip files). */
function newestInStore( slug ) {
	const dir = join( PLUGIN_STORE, slug );
	if ( ! existsSync( dir ) ) {
		return null;
	}
	const found = readdirSync( dir )
		.filter( ( e ) => ! e.startsWith( '.' ) )
		.map( ( e ) => e.replace( /\.zip$/i, '' ) );
	return found.sort( compareVersions ).at( -1 ) ?? null;
}

function latestVersion( type, slug ) {
	try {
		const api = `https://api.wordpress.org/${ type }s/info/1.2/?action=${ type }_information&slug=${ encodeURIComponent( slug ) }`;
		return JSON.parse( execFileSync( 'curl', [ '-gfsSL', api ], { encoding: 'utf8' } ) ).version ?? null;
	} catch {
		return null;
	}
}

/** Unzip and move the plugin's own folder to `dir`. */
function extract( zip, slug, dir ) {
	const tmp = mkdtempSync( join( tmpdir(), 'wp-test-kit-' ) );
	execFileSync( 'unzip', [ '-q', zip, '-d', tmp ] );
	const entries = readdirSync( tmp ).filter( ( e ) => e !== '__MACOSX' );
	// Zips usually contain one top-level folder (named after the slug).
	let source = tmp;
	if ( entries.includes( slug ) ) {
		source = join( tmp, slug );
	} else if ( entries.length === 1 && statSync( join( tmp, entries[ 0 ] ) ).isDirectory() ) {
		source = join( tmp, entries[ 0 ] );
	}
	mkdirSync( join( dir, '..' ), { recursive: true } );
	rmSync( dir, { recursive: true, force: true } );
	cpSync( source, dir, { recursive: true } );
	rmSync( tmp, { recursive: true, force: true } );
}
