// Put downloaded plugin zips (premium plugins from the vendors' sites) into the
// plugin store, named after the version in their plugin header:
//
//   env:import-plugins                  zips in env/data/plugins/
//   env:import-plugins ~/Downloads     zips in that folder
//   env:import-plugins ~/Downloads/some-plugin.zip
//
// Each zip ends up as <store>/plugins/<slug>/<version>/ (the slug is the plugin's
// folder in the zip; vendor zips that contain the plugin zip are unpacked
// twice). Versions already in the store and plugins under "excluded" in
// tests/versions.json are skipped. The zips are left where they are.
//
// tests/versions.json isn't changed: it lists what production runs. To test a
// stored version: env:use <slug>=<version>.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DATA_DIR, ENV_DIR, PLUGIN_STORE, VERSIONS_FILE } from '../config.mjs';
import { fail, moveDir, pluginVersion, readVersions, rel, userPath } from '../lib.mjs';

const TMP = join( ENV_DIR, '.plugin-import-tmp' );

let production;
let excluded;
let rows;

export default function importPlugins( args ) {
	const source = args[ 0 ] ? userPath( args[ 0 ] ) : join( DATA_DIR, 'plugins' );
	if ( ! existsSync( source ) ) {
		fail( `${ source } doesn't exist. Put the plugin zips into ${ rel( join( DATA_DIR, 'plugins' ) ) }/ or pass a folder or zip.` );
	}
	const zips = statSync( source ).isDirectory()
		? readdirSync( source ).filter( ( f ) => f.toLowerCase().endsWith( '.zip' ) ).sort().map( ( f ) => join( source, f ) )
		: [ source ];
	if ( ! zips.length ) {
		fail( `No .zip files in ${ source }.` );
	}

	const versions = readVersions();
	production = { ...versions.plugins };
	excluded = new Set( Object.keys( versions.excluded ?? {} ) );
	rows = [];

	rmSync( TMP, { recursive: true, force: true } );
	try {
		for ( const zip of zips ) {
			importZip( zip );
		}
	} finally {
		rmSync( TMP, { recursive: true, force: true } );
	}

	console.log( '' );
	for ( const row of rows ) {
		console.log( row );
	}
	console.log( '\nTo test a version: npm run env:use -- <slug>=<version>, then npx wp-env start.' );
}

function importZip( zip ) {
	const dest = join( TMP, String( rows.length ) + '-' + basename( zip, '.zip' ).replace( /[^\w.-]/g, '_' ) );
	unzip( zip, dest );
	const plugins = findPlugins( dest );
	if ( ! plugins.length ) {
		rows.push( `  ? ${ basename( zip ) }: no plugin folder with a plugin header found, skipped` );
		return;
	}
	for ( const { slug, dir } of plugins ) {
		store( basename( zip ), slug, dir );
	}
}

/**
 * The plugin folders in an unpacked zip: top-level folders whose PHP files
 * have a "Plugin Name:" header. A vendor package (documentation, licenses and
 * the plugin as a zip of its own) is searched again inside its zips.
 */
function findPlugins( root, depth = 0 ) {
	const found = [];
	for ( const name of readdirSync( root ) ) {
		const path = join( root, name );
		if ( name === '__MACOSX' || name.startsWith( '.' ) ) {
			continue;
		}
		if ( statSync( path ).isDirectory() && pluginVersion( path, name ) ) {
			found.push( { slug: name, dir: path } );
		}
	}
	if ( found.length || depth > 1 ) {
		return found;
	}
	// No plugin at the top: look into nested zips and single wrapper folders.
	for ( const name of readdirSync( root ) ) {
		const path = join( root, name );
		if ( name.toLowerCase().endsWith( '.zip' ) ) {
			const inner = join( root, `${ name }-unpacked` );
			unzip( path, inner );
			found.push( ...findPlugins( inner, depth + 1 ) );
		} else if ( statSync( path ).isDirectory() && name !== '__MACOSX' ) {
			found.push( ...findPlugins( path, depth + 1 ) );
		}
	}
	return found;
}

function store( zipName, slug, dir ) {
	const version = pluginVersion( dir, slug );
	const label = `${ slug } ${ version }`.padEnd( 44 );
	const note = production[ slug ] ? `production: ${ production[ slug ] }` : `not in ${ rel( VERSIONS_FILE ) }`;
	if ( excluded.has( slug ) ) {
		rows.push( `  - ${ label } excluded in ${ rel( VERSIONS_FILE ) }, skipped (${ zipName })` );
		return;
	}
	const target = join( PLUGIN_STORE, slug, version );
	if ( existsSync( target ) && readdirSync( target ).length ) {
		rows.push( `  = ${ label } already in the store (${ note })` );
		return;
	}
	mkdirSync( join( PLUGIN_STORE, slug ), { recursive: true } );
	rmSync( target, { recursive: true, force: true } );
	moveDir( dir, target );
	rows.push( `  + ${ label } → ${ target.replace( process.env.HOME, '~' ) } (${ note })` );
}

function unzip( zip, dest ) {
	mkdirSync( dest, { recursive: true } );
	execFileSync( 'unzip', [ '-q', '-o', zip, '-d', dest ], { stdio: [ 'ignore', 'ignore', 'inherit' ] } );
}
