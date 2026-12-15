// Import an UpdraftPlus backup from production into env/.
//
//   env:import-updraft                      newest backup of each type in env/data/updraft/
//   env:import-updraft ~/Downloads        the same, in that folder
//   env:import-updraft ~/Downloads/backup_2026-12-01-0300_Site_0123456789ab
//                                                    only that set (a file of it or its prefix)
//
// A set is all files sharing one "backup_<date>_<site>_<id>" prefix. UpdraftPlus
// often keeps the uploads in their own set, so without a named set each type
// comes from the newest set that contains it:
//   -db.gz                         → env/data/db/updraft-<date>.sql.gz (import it with env:reset-db)
//   -plugins.zip, -plugins2.zip…   → <store>/plugins/<slug>/<version>/ for versions not in the store yet
//   -themes.zip…                   → <store>/themes/<slug>/<version>/ (themes listed in tests/versions.json)
//   -uploads.zip, -uploads2.zip…   → env/data/uploads/ (replaces its contents)
//                                    multisite: only the site's (config `site`): sites/<id>/, or
//                                    for the main site everything but sites/
//   -others.zip…                   → env/data/languages/ (only the languages/ folder)
// Numbered zips are parts of one archive: they are extracted on top of each other,
// in part order. Incremental backups (later parts with a later date but the same
// backup ID) belong to the same set, so later increments overwrite older files.
// tests/versions.json is updated to the plugin and theme versions found in the
// backup, and `core` to the WordPress version in the dump's header.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, copyFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DATA_DIR, ENV_DIR, PLUGIN_STORE, ROOT, THEME_STORE, VERSIONS_FILE } from '../config.mjs';
import { fail, moveDir, pluginVersion, readVersions, rel, themeVersion, userPath, writeJson } from '../lib.mjs';
import { chosenSite, describeSite, readDumpHeader } from './multisite.mjs';

const UPLOADS_DIR = join( DATA_DIR, 'uploads' );
const DB_DIR = join( DATA_DIR, 'db' );
const TMP = join( ENV_DIR, '.updraft-tmp' );

let versions;
let changes;

export default function importUpdraft( args ) {
	const set = findSet( args[ 0 ] );
	console.log( 'Backup files:' );
	for ( const [ type, files ] of Object.entries( set.files ) ) {
		const from = set.from[ type ] ? `set ${ set.from[ type ].nonce } of ${ set.from[ type ].date }: ` : '';
		const names = files.map( ( f ) => basename( f ) );
		const list = names.length > 3 ? `${ names.length } files, ${ names[ 0 ] } … ${ names.at( -1 ) }` : names.join( ', ' );
		console.log( `  ${ type.padEnd( 8 ) } ${ from }${ list || '–' }` );
	}
	console.log();

	versions = readVersions();
	changes = [];
	rmSync( TMP, { recursive: true, force: true } );
	mkdirSync( TMP, { recursive: true } );

	try {
		if ( set.files.db.length ) {
			importDatabase( set.files.db[ 0 ] );
		}
		if ( set.files.plugins.length ) {
			importCode( 'plugins', set.files.plugins, PLUGIN_STORE, versions.plugins, pluginVersion );
		}
		if ( set.files.themes.length ) {
			importCode( 'themes', set.files.themes, THEME_STORE, versions.themes, themeVersion );
		}
		if ( set.files.uploads.length ) {
			importUploads( set.files.uploads, set.files.db[ 0 ] ?? newestDump() );
		}
		if ( set.files.others.length ) {
			importLanguages( set.files.others );
		}
	} finally {
		rmSync( TMP, { recursive: true, force: true } );
	}

	if ( changes.length ) {
		writeJson( VERSIONS_FILE, versions );
		console.log( `\nUpdated ${ rel( VERSIONS_FILE ) }:\n  ${ changes.join( '\n  ' ) }` );
	} else {
		console.log( `\n${ rel( VERSIONS_FILE ) } already matches the backup.` );
	}
	console.log( '\nNext: npm run env:use && npx wp-env start && npm run env:reset-db' );
}

// ---------------------------------------------------------------------------

function findSet( arg ) {
	let dir = join( DATA_DIR, 'updraft' );
	let wantedNonce = null;
	if ( arg ) {
		const path = userPath( arg );
		if ( existsSync( path ) && statSync( path ).isDirectory() ) {
			dir = path;
		} else {
			// A file of the set, or its prefix.
			dir = resolve( path, '..' );
			wantedNonce = basename( path ).match( /_([0-9a-f]{12})(-|$)/ )?.[ 1 ] ?? null;
		}
	}
	if ( ! existsSync( dir ) ) {
		fail( `Folder not found: ${ dir }\nPut the UpdraftPlus files into ${ rel( join( DATA_DIR, 'updraft' ) ) }/ or pass their folder.` );
	}
	const sets = {};
	for ( const name of readdirSync( dir ) ) {
		const match = name.match( /^(backup_(\d{4}-\d{2}-\d{2}-\d{4})_.+_([0-9a-f]{12}))-(db|plugins|themes|uploads|others|mu-plugins)(\d*)\.(gz|zip|crypt|gz\.crypt)$/ );
		if ( ! match ) {
			continue;
		}
		const [ , , date, nonce, type, part ] = match;
		if ( wantedNonce && nonce !== wantedNonce ) {
			continue;
		}
		if ( name.endsWith( '.crypt' ) ) {
			fail( `${ name } is encrypted. Decrypt it in UpdraftPlus (or download it decrypted) first.` );
		}
		// Incremental backups add parts with a later date but the same nonce: one set.
		const entry = sets[ nonce ] ??= { date, files: { db: [], plugins: [], themes: [], uploads: [], others: [] } };
		if ( date > entry.date ) {
			entry.date = date;
		}
		if ( entry.files[ type ] ) {
			entry.files[ type ].push( { path: join( dir, name ), part: Number( part || 1 ) } );
		}
	}
	const all = Object.entries( sets ).sort( ( x, y ) => y[ 1 ].date.localeCompare( x[ 1 ].date ) );
	if ( ! all.length ) {
		fail( `No UpdraftPlus backup files (backup_…-db.gz, -plugins.zip, -uploads.zip…) in ${ dir }` );
	}
	// Each type from the newest set that has it (with a named set there is only one).
	const result = { files: {}, from: {} };
	for ( const type of [ 'db', 'plugins', 'themes', 'uploads', 'others' ] ) {
		const found = all.find( ( [ , entry ] ) => entry.files[ type ].length );
		result.files[ type ] = found ? found[ 1 ].files[ type ].sort( ( x, y ) => x.part - y.part ).map( ( f ) => f.path ) : [];
		if ( found ) {
			result.from[ type ] = { nonce: found[ 0 ], date: found[ 1 ].date };
		}
	}
	return result;
}

function importDatabase( file ) {
	try {
		execFileSync( 'gzip', [ '-t', file ] );
	} catch {
		fail( `${ basename( file ) } is not a valid gzip file.` );
	}
	mkdirSync( DB_DIR, { recursive: true } );
	const date = basename( file ).match( /^backup_(\d{4}-\d{2}-\d{2}-\d{4})_/ )[ 1 ];
	const target = join( DB_DIR, `updraft-${ date }.sql.gz` );
	copyFileSync( file, target );
	console.log( `Database → ${ rel( target ) }` );
	const header = readDumpHeader( file );
	if ( header.wordpress && versions.core !== header.wordpress ) {
		changes.push( `core ${ versions.core } → ${ header.wordpress }` );
		versions.core = header.wordpress;
	}
	const wpEnvFile = join( ROOT, '.wp-env.json' );
	const phpVersion = existsSync( wpEnvFile ) ? JSON.parse( readFileSync( wpEnvFile, 'utf8' ) ).phpVersion : null;
	if ( header.php && phpVersion && String( phpVersion ) !== header.php ) {
		console.warn( `Production runs PHP ${ header.php }, .wp-env.json has phpVersion ${ phpVersion }: change it to match.` );
	}
	const site = chosenSite( header );
	if ( site ) {
		console.log( `Multisite backup: env:reset-db imports ${ describeSite( site ) }` );
	}
}

function newestDump() {
	if ( ! existsSync( DB_DIR ) ) {
		return null;
	}
	return readdirSync( DB_DIR ).filter( ( f ) => /\.sql(\.gz)?$/.test( f ) && ! f.startsWith( '.' ) )
		.map( ( f ) => join( DB_DIR, f ) ).sort( ( a, b ) => statSync( b ).mtimeMs - statSync( a ).mtimeMs )[ 0 ] ?? null;
}

/** Extract all parts into one folder, so archives split across zips merge. */
function extractParts( files, folder ) {
	const dest = join( TMP, folder );
	mkdirSync( dest, { recursive: true } );
	for ( const file of files ) {
		console.log( `Extracting ${ basename( file ) }…` );
		execFileSync( 'unzip', [ '-q', '-o', file, '-d', dest ], { stdio: [ 'ignore', 'ignore', 'inherit' ] } );
	}
	// UpdraftPlus puts everything under plugins/, themes/ or uploads/.
	return existsSync( join( dest, folder ) ) ? join( dest, folder ) : dest;
}

function importCode( folder, files, store, listed, getVersion ) {
	const root = extractParts( files, folder );
	const excluded = new Set( Object.keys( versions.excluded ?? {} ) );
	const unknown = [];
	const inBackup = readdirSync( root );
	for ( const slug of inBackup ) {
		const dir = join( root, slug );
		if ( ! statSync( dir ).isDirectory() || excluded.has( slug ) ) {
			continue;
		}
		const version = getVersion( dir, slug );
		if ( ! version ) {
			console.warn( `  ? ${ slug }: no version found, skipped` );
			continue;
		}
		if ( ! ( slug in listed ) ) {
			unknown.push( `${ slug } ${ version }` );
			continue;
		}
		const target = join( store, slug, version );
		if ( existsSync( target ) && readdirSync( target ).length ) {
			console.log( `  = ${ slug } ${ version } (already in the store)` );
		} else {
			mkdirSync( join( store, slug ), { recursive: true } );
			rmSync( target, { recursive: true, force: true } );
			moveDir( dir, target );
			console.log( `  + ${ slug } ${ version } → ${ target.replace( process.env.HOME, "~" ) }` );
		}
		if ( listed[ slug ] !== version ) {
			changes.push( `${ slug } ${ listed[ slug ] } → ${ version }` );
			listed[ slug ] = version;
		}
	}
	const missing = Object.keys( listed ).filter( ( slug ) => ! inBackup.includes( slug ) );
	if ( missing.length && folder === 'plugins' ) {
		console.warn( `  Not in the backup: ${ missing.join( ', ' ) }` );
	}
	if ( unknown.length ) {
		console.log( `  Not in ${ rel( VERSIONS_FILE ) } (add to "${ folder }" or "excluded" if they matter): ${ unknown.join( ', ' ) }` );
	}
}

function importUploads( files, dump ) {
	let root = extractParts( files, 'uploads' );
	// A network keeps the other sites' uploads in sites/<id>/.
	const site = dump ? chosenSite( readDumpHeader( dump ) ) : null;
	if ( site && ! site.isMain ) {
		root = join( root, 'sites', String( site.id ) );
		if ( ! existsSync( root ) ) {
			fail( `The uploads backup has no sites/${ site.id }/ folder for ${ describeSite( site ) }.` );
		}
	} else if ( site ) {
		rmSync( join( root, 'sites' ), { recursive: true, force: true } );
	} else if ( ! dump && existsSync( join( root, 'sites' ) ) ) {
		console.warn( 'The uploads contain a sites/ folder (multisite), but there is no database to tell which site: importing all of it.' );
	}
	mkdirSync( UPLOADS_DIR, { recursive: true } );
	// Empty the folder instead of deleting it: it's bind-mounted into the running containers.
	for ( const entry of readdirSync( UPLOADS_DIR ) ) {
		rmSync( join( UPLOADS_DIR, entry ), { recursive: true, force: true } );
	}
	for ( const entry of readdirSync( root ) ) {
		moveDir( join( root, entry ), join( UPLOADS_DIR, entry ) );
	}
	console.log( `Uploads → ${ rel( UPLOADS_DIR ) }/ (${ readdirSync( UPLOADS_DIR ).length } top-level entries)` );
}

/** -others.zip holds the rest of wp-content; only languages/ is used. */
function importLanguages( files ) {
	const root = extractParts( files, 'others' );
	const source = [ join( root, 'languages' ), join( root, 'wp-content', 'languages' ) ].find( ( dir ) => existsSync( dir ) );
	if ( ! source ) {
		console.log( 'No languages/ folder in the -others backup.' );
		return;
	}
	const target = join( DATA_DIR, 'languages' );
	mkdirSync( target, { recursive: true } );
	for ( const entry of readdirSync( target ) ) {
		rmSync( join( target, entry ), { recursive: true, force: true } );
	}
	for ( const entry of readdirSync( source ) ) {
		moveDir( join( source, entry ), join( target, entry ) );
	}
	console.log( `Translations → ${ rel( target ) }/` );
}
