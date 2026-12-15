// Replace the wp-env database with a copy of production and make it safe to use.
//
//   env:reset-db                         newest dump in env/data/db/
//   env:reset-db env/data/db/site.sql.gz
//
// Steps: import → (multisite: make the chosen site a single site) → rename
// the table prefix to wp_ → point URLs at the local site → anonymize personal
// data → create a local admin → activate the plugin set (and compare it with
// production's) → run DB updates → project hook `afterReset` → test users →
// smoke-test pages.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { ADMIN, CONTAINER_PROJECT_DIR, DATA_DIR, KIT_DIR, ROOT, SITE_PLUGINS_FILE, SITE_URL, projectHooks } from '../config.mjs';
import { activatePluginSet, fail, readActiveVersions, rel, sql, wp, wpEvalFile, writeJson } from '../lib.mjs';
import { chosenSite, describeSite, extractSite, pluginFiles, readDumpHeader, writeFilteredDump } from './multisite.mjs';
import { activeQuirks } from '../quirks.mjs';
import { runUpdates } from './updates.mjs';
import { createTestUsers } from './users.mjs';
import { discoverUrls } from './urls.mjs';

const DB_DIR = join( DATA_DIR, 'db' );

export default async function resetDb( args ) {
	const dump = args[ 0 ] ? resolve( args[ 0 ] ) : newestDump();
	if ( ! dump || ! existsSync( dump ) ) {
		fail( `No database dump found. Put a production export (.sql or .sql.gz) into ${ rel( DB_DIR ) }/ (or run env:import-updraft).` );
	}
	if ( ! dump.startsWith( ROOT + '/' ) ) {
		fail( 'The dump must be inside the project folder (the containers only see that).' );
	}

	const site = chosenSite( readDumpHeader( dump ) );
	let sqlFile = dump;
	if ( site ) {
		console.log( `Multisite backup: importing ${ describeSite( site ) }` );
		sqlFile = join( DB_DIR, '.import.sql' );
		console.log( `Unpacking ${ basename( dump ) } without the other sites' tables…` );
		writeFilteredDump( dump, sqlFile, site );
	} else if ( dump.endsWith( '.gz' ) ) {
		sqlFile = join( DB_DIR, '.import.sql' );
		console.log( `Unpacking ${ basename( dump ) }…` );
		execFileSync( 'sh', [ '-c', 'gunzip -c "$1" > "$2"', 'sh', dump, sqlFile ] );
	}

	const prefix = site ? site.prefix : detectPrefix( sqlFile );
	console.log( `Importing ${ basename( dump ) } (table prefix ${ prefix })…` );
	wp( [ 'db', 'reset', '--yes' ] );
	try {
		wp( [ 'db', 'import', `${ CONTAINER_PROJECT_DIR }/${ rel( sqlFile ) }` ] );
	} finally {
		if ( sqlFile !== dump ) {
			rmSync( sqlFile, { force: true } );
		}
	}

	const networkPlugins = site ? extractSite( site ).networkPlugins : [];

	if ( prefix !== 'wp_' ) {
		renamePrefix( prefix );
	}

	const productionPlugins = [ ...pluginFiles( sql( "SELECT option_value FROM wp_options WHERE option_name = 'active_plugins'" ) ), ...networkPlugins ];
	const productionUrl = sql( "SELECT option_value FROM wp_options WHERE option_name = 'home'" );
	const localUrl = SITE_URL;
	// A network's other sites keep their uploads in <main site>/wp-content/uploads/sites/<id>/,
	// which env:import-updraft moved to the top of env/data/uploads/.
	const uploads = [];
	if ( site && site.uploadsUrl !== `${ productionUrl }/wp-content/uploads` ) {
		uploads.push( [ site.uploadsUrl, `${ localUrl }/wp-content/uploads` ] );
		uploads.push( [ site.uploadsUrl.replace( /^https?:/, '' ), `${ localUrl.replace( /^https?:/, '' ) }/wp-content/uploads` ] );
	}
	console.log( `Replacing ${ productionUrl } → ${ localUrl }…` );
	const productionHost = productionUrl.replace( /^https?:/, '' );
	const localHost = localUrl.replace( /^https?:/, '' );
	const replace = ( from, to ) => wp( [ 'search-replace', from, to, '--all-tables', '--precise', '--skip-plugins', '--skip-themes', '--quiet' ] );
	// Page builders store their data as JSON with escaped slashes (https:\/\/…).
	const escape = ( url ) => url.replace( /\//g, '\\/' );
	for ( const [ from, to ] of uploads ) {
		console.log( `Replacing ${ from } → ${ to }…` );
		replace( from, to );
		replace( escape( from ), escape( to ) );
	}
	replace( productionUrl, localUrl );
	replace( productionHost, localHost );
	replace( escape( productionUrl ), escape( localUrl ) );
	replace( escape( productionHost ), escape( localHost ) );

	console.log( 'Anonymizing personal data…' );
	anonymize();

	console.log( `Creating local admin "${ ADMIN.login }"…` );
	wp( [ 'user', 'create', ADMIN.login, ADMIN.email, '--role=administrator', `--user_pass=${ ADMIN.password }`, '--skip-plugins', '--skip-themes' ] );

	const productionSlugs = [ ...new Set( productionPlugins.map( pluginSlug ) ) ].sort();
	if ( site ) {
		writeJson( SITE_PLUGINS_FILE, { site: site.id, home: site.home, plugins: productionSlugs } );
	} else {
		rmSync( SITE_PLUGINS_FILE, { force: true } );
	}
	activatePluginSet();
	comparePluginSet( productionSlugs, !! site );
	// WP-CLI's search-replace skips settings stored as PHP objects (Borlabs Cookie,
	// Elementor…): rewrite those with the plugins' classes loaded.
	console.log( 'Replacing URLs in plugin settings stored as objects…' );
	const objectReplacer = join( KIT_DIR, 'php/replace-in-objects.php' );
	wpEvalFile( objectReplacer, [ productionUrl, localUrl ], { allowFail: true } );
	wpEvalFile( objectReplacer, [ productionHost, localHost ], { allowFail: true } );
	const context = { productionUrl, localUrl, productionHost, localHost };
	for ( const quirk of activeQuirks() ) {
		await quirk.afterReset?.( context );
	}
	fixUploadsFiles( [ ...uploads, [ productionUrl, localUrl ], [ productionHost, localHost ] ] );
	await runUpdates();
	await ( await projectHooks() ).afterReset?.( context );
	await createTestUsers();
	await discoverUrls();
	// One request rebuilds deleted caches (e.g. Borlabs' config file, Elementor
	// CSS) before tests run in parallel: Borlabs fails with a fatal error
	// ("targetFolderNotWritable") when several requests rebuild its cache at once.
	try {
		const response = await fetch( `${ localUrl }/` );
		console.log( `Warmed up caches (home page: HTTP ${ response.status })` );
	} catch ( error ) {
		console.warn( `Couldn't load the home page to warm up caches: ${ error.message }` );
	}
	console.log( `\nDone. Log in at ${ localUrl }/wp-admin/ as ${ ADMIN.login } / ${ ADMIN.password }` );
}

/**
 * Warn when the selected plugins (tests/versions.json) differ from the ones
 * active on production (the dump's active_plugins, plus a network's
 * network-activated plugins).
 */
function comparePluginSet( productionSlugs, multisite ) {
	const versions = readActiveVersions();
	const excluded = new Set( Object.keys( versions.excluded ?? {} ) );
	const production = new Set( productionSlugs );
	const selected = new Set( Object.keys( versions.plugins ) );
	const notSelected = [ ...production ].filter( ( slug ) => ! selected.has( slug ) && ! excluded.has( slug ) ).sort();
	if ( notSelected.length ) {
		console.warn( `Active on production, not in tests/versions.json (add to "plugins" or "excluded"): ${ notSelected.join( ', ' ) }` );
	}
	// From a multisite, tests/versions.json may list other sites' plugins too (left inactive here).
	const notActive = [ ...selected ].filter( ( slug ) => ! production.has( slug ) ).sort();
	if ( notActive.length && ! multisite ) {
		console.warn( `In tests/versions.json, not active on production: ${ notActive.join( ', ' ) }` );
	}
}

/** "dir/file.php" → "dir"; a single-file plugin "file.php" → "file". */
function pluginSlug( file ) {
	return file.includes( '/' ) ? file.split( '/' )[ 0 ] : file.replace( /\.php$/, '' );
}

function newestDump() {
	if ( ! existsSync( DB_DIR ) ) {
		return null;
	}
	const dumps = readdirSync( DB_DIR )
		.filter( ( f ) => /\.sql(\.gz)?$/.test( f ) && ! f.startsWith( '.' ) )
		.map( ( f ) => join( DB_DIR, f ) )
		.sort( ( a, b ) => statSync( b ).mtimeMs - statSync( a ).mtimeMs );
	return dumps[ 0 ] ?? null;
}

function detectPrefix( file ) {
	let output = '';
	try {
		output = execFileSync( 'grep', [ '-oE', 'CREATE TABLE `[A-Za-z0-9_]+`', file ], {
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024,
			env: { ...process.env, LC_ALL: 'C' },
		} );
	} catch {
		// grep exits 1 when nothing matches.
	}
	const tables = new Set( [ ...output.matchAll( /`([A-Za-z0-9_]+)`/g ) ].map( ( m ) => m[ 1 ] ) );
	// Plugins have tables ending in "options" too (e.g. borlabs_cookie_service_options):
	// take the shortest prefix that also has the core posts and users tables.
	const prefix = [ ...tables ]
		.filter( ( t ) => t.endsWith( 'options' ) )
		.map( ( t ) => t.slice( 0, -'options'.length ) )
		.filter( ( p ) => tables.has( `${ p }posts` ) && tables.has( `${ p }users` ) )
		.sort( ( a, b ) => a.length - b.length )[ 0 ];
	if ( prefix === undefined ) {
		fail( 'Could not find the WordPress core tables in the dump.' );
	}
	return prefix;
}

function renamePrefix( from ) {
	console.log( `Renaming tables ${ from }* → wp_*…` );
	const tables = sql( 'SHOW TABLES' ).split( '\n' ).filter( ( t ) => t.startsWith( from ) );
	const renames = tables.map( ( t ) => `\`${ t }\` TO \`wp_${ t.slice( from.length ) }\`` );
	sql( `RENAME TABLE ${ renames.join( ', ' ) }` );
	const n = from.length;
	sql( `UPDATE wp_options SET option_name = CONCAT('wp_', SUBSTRING(option_name, ${ n + 1 })) WHERE LEFT(option_name, ${ n }) = '${ from }'` );
	sql( `UPDATE wp_usermeta SET meta_key = CONCAT('wp_', SUBSTRING(meta_key, ${ n + 1 })) WHERE LEFT(meta_key, ${ n }) = '${ from }'` );
}

function anonymize() {
	const tables = new Set( sql( 'SHOW TABLES' ).split( '\n' ) );
	const run = ( table, query ) => tables.has( table ) && sql( query );

	// Users: no real names, e-mails, logins or passwords.
	run( 'wp_users', `UPDATE wp_users SET
		user_login = CONCAT('user', ID), user_nicename = CONCAT('user', ID),
		user_email = CONCAT('user', ID, '@example.test'), display_name = CONCAT('User ', ID),
		user_url = '', user_pass = '!', user_activation_key = ''` );
	run( 'wp_usermeta', `UPDATE wp_usermeta SET meta_value = CONCAT('user', user_id, '@example.test')
		WHERE meta_key IN ('billing_email', 'shipping_email')` );
	run( 'wp_usermeta', `UPDATE wp_usermeta SET meta_value = CONCAT('User ', user_id) WHERE meta_key IN ('nickname')` );
	run( 'wp_usermeta', `UPDATE wp_usermeta SET meta_value = 'Test'
		WHERE meta_key IN ('first_name', 'last_name', 'billing_first_name', 'billing_last_name', 'shipping_first_name', 'shipping_last_name')` );
	run( 'wp_usermeta', `UPDATE wp_usermeta SET meta_value = ''
		WHERE meta_key IN ('billing_company', 'billing_address_1', 'billing_address_2', 'billing_phone', 'billing_vat',
			'shipping_company', 'shipping_address_1', 'shipping_address_2', 'shipping_phone', 'description')` );
	run( 'wp_usermeta', `DELETE FROM wp_usermeta WHERE meta_key IN ('session_tokens', '_application_passwords')` );

	// WooCommerce orders (HPOS tables and legacy post meta).
	run( 'wp_wc_orders', `UPDATE wp_wc_orders SET billing_email = CONCAT('order', id, '@example.test'),
		ip_address = '127.0.0.1', user_agent = '', customer_note = ''` );
	run( 'wp_wc_order_addresses', `UPDATE wp_wc_order_addresses SET first_name = 'Test', last_name = 'Customer',
		company = '', address_1 = 'Test Street 1', address_2 = '', phone = '', email = CONCAT('order', order_id, '@example.test')` );
	run( 'wp_postmeta', `UPDATE wp_postmeta SET meta_value = 'Test'
		WHERE meta_key IN ('_billing_first_name', '_billing_last_name', '_shipping_first_name', '_shipping_last_name')` );
	run( 'wp_postmeta', `UPDATE wp_postmeta SET meta_value = ''
		WHERE meta_key IN ('_billing_company', '_billing_address_1', '_billing_address_2', '_billing_phone',
			'_shipping_company', '_shipping_address_1', '_shipping_address_2', '_shipping_phone',
			'_customer_ip_address', '_customer_user_agent', '_billing_address_index', '_shipping_address_index')` );
	run( 'wp_postmeta', `UPDATE wp_postmeta SET meta_value = CONCAT('order', post_id, '@example.test') WHERE meta_key = '_billing_email'` );
	run( 'wp_posts', `UPDATE wp_posts SET post_excerpt = '' WHERE post_type = 'shop_order'` );
	run( 'wp_wc_customer_lookup', `UPDATE wp_wc_customer_lookup SET first_name = 'Test', last_name = 'Customer',
		username = CONCAT('user', customer_id), email = CONCAT('customer', customer_id, '@example.test'), city = '', postcode = ''` );

	// Comments and reviews: keep the shown name, drop e-mail and IP.
	run( 'wp_comments', `UPDATE wp_comments SET comment_author_email = CONCAT('comment', comment_ID, '@example.test'),
		comment_author_IP = '127.0.0.1', comment_agent = ''` );

	// Secrets, sessions and logs.
	for ( const table of tables ) {
		if ( /^wp_(woocommerce_sessions|woocommerce_api_keys|wc_rate_limits|wc_webhooks|actionscheduler_logs)$/.test( table )
			|| /mail_?log|wpml_mails|post_smtp|^wp_wf|redirection_(logs|404)|wpr_rucss|wpr_above_the_fold/i.test( table ) ) {
			sql( `TRUNCATE TABLE \`${ table }\`` );
		}
	}
	// Don't run queued production jobs (e-mails, ERP syncs, feeds).
	run( 'wp_actionscheduler_actions', `UPDATE wp_actionscheduler_actions SET status = 'canceled' WHERE status = 'pending'` );
	sql( "DELETE FROM wp_options WHERE option_name LIKE '\\_transient\\_%' OR option_name LIKE '\\_site\\_transient\\_%'" );
}

/**
 * Generated files in uploads (page builders' local Google Fonts CSS, Borlabs
 * Cookie config…) contain absolute production URLs. Media folders (years)
 * are skipped.
 */
function fixUploadsFiles( replacements ) {
	const uploads = join( DATA_DIR, 'uploads' );
	if ( ! existsSync( uploads ) ) {
		return;
	}
	let changed = 0;
	const walk = ( dir ) => {
		for ( const entry of readdirSync( dir, { withFileTypes: true } ) ) {
			const path = join( dir, entry.name );
			if ( entry.isDirectory() ) {
				if ( dir !== uploads || ! /^\d{4}$/.test( entry.name ) ) {
					walk( path );
				}
			} else if ( /\.(css|js|json)$/.test( entry.name ) ) {
				const before = readFileSync( path, 'utf8' );
				let after = before;
				for ( const [ from, to ] of replacements ) {
					after = after.split( from ).join( to ).split( from.replace( /\//g, '\\/' ) ).join( to.replace( /\//g, '\\/' ) );
				}
				if ( after !== before ) {
					writeFileSync( path, after );
					changed++;
				}
			}
		}
	};
	walk( uploads );
	console.log( `Fixed production URLs in ${ changed } generated file(s) in ${ rel( uploads ) }/` );
}
