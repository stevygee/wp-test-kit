// Playwright reporter that writes how far a run is to env/progress/<process id>.json,
// once a second, for tools that show it (e.g. a progress bar in the editor or terminal):
//   { label, done, total, failed, secondsLeft, updatedAt, isFinished }
// It prints nothing. The define…Config() functions run it next to the normal reporters.
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PROGRESS_DIR } from '../config.mjs';

export default class ProgressReporter {
	done = 0;
	failed = 0;
	start = Date.now();
	file = join( PROGRESS_DIR, `${ process.pid }.json` );

	onBegin( config, suite ) {
		this.total = suite.allTests().length;
		// playwright.visual.config.mjs → visual, playwright.config.mjs → smoke
		this.label = basename( config.configFile ?? '' ).match( /^playwright\.(\w+)\.config/ )?.[ 1 ] ?? 'smoke';
		mkdirSync( PROGRESS_DIR, { recursive: true } );
		this.removeOld();
		this.write();
		this.timer = setInterval( () => this.write(), 1000 );
		this.timer.unref();
	}

	onTestEnd( test, result ) {
		const isOk = result.status === 'skipped' || result.status === test.expectedStatus;
		if ( ! isOk && result.retry < test.retries ) return; // runs again
		this.done++;
		if ( ! isOk ) this.failed++;
	}

	onEnd() {
		clearInterval( this.timer );
		if ( this.label ) this.write( true ); // no label: stopped before onBegin
	}

	printsToStdio() {
		return false;
	}

	/** Files of earlier runs. */
	removeOld() {
		for ( const name of readdirSync( PROGRESS_DIR ).filter( ( n ) => /^\d+\.json(\.tmp)?$/.test( n ) ) ) {
			const age = Date.now() - ( statSync( join( PROGRESS_DIR, name ), { throwIfNoEntry: false } )?.mtimeMs ?? 0 );
			if ( age > 60_000 ) rmSync( join( PROGRESS_DIR, name ), { force: true } );
		}
	}

	write( isFinished = false ) {
		const { label, done, total, failed } = this;
		const secondsLeft = done > 5 && done < total ? Math.ceil( ( Date.now() - this.start ) / 1000 / done * ( total - done ) ) : null;
		// Renamed into place, so nobody reads half a file.
		writeFileSync( `${ this.file }.tmp`, JSON.stringify( { label, done, total, failed, secondsLeft, updatedAt: Date.now(), isFinished } ) );
		renameSync( `${ this.file }.tmp`, this.file );
	}
}
