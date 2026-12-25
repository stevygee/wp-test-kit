// Logged-in sessions: the local admin and the test users (created by the
// project's `users` hook in env:reset-db / env:users).
//
// A test uses one with `test.use( { storageState: authFile( ADMIN.login ) } )`.
// The files are written by the global setups (ensureSessions) and reused for
// 12 hours, as long as they still log in (not after a wp-env restart).
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ADMIN, AUTH_DIR, SITE_URL, TEST_USERS_FILE, TEST_USER_PASSWORD } from '../config.mjs';
import { hasPlugin, readJson, rel, sql } from '../lib.mjs';
import { request } from './pw.mjs';

const MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** The test users: [{ login, …whatever the users hook returned }]. */
export function testUsers() {
	if ( ! existsSync( TEST_USERS_FILE ) ) {
		throw new Error( `${ rel( TEST_USERS_FILE ) } is missing: run \`npm run env:users\` (or env:reset-db).` );
	}
	return readJson( TEST_USERS_FILE );
}

/** The first test user whose fields match, e.g. testUser( { group: 'customer' } ); null if none. */
export function testUser( match ) {
	return testUsers().find( ( u ) => Object.entries( match ).every( ( [ key, value ] ) => u[ key ] === value ) ) ?? null;
}

/** Storage state file of a login (written by ensureSessions). */
export const authFile = ( login ) => join( AUTH_DIR, `${ login }.json` );

/** Log in over HTTP (wp-login.php) and save the session cookies. */
async function logIn( login, password ) {
	const context = await request.newContext( { baseURL: SITE_URL } );
	try {
		await context.get( '/wp-login.php' ); // sets wordpress_test_cookie
		const response = await context.post( '/wp-login.php', {
			form: { log: login, pwd: password, rememberme: 'forever', testcookie: '1', 'wp-submit': 'Log In', redirect_to: `${ SITE_URL }/wp-admin/profile.php` },
			maxRedirects: 0,
		} );
		const state = await context.storageState();
		if ( ! state.cookies.some( ( c ) => c.name.startsWith( 'wordpress_logged_in_' ) ) ) {
			throw new Error( `Login as ${ login } failed (HTTP ${ response.status() }). Run \`npm run env:users\`?` );
		}
		// Renamed into place, because another suite may be reading the file.
		const draft = `${ authFile( login ) }.${ process.pid }.tmp`;
		await context.storageState( { path: draft } );
		renameSync( draft, authFile( login ) );
	} finally {
		await context.dispose();
	}
}

/**
 * Empty the saved carts of the test users: WooCommerce keeps a logged-in
 * user's cart on the server, so it would grow from run to run.
 */
export function emptyCarts() {
	if ( ! hasPlugin( 'woocommerce' ) || ! existsSync( TEST_USERS_FILE ) ) {
		return;
	}
	const ids = testUsers().map( ( u ) => Number( u.id ) ).filter( Boolean ).join( ',' );
	if ( ids ) {
		sql( `DELETE FROM wp_usermeta WHERE user_id IN (${ ids }) AND meta_key LIKE '\\_woocommerce\\_persistent\\_cart%'; DELETE FROM wp_woocommerce_sessions WHERE session_key IN ('${ ids.split( ',' ).join( "','" ) }');` );
	}
}

/**
 * Whether a saved session still logs in. wp-env gives WordPress new auth salts
 * on every start, which makes all saved cookies invalid (WordPress then
 * treats the tests as guests).
 */
async function sessionWorks( login ) {
	const context = await request.newContext( { baseURL: SITE_URL, storageState: authFile( login ) } );
	try {
		// The front end marks logged-in visitors (wp-admin would send customers away).
		const html = await ( await context.get( '/', { maxRedirects: 0 } ) ).text();
		return /<body[^>]*class="[^"]*\blogged-in\b/.test( html );
	} catch {
		return false;
	} finally {
		await context.dispose();
	}
}

/**
 * Make sure every session file exists, is recent and still works: the admin
 * and the test users, or only the logins in `only`.
 */
export async function ensureSessions( { only = null } = {} ) {
	mkdirSync( AUTH_DIR, { recursive: true } );
	const users = existsSync( TEST_USERS_FILE ) ? testUsers() : [];
	const logins = [ [ ADMIN.login, ADMIN.password ], ...users.map( ( u ) => [ u.login, u.password ?? TEST_USER_PASSWORD ] ) ]
		.filter( ( [ login ] ) => ! only || only.includes( login ) );
	const usersWritten = existsSync( TEST_USERS_FILE ) ? statSync( TEST_USERS_FILE ).mtimeMs : 0;
	const checks = await Promise.all( logins.map( async ( [ login ] ) => {
		const file = authFile( login );
		const old = process.env.TK_FRESH || ! existsSync( file ) || Date.now() - statSync( file ).mtimeMs > MAX_AGE_MS
			|| statSync( file ).mtimeMs < usersWritten;
		return old || ! await sessionWorks( login );
	} ) );
	const stale = logins.filter( ( login, i ) => checks[ i ] );
	await Promise.all( stale.map( ( [ login, password ] ) => logIn( login, password ) ) );
	if ( stale.length ) {
		console.log( `Logged in: ${ stale.map( ( [ login ] ) => login ).join( ', ' ) }` );
	}
}
