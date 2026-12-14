// One check after a code change: the PHP linters (`composer lint`, when the
// project's composer.json has that script), then the functional suites that
// cover the changes (`test:functional changed`, when the project has suites).
//
//   check                 uncommitted changes
//   check main            … plus everything committed since branching off main
//
// Composer runs on the host when it's installed, otherwise in the wp-env cli
// container (which has PHP and Composer).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CLI_CONTAINER, CONTAINER_PROJECT_DIR, ROOT, config } from '../config.mjs';
import { container, readJson } from '../lib.mjs';
import functional from './functional.mjs';

const hasCommand = ( command ) => spawnSync( 'sh', [ '-c', `command -v ${ command }` ], { stdio: 'ignore' } ).status === 0;

function composer( args ) {
	if ( hasCommand( 'composer' ) ) {
		return spawnSync( 'composer', args, { cwd: ROOT, stdio: 'inherit' } ).status ?? 1;
	}
	const name = container( CLI_CONTAINER );
	if ( ! name ) {
		console.error( 'Composer is not installed and wp-env is not running: run `npx wp-env start` or install Composer.' );
		return 1;
	}
	return spawnSync( 'docker', [ 'exec', '-w', CONTAINER_PROJECT_DIR, name, 'composer', ...args ], { stdio: 'inherit' } ).status ?? 1;
}

export default function check( args ) {
	let status = 0;
	const composerFile = join( ROOT, 'composer.json' );
	if ( existsSync( composerFile ) && readJson( composerFile ).scripts?.lint ) {
		if ( ! existsSync( join( ROOT, 'vendor' ) ) ) {
			status ||= composer( [ 'install', '--no-interaction', '--no-progress' ] );
		}
		console.log( '\n▶ composer lint' );
		status ||= composer( [ 'lint' ] );
	} else {
		console.log( 'No `lint` script in composer.json: skipping the linters (`npx wp-test-kit init:lint` sets them up).' );
	}
	if ( Object.keys( config.functional.suites ).length ) {
		console.log( `\n▶ test:functional changed${ args[ 0 ] ? `:${ args[ 0 ] }` : '' }` );
		// The functional runner exits the process itself; pass the lint result on.
		process.on( 'exit', ( code ) => {
			process.exitCode = status || code;
		} );
		functional( [ args[ 0 ] ? `changed:${ args[ 0 ] }` : 'changed', ...args.slice( 1 ) ] );
	}
	process.exit( status );
}
