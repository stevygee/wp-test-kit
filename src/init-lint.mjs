// Set up PHP linting for a theme: PHPCS with the WordPress Coding Standards
// and PHPStan with WordPress types, both as Composer dev dependencies, with
// baselines for findings that predate them. Copies the starter files (never
// overwrites one that exists), fills in name, prefix, text domain and PHP
// version, and adds the caches to .gitignore and `lint` / `check` npm scripts.
//
//   npx wp-test-kit init:lint
//   composer install && composer lint:baseline    # record what's there now
//   composer lint                                  # from now on: new code in full
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATES = join( dirname( fileURLToPath( import.meta.url ) ), '../lint-templates' );
const GITIGNORE = [ '/vendor/', '/.phpcs-cache', '/.phpstan-cache' ];

export default function initLint() {
	const root = process.cwd();
	const slug = basename( root );
	const style = existsSync( join( root, 'style.css' ) ) ? readFileSync( join( root, 'style.css' ), 'utf8' ) : '';
	const textDomain = style.match( /^[\s*]*Text Domain:\s*(\S+)/im )?.[ 1 ] ?? slug;
	const wpEnvFile = join( root, '.wp-env.json' );
	const php = ( existsSync( wpEnvFile ) && JSON.parse( readFileSync( wpEnvFile, 'utf8' ) ).phpVersion ) || '8.3';
	const [ major, minor ] = php.split( '.' ).map( Number );
	const versionsFile = join( root, 'tests/versions.json' );
	const woocommerce = existsSync( versionsFile ) && 'woocommerce' in ( JSON.parse( readFileSync( versionsFile, 'utf8' ) ).plugins ?? {} );

	const values = {
		__PACKAGE__: `local/${ slug.toLowerCase().replace( /[^a-z0-9-]/g, '-' ) }`,
		__NAME__: slug,
		__TEXT_DOMAIN__: textDomain,
		__PREFIX__: slug.toLowerCase().replace( /[^a-z0-9]+/g, '_' ),
		__PHP_ID__: String( major * 10000 + minor * 100 ),
		__PHP__: php,
	};
	for ( const name of readdirSync( TEMPLATES ) ) {
		const target = join( root, name );
		if ( existsSync( target ) ) {
			console.log( `  = ${ name } (exists, kept)` );
			continue;
		}
		let text = readFileSync( join( TEMPLATES, name ), 'utf8' );
		for ( const [ key, value ] of Object.entries( values ) ) {
			text = text.replaceAll( key, value );
		}
		if ( woocommerce && name === 'composer.json' ) {
			const composer = JSON.parse( text );
			composer[ 'require-dev' ][ 'php-stubs/woocommerce-stubs' ] = '*';
			text = JSON.stringify( composer, null, '\t' ) + '\n';
		}
		if ( woocommerce && name === 'phpstan.neon.dist' ) {
			text = text.replace( '\ttmpDir: .phpstan-cache\n', '\ttmpDir: .phpstan-cache\n\tscanFiles:\n\t\t- vendor/php-stubs/woocommerce-stubs/woocommerce-stubs.php\n' );
		}
		writeFileSync( target, text );
		console.log( `  + ${ name }` );
	}

	const gitignoreFile = join( root, '.gitignore' );
	const gitignore = existsSync( gitignoreFile ) ? readFileSync( gitignoreFile, 'utf8' ) : '';
	const missing = GITIGNORE.filter( ( line ) => ! gitignore.split( '\n' ).includes( line ) );
	if ( missing.length ) {
		writeFileSync( gitignoreFile, `${ gitignore.replace( /\n*$/, gitignore ? '\n\n' : '' ) }# PHP linting (composer lint)\n${ missing.join( '\n' ) }\n` );
		console.log( '  ~ .gitignore' );
	}

	const packageFile = join( root, 'package.json' );
	if ( existsSync( packageFile ) ) {
		const raw = readFileSync( packageFile, 'utf8' );
		const pkg = JSON.parse( raw );
		pkg.scripts = { ...pkg.scripts };
		pkg.scripts.lint ??= 'composer lint';
		pkg.scripts.check ??= 'wp-test-kit check';
		writeFileSync( packageFile, JSON.stringify( pkg, null, raw.match( /^\s+/m )?.[ 0 ] ?? '\t' ) + '\n' );
		console.log( '  ~ package.json (lint, check)' );
	}

	console.log( `
Prefix "${ values.__PREFIX__ }", text domain "${ textDomain }", PHP ${ php }: check phpcs.xml.dist and phpstan.neon.dist.
Next:
  composer install
  composer lint:baseline      # record the findings that are there now
  composer lint               # passes; from now on new code is checked in full` );
}
