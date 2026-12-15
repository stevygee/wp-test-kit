// Multisite backups: pick one site of the network and turn it into a single
// site. Used by env:import-updraft (uploads, core version) and env:reset-db
// (database).
//
// UpdraftPlus writes the network's sites into the dump's header:
//   # Site info: multisite=1
//   # Site info: multisite_data=[{"blog_id":1,"domain":…,"home":…,"uploads_url":…},…]
//   # Site info: multisite_main_site_id=1
// The site comes from the config's `site` (blog ID or domain); without it, the
// main site.
import { spawnSync } from 'node:child_process';
import { config } from '../config.mjs';
import { fail, sql } from '../lib.mjs';

/**
 * The comment header of a dump (.sql or .sql.gz): { wordpress, php, prefix,
 * multisite, sites: [{ blog_id, domain, path, home, uploads_url }], mainSiteId }.
 */
export function readDumpHeader( file ) {
	const command = file.endsWith( '.gz' ) ? 'gunzip -c "$1" 2>/dev/null | head -c 1000000' : 'head -c 1000000 "$1"';
	const text = spawnSync( 'sh', [ '-c', command, 'sh', file ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 } ).stdout ?? '';
	const value = ( pattern ) => text.match( pattern )?.[ 1 ]?.trim();
	const header = {
		wordpress: value( /^# WordPress Version: ([^,\n]+)/m ),
		php: value( /^# WordPress Version: .*running on PHP (\d+\.\d+)/m ),
		prefix: value( /^# Table prefix: (\S+)/m ),
		multisite: value( /^# Site info: multisite=(\d)/m ) === '1',
		sites: [],
		mainSiteId: Number( value( /^# Site info: multisite_main_site_id=(\d+)/m ) ?? 1 ),
	};
	const data = value( /^# Site info: multisite_data=(.+)$/m );
	if ( data ) {
		try {
			header.sites = JSON.parse( data );
		} catch {
			fail( 'Could not read the list of sites in the dump header (# Site info: multisite_data).' );
		}
	}
	return header;
}

/**
 * The site to import from a multisite dump: { id, main, isMain, home,
 * uploadsUrl, prefix (the network's), sitePrefix, otherIds }. Null for a
 * single-site dump.
 */
export function chosenSite( header ) {
	if ( ! header.multisite ) {
		return null;
	}
	if ( ! header.sites.length || ! header.prefix ) {
		fail( 'The dump is from a multisite, but its header has no site list or table prefix: export it with UpdraftPlus.' );
	}
	const wanted = config.site ?? header.mainSiteId;
	const bare = ( host ) => String( host ).toLowerCase().replace( /^www\./, '' );
	const site = header.sites.find( ( s ) => ( typeof wanted === 'number' || /^\d+$/.test( wanted )
		? Number( s.blog_id ) === Number( wanted )
		: bare( s.domain ) === bare( wanted ) || bare( new URL( s.home ).host ) === bare( wanted ) ) );
	if ( ! site ) {
		const list = header.sites.map( ( s ) => `${ s.blog_id } ${ s.domain }${ s.path === '/' ? '' : s.path }` ).join( ', ' );
		fail( `Site "${ wanted }" (config \`site\`) is not in the dump. Its sites: ${ list }` );
	}
	const id = Number( site.blog_id );
	const isMain = id === header.mainSiteId;
	return {
		id,
		isMain,
		domain: site.domain,
		home: site.home.replace( /\/$/, '' ),
		uploadsUrl: site.uploads_url.replace( /\/$/, '' ),
		prefix: header.prefix,
		sitePrefix: isMain ? header.prefix : `${ header.prefix }${ id }_`,
		otherIds: header.sites.map( ( s ) => Number( s.blog_id ) ).filter( ( other ) => other !== id && other !== header.mainSiteId ),
	};
}

/** Note shown when a multisite dump is imported without a `site` in the config. */
export function describeSite( site ) {
	const how = config.site === undefined ? ' (the main site; set `site` in the config for another one)' : '';
	return `site ${ site.id } of the network, ${ site.home }${ how }`;
}

/**
 * Unpack (or copy) a dump to `target`, leaving out the tables of the network's
 * other sites (except the main site's, which share the network prefix and are
 * sorted out after the import). UpdraftPlus starts each table with
 * "# Table: `name`" and ends it with "# End of data contents of table `name`".
 */
export function writeFilteredDump( dump, target, site ) {
	const escape = ( s ) => s.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
	const skip = site.otherIds.length ? `^${ escape( site.prefix ) }(?:${ site.otherIds.join( '|' ) })_` : '(?!)';
	const read = dump.endsWith( '.gz' ) ? 'gunzip -c "$1"' : 'cat "$1"';
	const perl = 'my $skip = 0; while ( <STDIN> ) { if ( /^# Table: `([^`]+)`/ ) { $skip = $1 =~ /$ENV{TK_SKIP}/ ? 1 : 0 } print unless $skip; $skip = 0 if $skip && /^# End of data contents of table /; }';
	const result = spawnSync( 'sh', [ '-c', `set -o pipefail; ${ read } | perl -e '${ perl }' > "$2"`, 'sh', dump, target ], {
		stdio: [ 'ignore', 'inherit', 'inherit' ],
		env: { ...process.env, TK_SKIP: skip, LC_ALL: 'C' },
	} );
	if ( result.status !== 0 ) {
		fail( `Could not unpack ${ dump }.` );
	}
}

// Network settings in sitemeta that only mean something to a network; the rest
// is copied into the site's options (single sites read get_site_option() there).
const NETWORK_ONLY = [
	'active_sitewide_plugins', 'add_new_users', 'admin_user_id', 'allowedthemes', 'auto_update_plugins', 'banned_email_domains',
	'blog_count', 'blog_upload_space', 'fileupload_maxk', 'first_comment', 'first_comment_author', 'first_comment_email',
	'first_comment_url', 'first_page', 'first_post', 'illegal_names', 'initial_db_version', 'limited_email_domains', 'main_site',
	'menu_items', 'ms_files_rewriting', 'recently_activated', 'registration', 'registrationnotification', 'site_admins',
	'site_meta_supported', 'site_name', 'siteurl', 'subdomain_install', 'upload_filetypes', 'upload_space_check_disabled',
	'user_count', 'welcome_email', 'welcome_user_email', 'wpmu_upgrade_site',
];
const NETWORK_TABLES = [ 'blogs', 'blogmeta', 'blog_versions', 'registration_log', 'signups', 'site', 'sitecategories', 'sitemeta' ];

/** Plugin files ("dir/file.php") in a serialized active_plugins or active_sitewide_plugins value. */
export function pluginFiles( serialized ) {
	return [ ...String( serialized ?? '' ).matchAll( /s:\d+:"([^"]+\.php)"/g ) ].map( ( m ) => m[ 1 ] );
}

/**
 * After importing a multisite dump: make the chosen site a single site with
 * the network's table prefix, so the rest of env:reset-db works as for any
 * single site. Returns the network-activated plugin files.
 *
 * 1. Copy the network settings the site doesn't have into its options.
 * 2. Users: drop the other sites' roles and settings, keep the site's under
 *    the plain prefix, delete users with no role on the site and no posts.
 * 3. Drop the network tables, the other sites' tables and (for a site other
 *    than the main one) the main site's tables that the site has its own of.
 * 4. Rename the site's tables and prefixed option names (user_roles) to the
 *    network prefix.
 * Runs in SQL: WordPress can't load while the tables have the network's prefix.
 */
export function extractSite( site ) {
	const { prefix: P, sitePrefix: S } = site;
	const quote = ( value ) => `'${ String( value ).replace( /\\/g, '\\\\' ).replace( /'/g, "\\'" ) }'`;
	const tables = new Set( sql( 'SHOW TABLES' ).split( '\n' ).filter( Boolean ) );
	const has = ( table ) => tables.has( table );

	// 1. Network settings.
	let network = [];
	if ( has( `${ P }sitemeta` ) ) {
		const networkId = has( `${ P }blogs` ) ? sql( `SELECT site_id FROM \`${ P }blogs\` WHERE blog_id = ${ site.id }` ) || '1' : '1';
		network = pluginFiles( sql( `SELECT meta_value FROM \`${ P }sitemeta\` WHERE site_id = ${ Number( networkId ) } AND meta_key = 'active_sitewide_plugins'` ) );
		sql( `INSERT IGNORE INTO \`${ S }options\` ( option_name, option_value, autoload )
			SELECT meta_key, meta_value, 'no' FROM \`${ P }sitemeta\`
			WHERE site_id = ${ Number( networkId ) } AND meta_key NOT LIKE '\\_site\\_transient\\_%'
			AND meta_key NOT IN ( ${ NETWORK_ONLY.map( quote ).join( ', ' ) } )` );
	}

	// 2. Users.
	const metaTable = `\`${ P }usermeta\``;
	const startsWith = ( column, value ) => `LEFT( ${ column }, ${ value.length } ) = ${ quote( value ) }`;
	for ( const other of site.otherIds ) {
		sql( `DELETE FROM ${ metaTable } WHERE ${ startsWith( 'meta_key', `${ P }${ other }_` ) }` );
	}
	if ( ! site.isMain ) {
		// The main site's per-site keys have no number: drop those the site has its
		// own of, and always the main site's role, before renaming the site's keys.
		const suffixes = sql( `SELECT DISTINCT SUBSTRING( meta_key, ${ S.length + 1 } ) FROM ${ metaTable } WHERE ${ startsWith( 'meta_key', S ) }` )
			.split( '\n' ).filter( Boolean );
		const drop = [ ...new Set( [ ...suffixes, 'capabilities', 'user_level' ] ) ].map( ( suffix ) => quote( P + suffix ) );
		sql( `DELETE FROM ${ metaTable } WHERE meta_key IN ( ${ drop.join( ', ' ) } )` );
		sql( `UPDATE ${ metaTable } SET meta_key = CONCAT( ${ quote( P ) }, SUBSTRING( meta_key, ${ S.length + 1 } ) ) WHERE ${ startsWith( 'meta_key', S ) }` );
	}
	const before = Number( sql( `SELECT COUNT(*) FROM \`${ P }users\`` ) );
	const keep = `SELECT user_id FROM ( SELECT user_id FROM ${ metaTable } WHERE meta_key = ${ quote( `${ P }capabilities` ) } AND meta_value NOT IN ( '', 'a:0:{}' ) ) AS with_role
		UNION SELECT post_author FROM \`${ S }posts\``;
	sql( `DELETE FROM \`${ P }users\` WHERE ID NOT IN ( ${ keep } )` );
	sql( `DELETE FROM ${ metaTable } WHERE user_id NOT IN ( SELECT ID FROM \`${ P }users\` )` );
	const after = Number( sql( `SELECT COUNT(*) FROM \`${ P }users\`` ) );

	// 3. Tables of the network, the other sites and (for another site) the main site's twins.
	const drop = [ ...tables ].filter( ( table ) => NETWORK_TABLES.some( ( name ) => table === P + name )
		|| site.otherIds.some( ( other ) => table.startsWith( `${ P }${ other }_` ) )
		|| ( ! site.isMain && table.startsWith( P ) && ! table.startsWith( S ) && ! [ `${ P }users`, `${ P }usermeta` ].includes( table )
			&& has( S + table.slice( P.length ) ) ) );
	if ( drop.length ) {
		sql( `DROP TABLE ${ drop.map( ( table ) => `\`${ table }\`` ).join( ', ' ) }` );
	}

	// 4. The site's tables and prefixed option names → network prefix.
	if ( ! site.isMain ) {
		sql( `UPDATE IGNORE \`${ S }options\` SET option_name = CONCAT( ${ quote( P ) }, SUBSTRING( option_name, ${ S.length + 1 } ) ) WHERE ${ startsWith( 'option_name', S ) }` );
		const renames = [ ...tables ].filter( ( table ) => table.startsWith( S ) ).map( ( table ) => `\`${ table }\` TO \`${ P }${ table.slice( S.length ) }\`` );
		sql( `RENAME TABLE ${ renames.join( ', ' ) }` );
	}

	console.log( `Single site from site ${ site.id }: dropped ${ drop.length } tables of the network and its other sites, kept ${ after } of ${ before } users (a role on the site or posts)` );
	return { networkPlugins: network };
}
