#!/usr/bin/env node
// wp-test-kit <command> [arguments]: see `wp-test-kit help`.
const COMMANDS = {
	init: [ '../src/init.mjs', 'set up a theme for wp-test-kit (config, wp-env files, test configs, npm scripts)' ],
	'init:lint': [ '../src/init-lint.mjs', 'set up PHP linting (PHPCS + WordPress Coding Standards, PHPStan, baselines)' ],
	'env:use': [ '../src/env/use.mjs', 'select core/theme/plugin versions: [slug=version|slug=latest …] [--latest] [--allow-missing]' ],
	'env:sync': [ '../src/env/sync.mjs', 'copy the selected versions into wp-env\'s WordPress installs [--force]' ],
	'env:after-start': [ '../src/env/after-start.mjs', 'wp-env afterStart hook' ],
	'env:import-updraft': [ '../src/env/import-updraft.mjs', 'import an UpdraftPlus backup: [folder | file of a set]' ],
	'env:import-plugins': [ '../src/env/import-plugins.mjs', 'put plugin zips into the store: [folder | zip]' ],
	'env:reset-db': [ '../src/env/reset-db.mjs', 'import and anonymize a production database: [dump]' ],
	'env:users': [ '../src/env/users.mjs', 'recreate the test users' ],
	'env:urls': [ '../src/env/urls.mjs', 'pick the pages for the tests (env/urls.json)' ],
	'test:functional': [ '../src/test/functional.mjs', 'run functional suites: [suite …|changed[:base]|list] [playwright args]' ],
	'test:overrides': [ '../src/test/overrides.mjs', 'compare template overrides with the plugins\' templates' ],
	'test:compare': [ '../src/test/compare.mjs', 'compare two smoke-test reports: [before after]' ],
	'test:a11y': [ '../src/test/a11y.mjs', 'Lighthouse accessibility audits of all pages: [--site name] [--baseline] [--help]' ],
	check: [ '../src/test/check.mjs', 'after a code change: composer lint, PHP tests, then the functional suites for the changes: [base branch]' ],
};

// They change the database or files the tests use, so no test may run next to them.
const ALONE = [ 'env:use', 'env:sync', 'env:after-start', 'env:import-updraft', 'env:reset-db', 'env:users', 'env:urls' ];

const [ name, ...args ] = process.argv.slice( 2 );
if ( ! COMMANDS[ name ] ) {
	console.log( 'Usage: wp-test-kit <command> [arguments]\n' );
	for ( const [ command, [ , help ] ] of Object.entries( COMMANDS ) ) {
		console.log( `  ${ command.padEnd( 20 ) } ${ help }` );
	}
	process.exit( name && ! [ 'help', '--help', '-h' ].includes( name ) ? 1 : 0 );
}
const module = await import( new URL( COMMANDS[ name ][ 0 ], import.meta.url ) );
if ( ALONE.includes( name ) ) {
	const { waitForTurn } = await import( '../src/queue.mjs' );
	waitForTurn( name, { alone: true } );
}
await module.default( args );
