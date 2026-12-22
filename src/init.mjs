// Set up a theme for wp-test-kit: copies the starter files (never overwrites
// one that exists), adds the afterStart hook to .wp-env.json, the env folder
// to .gitignore and the npm scripts to package.json.
//
//   npx wp-test-kit init
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATES = join( dirname( fileURLToPath( import.meta.url ) ), '../templates' );

const SCRIPTS = {
	'env:use': 'wp-test-kit env:use',
	'env:sync': 'wp-test-kit env:sync',
	'env:import-updraft': 'wp-test-kit env:import-updraft',
	'env:import-plugins': 'wp-test-kit env:import-plugins',
	'env:reset-db': 'wp-test-kit env:reset-db',
	'env:urls': 'wp-test-kit env:urls',
	'env:users': 'wp-test-kit env:users',
	'test:overrides': 'wp-test-kit test:overrides',
	'test:smoke': 'playwright test -c tests/playwright.config.mjs',
	'test:functional': 'wp-test-kit test:functional',
	'test:visual:baseline': 'playwright test -c tests/playwright.visual.config.mjs --update-snapshots=all',
	'test:visual': 'playwright test -c tests/playwright.visual.config.mjs',
	'test:visual:report': 'playwright show-report env/visual-report',
	'test:compare': 'wp-test-kit test:compare',
	'test:a11y': 'wp-test-kit test:a11y',
	'test:editor': 'playwright test -c tests/playwright.editor.config.mjs',
	check: 'wp-test-kit check',
};

const GITIGNORE = [ '/env/', '/.wp-env.override.json' ];

export default function init() {
	const root = process.cwd();
	if ( ! existsSync( join( root, 'style.css' ) ) ) {
		console.warn( 'Note: no style.css here; wp-test-kit expects to run in a theme folder.' );
	}

	const copy = ( from ) => {
		for ( const name of readdirSync( from ) ) {
			const source = join( from, name );
			const target = join( root, relative( TEMPLATES, source ) );
			if ( statSync( source ).isDirectory() ) {
				copy( source );
			} else if ( existsSync( target ) ) {
				console.log( `  = ${ relative( root, target ) } (exists, kept)` );
			} else {
				cpSync( source, target, { recursive: true } );
				console.log( `  + ${ relative( root, target ) }` );
			}
		}
	};
	copy( TEMPLATES );

	// .wp-env.json: the theme mounted from ".", the afterStart hook.
	const wpEnvFile = join( root, '.wp-env.json' );
	const wpEnv = existsSync( wpEnvFile ) ? JSON.parse( readFileSync( wpEnvFile, 'utf8' ) ) : { core: null, phpVersion: '8.3', themes: [ '.' ], plugins: [] };
	wpEnv.lifecycleScripts = { ...wpEnv.lifecycleScripts, afterStart: 'npx wp-test-kit env:after-start' };
	writeFileSync( wpEnvFile, JSON.stringify( wpEnv, null, '\t' ) + '\n' );
	console.log( '  ~ .wp-env.json (afterStart hook)' );

	const gitignoreFile = join( root, '.gitignore' );
	const gitignore = existsSync( gitignoreFile ) ? readFileSync( gitignoreFile, 'utf8' ) : '';
	const missing = GITIGNORE.filter( ( line ) => ! gitignore.split( '\n' ).includes( line ) );
	if ( missing.length ) {
		writeFileSync( gitignoreFile, `${ gitignore.replace( /\n*$/, gitignore ? '\n\n' : '' ) }# wp-test-kit: plugin set, database copy, logs, reports\n${ missing.join( '\n' ) }\n` );
		console.log( '  ~ .gitignore' );
	}

	const packageFile = join( root, 'package.json' );
	if ( existsSync( packageFile ) ) {
		const pkg = JSON.parse( readFileSync( packageFile, 'utf8' ) );
		pkg.scripts = { ...pkg.scripts };
		for ( const [ name, command ] of Object.entries( SCRIPTS ) ) {
			pkg.scripts[ name ] ??= command;
		}
		const indent = readFileSync( packageFile, 'utf8' ).match( /^\s+/m )?.[ 0 ] ?? '\t';
		writeFileSync( packageFile, JSON.stringify( pkg, null, indent ) + '\n' );
		console.log( '  ~ package.json (scripts)' );
	} else {
		console.warn( 'No package.json: run `npm init -y` and `npx wp-test-kit init` again for the npm scripts.' );
	}

	console.log( `
Next:
  npm install --save-dev @playwright/test @wordpress/env
  edit wp-test-kit.config.mjs (host, admin) and tests/hooks.mjs
  npm run env:import-updraft -- ~/Downloads     # UpdraftPlus backup → store, versions, uploads, database
  npm run env:use && npx wp-env start && npm run env:reset-db
  npx playwright install chromium
  npm run test:smoke` );
}
