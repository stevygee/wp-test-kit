// E-mails the test site "sent". The kit's mu-plugin writes every wp_mail() call
// to env/logs/mail/<time>-<random>.json instead of sending it (when the folder
// exists; the functional global setup creates and empties it).
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { MAIL_DIR } from '../config.mjs';
import { readJson } from '../lib.mjs';

export { MAIL_DIR };

/** Create the folder and drop mails of earlier runs. */
export function resetMailDir() {
	rmSync( MAIL_DIR, { recursive: true, force: true } );
	mkdirSync( MAIL_DIR, { recursive: true } );
}

/** Mails as { to: [], subject, message, headers, attachments: [ { name, size, type } ], time } (time in seconds), oldest first. */
export function mails( { to, since = 0 } = {} ) {
	if ( ! existsSync( MAIL_DIR ) ) {
		return [];
	}
	return readdirSync( MAIL_DIR )
		.filter( ( f ) => f.endsWith( '.json' ) )
		.map( ( f ) => readJson( join( MAIL_DIR, f ) ) )
		.filter( ( m ) => m.time >= since && ( ! to || m.to.some( ( r ) => r.toLowerCase() === to.toLowerCase() ) ) )
		.sort( ( a, b ) => a.time - b.time );
}

/** Wait for a mail to `to` (sent after `since`, seconds) whose subject matches. */
export async function waitForMail( { to, since = 0, subject = /./, timeout = 15_000 } ) {
	const end = Date.now() + timeout;
	for ( ;; ) {
		const found = mails( { to, since } ).find( ( m ) => subject.test( m.subject ) );
		if ( found ) {
			return found;
		}
		if ( Date.now() > end ) {
			const seen = mails( { since } ).map( ( m ) => `${ m.to.join( ',' ) }: ${ m.subject }` );
			throw new Error( `No mail to ${ to } matching ${ subject } (mails since then: ${ seen.join( ' | ' ) || 'none' })` );
		}
		await new Promise( ( r ) => setTimeout( r, 250 ) );
	}
}

/** Seconds for `since`, a little early: the containers' clock can lag the host's. */
export const now = () => Date.now() / 1000 - 2;

/** The visible text of an HTML mail, whitespace collapsed. */
export function mailText( html ) {
	return html
		.replace( /<(style|head)[\s\S]*?<\/\1>/gi, ' ' )
		.replace( /<[^>]+>/g, ' ' )
		.replace( /&nbsp;|&#160;/g, ' ' )
		.replace( /&amp;|&#038;/g, '&' )
		.replace( /&#8211;/g, '–' )
		.replace( /&#8364;|&euro;/g, '€' )
		.replace( /\s+/g, ' ' )
		.trim();
}
