// Compare the @version headers of the theme's template overrides with the
// templates of the plugin versions that are currently selected (env/active-versions.json).
// Exit code 1 when an override is older than the plugin's template.
//
//   test:overrides
//
// The folders come from the config's `overrides`:
//   { '<folder in the theme>': [ '<plugin slug>', '<template folder in the plugin>' ] }
// Default: woocommerce/ → WooCommerce's templates/.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PLUGIN_STORE, ROOT, config } from '../config.mjs';
import { compareVersions, readActiveVersions } from '../lib.mjs';

export default function checkOverrides() {
	const OVERRIDES = Object.keys( config.overrides ).length ? config.overrides : { woocommerce: [ 'woocommerce', 'templates' ] };
	const versions = readActiveVersions();
	const rows = [];
	let outdated = 0;

	for ( const [ themeDir, [ slug, templateDir ] ] of Object.entries( OVERRIDES ) ) {
		const overrideRoot = join( ROOT, themeDir );
		if ( ! existsSync( overrideRoot ) ) {
			continue;
		}
		const pluginVersion = versions.plugins[ slug ];
		const pluginTemplates = join( PLUGIN_STORE, slug, pluginVersion ?? '-', templateDir );
		if ( ! existsSync( pluginTemplates ) ) {
			const files = phpFiles( overrideRoot );
			if ( files.length ) {
				console.warn( `⚠ ${ slug } ${ pluginVersion ?? '' } is not in the plugin store: can't check ${ files.length } override(s) in ${ themeDir }/` );
			}
			continue;
		}
		for ( const file of phpFiles( overrideRoot ) ) {
			const rel = relative( overrideRoot, file );
			const ours = headerVersion( file );
			const upstreamFile = join( pluginTemplates, rel );
			if ( ! existsSync( upstreamFile ) ) {
				rows.push( [ 'custom', `${ themeDir }/${ rel }`, ours ?? '-', '(no upstream template)' ] );
				continue;
			}
			const theirs = headerVersion( upstreamFile );
			const isOld = ours && theirs && compareVersions( ours, theirs ) < 0;
			if ( isOld ) {
				outdated++;
			}
			rows.push( [ isOld ? 'OUTDATED' : 'ok', `${ themeDir }/${ rel }`, ours ?? '-', `${ theirs ?? '-' } (${ slug } ${ pluginVersion })` ] );
		}
}

const widths = [ 0, 1, 2 ].map( ( i ) => Math.max( ...rows.map( ( r ) => r[ i ].length ), 0 ) );
rows.sort( ( a, b ) => ( a[ 0 ] === 'OUTDATED' ? -1 : 0 ) - ( b[ 0 ] === 'OUTDATED' ? -1 : 0 ) || a[ 1 ].localeCompare( b[ 1 ] ) );
for ( const row of rows ) {
	console.log( row.map( ( cell, i ) => ( i < 3 ? cell.padEnd( widths[ i ] ) : cell ) ).join( '  ' ) );
}
console.log( outdated ? `\n${ outdated } override(s) older than the plugin template.` : '\nAll checked overrides are current.' );
process.exit( outdated ? 1 : 0 );
}

function phpFiles( dir ) {
	return readdirSync( dir ).flatMap( ( name ) => {
		const path = join( dir, name );
		if ( statSync( path ).isDirectory() ) {
			return phpFiles( path );
		}
		return name.endsWith( '.php' ) ? [ path ] : [];
	} );
}

function headerVersion( file ) {
	return readFileSync( file, 'utf8' ).match( /@version\s+([0-9][0-9.]*)/ )?.[ 1 ] ?? null;
}
