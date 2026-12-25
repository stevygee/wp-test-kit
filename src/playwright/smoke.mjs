// Smoke test: visit each page from env/urls.json, record PHP log lines,
// browser console errors, failed requests and a screenshot into
// env/reports/<label>/. Compare two runs with `npm run test:compare`.
//
// In the project's smoke spec:
//   import { defineSmokeTests } from '@stevygee/wp-test-kit/playwright';
//   defineSmokeTests();
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_DIR, REPORT_DIR, URLS_FILE, config } from '../config.mjs';
import { readJson, writeJson } from '../lib.mjs';
import { authFile } from './auth.mjs';
import { expect, test } from './fixtures.mjs';

/** Set once per run by the smoke global setup. */
function reportDir() {
	if ( ! process.env.TK_REPORT_LABEL ) {
		throw new Error( 'Smoke tests need a config named playwright.config.mjs or playwright.smoke.config.mjs.' );
	}
	const dir = join( REPORT_DIR, process.env.TK_REPORT_LABEL );
	mkdirSync( dir, { recursive: true } );
	return dir;
}

/** PHP messages of the requests that carried this test's X-Test-Id header. */
function phpLogOf( id ) {
	const file = join( LOG_DIR, 'requests', `${ id }.log` );
	return existsSync( file ) ? readFileSync( file, 'utf8' ).split( '\n' ).filter( Boolean ) : [];
}

export function defineSmokeTests() {
	const pages = existsSync( URLS_FILE ) ? readJson( URLS_FILE ) : [];
	for ( const { name, path, user } of pages ) {
		// Pages with a `user` are opened logged in as that test user.
		test.describe( () => {
			if ( user ) {
				test.use( { storageState: authFile( user ) } );
			}
			smokeTest( name, path );
		} );
	}
}

function smokeTest( name, path ) {
	test( name, async ( { page }, testInfo ) => {
		const consoleErrors = [];
		const failedRequests = [];
		const origin = new URL( testInfo.project.use.baseURL ).host;

		page.on( 'console', ( msg ) => {
			if ( msg.type() === 'error' || msg.type() === 'warning' ) {
				consoleErrors.push( `${ msg.type() }: ${ msg.text() }` );
			}
		} );
		page.on( 'pageerror', ( error ) => consoleErrors.push( `pageerror: ${ error.message }` ) );
		page.on( 'response', ( response ) => {
			if ( response.status() >= 400 && new URL( response.url() ).host === origin ) {
				failedRequests.push( `${ response.status() } ${ response.url() }` );
			}
		} );

		const testId = `${ testInfo.project.name }-${ name }`;
		await page.setExtraHTTPHeaders( { 'X-Test-Id': testId } );
		const response = await page.goto( path, { waitUntil: 'load' } );
		await page.waitForLoadState( 'networkidle', { timeout: 10_000 } ).catch( () => {} );
		const bodyText = await page.locator( 'body' ).innerText().catch( () => '' );
		const screenshot = `${ testInfo.project.name }-${ name }.png`;
		await page.screenshot( { path: join( reportDir(), screenshot ), fullPage: true, animations: 'disabled' } ).catch( () => {} );
		// Give PHP a moment to flush shutdown-time log lines.
		await page.waitForTimeout( 300 );
		const phpLog = phpLogOf( testId );

		const result = {
			name,
			project: testInfo.project.name,
			path,
			finalUrl: page.url().replace( testInfo.project.use.baseURL, '' ),
			status: response?.status() ?? null,
			title: await page.title(),
			phpLog,
			consoleErrors,
			failedRequests,
			screenshot,
		};
		writeJson( join( reportDir(), `${ testInfo.project.name }-${ name }.json` ), result );

		// Hard failures only. Everything else is compared against a baseline.
		expect( result.status, 'HTTP status' ).toBeLessThan( 500 );
		for ( const text of config.criticalErrorTexts ) {
			expect( bodyText, 'WordPress critical error screen' ).not.toContain( text );
		}
		expect( phpLog.filter( ( l ) => /PHP (Fatal|Parse) error/.test( l ) ), 'PHP fatal errors' ).toEqual( [] );
	} );
}
