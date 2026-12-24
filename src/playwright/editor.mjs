// Block-editor check: opens posts and templates in the block editor as the
// admin and fails on blocks the editor can't handle, which is the most likely
// thing a WordPress or plugin update breaks in a block theme:
// - invalid blocks ("This block contains unexpected or invalid content"):
//   the saved markup no longer matches what the block's save() produces
// - missing blocks (core/missing): the block type isn't registered any more
// - JavaScript errors in the editor (console errors and uncaught exceptions)
//
// In the project's tests/e2e/editor.spec.mjs:
//   import { defineEditorTests } from '@stevygee/wp-test-kit/playwright';
//   defineEditorTests( { templates: true } );
//
// Options:
//   pages          names of pages in env/urls.json to open (default: every page
//                  with an `id`: the post whose content the page shows)
//   posts          more post IDs to open
//   templates      also open the theme's block templates and template parts
//                  in the site editor (block themes)
//   ignoreConsole  RegExps of more console errors to ignore (requests to other
//                  hosts, which the kit blocks, and Chrome's unload warning are
//                  always ignored)
import { ADMIN, URLS_FILE } from '../config.mjs';
import { compareVersions, parseJsonOutput, readActiveVersions, readJson, wpEval } from '../lib.mjs';
import { existsSync } from 'node:fs';
import { authFile } from './auth.mjs';
import { expect, test } from './fixtures.mjs';

/** Block templates and template parts of the active theme: [{ type, id, title }]. */
function themeTemplates() {
	return parseJsonOutput( wpEval( `
		$found = array();
		foreach ( array( 'wp_template', 'wp_template_part' ) as $type ) {
			foreach ( get_block_templates( array(), $type ) as $template ) {
				$found[] = array( 'type' => $type, 'id' => $template->id, 'title' => $template->slug );
			}
		}
		echo wp_json_encode( $found );
	` ) );
}

/** The site editor's URL of a template (the routing changed in WordPress 6.8). */
function siteEditorUrl( type, id ) {
	const core = readActiveVersions().core;
	return core && compareVersions( core, '6.8' ) >= 0
		? `/wp-admin/site-editor.php?p=${ encodeURIComponent( `/${ type }/${ id }` ) }&canvas=edit`
		: `/wp-admin/site-editor.php?postType=${ type }&postId=${ encodeURIComponent( id ) }&canvas=edit`;
}

/**
 * The editor logs why a block is invalid as a printf-style message
 * ("Expected tag name `%s`, instead saw `%s`.") with the values as further
 * arguments: fill them in. The summary line ("Block validation failed for …")
 * adds nothing to the list of invalid blocks and is dropped.
 */
async function validationMessage( msg ) {
	const [ format, ...values ] = await Promise.all( msg.args().map( ( arg ) => arg.jsonValue().catch( () => null ) ) );
	if ( typeof format !== 'string' || /validation failed for/i.test( format ) ) {
		return null;
	}
	const show = ( value ) => ( value && typeof value === 'object' ? value.tagName ?? value.type ?? JSON.stringify( value ) : String( value ) );
	return format.replace( /^Block validation:\s*/, '' ).replace( /%[sodif]/g, () => show( values.shift() ) ).replace( /`/g, '' );
}

/** The page's requests that have no answer yet, kept up to date. */
function trackRequests( page ) {
	const unanswered = new Set();
	page.on( 'request', ( request ) => unanswered.add( request ) );
	page.on( 'response', ( response ) => unanswered.delete( response.request() ) );
	page.on( 'requestfinished', ( request ) => unanswered.delete( request ) );
	page.on( 'requestfailed', ( request ) => unanswered.delete( request ) );
	return unanswered;
}

/**
 * Wait until all requests are answered and the number of blocks stays the same,
 * both for a second (at most 15 s). Not `networkidle`: the editor never reads
 * some answers to the end, so with templates the network never counts as idle.
 */
async function untilSettled( page, unanswered ) {
	const countBlocks = () => page.evaluate( () => window.wp.data.select( 'core/block-editor' ).getGlobalBlockCount() );
	const end = Date.now() + 15_000;
	let count = await countBlocks();
	let since = Date.now();
	while ( Date.now() < end && Date.now() - since < 1000 ) {
		await page.waitForTimeout( 100 );
		const now = await countBlocks();
		if ( unanswered.size || now !== count ) {
			count = now;
			since = Date.now();
		}
	}
}

const IGNORED_CONSOLE = [
	// Requests to other hosts, blocked by the kit's proxy (fixtures.mjs).
	/net::ERR_PROXY_CONNECTION_FAILED/,
	// Chrome's warning about WordPress' unload handlers, on every admin page.
	/Permissions policy violation: unload/,
];

export function defineEditorTests( { pages = null, posts = [], templates = false, ignoreConsole = [] } = {} ) {
	const urls = existsSync( URLS_FILE ) ? readJson( URLS_FILE ) : [];
	const targets = [
		...urls.filter( ( p ) => p.id && ( ! pages || pages.includes( p.name ) ) )
			.map( ( p ) => ( { name: `post ${ p.name } (#${ p.id })`, url: `/wp-admin/post.php?post=${ p.id }&action=edit` } ) ),
		...posts.map( ( id ) => ( { name: `post #${ id }`, url: `/wp-admin/post.php?post=${ id }&action=edit` } ) ),
		...( templates ? themeTemplates().map( ( t ) => ( { name: `${ t.type === 'wp_template' ? 'template' : 'template part' } ${ t.title }`, url: siteEditorUrl( t.type, t.id ) } ) ) : [] ),
	];

	test.describe( 'block editor', () => {
		test.use( { storageState: authFile( ADMIN.login ) } );

		if ( ! targets.length ) {
			test( 'nothing to open', () => {
				test.skip( true, 'No pages with an `id` in env/urls.json, no `posts` and no `templates`.' );
			} );
		}
		for ( const target of targets ) {
			test( target.name, async ( { page } ) => {
				const errors = [];
				const validation = [];
				page.on( 'console', ( msg ) => {
					if ( /Block validation/i.test( msg.text() ) ) {
						validation.push( validationMessage( msg ) );
					} else if ( msg.type() === 'error' && ! [ ...IGNORED_CONSOLE, ...ignoreConsole ].some( ( re ) => re.test( msg.text() ) ) ) {
						errors.push( msg.text() );
					}
				} );
				page.on( 'pageerror', ( error ) => errors.push( `pageerror: ${ error.message }` ) );

				const unanswered = trackRequests( page );

				await page.goto( target.url );
				if ( await page.locator( 'a[href*="upgrade.php?step=1"]' ).count() ) {
					throw new Error( 'WordPress asks for a database upgrade: run `wp core update-db` (npx wp-test-kit env:reset-db does it).' );
				}
				await page.waitForFunction( () => {
					const data = window.wp?.data;
					const editor = data?.select( 'core/editor' );
					return Boolean( editor && data.select( 'core/block-editor' ) && ( ! editor.__unstableIsEditorReady || editor.__unstableIsEditorReady() ) );
				}, null, { timeout: 60_000 } ).catch( () => {
					throw new Error( `The block editor didn't load for ${ target.url } (Classic Editor, or a JavaScript error?)` );
				} );
				// Template parts, patterns and previews load after the editor.
				await untilSettled( page, unanswered );

				const result = await page.evaluate( () => {
					const { select } = window.wp.data;
					const invalid = [];
					const missing = [];
					let count = 0;
					const walk = ( blocks ) => {
						for ( const block of blocks ) {
							count++;
							if ( block.name === 'core/missing' ) {
								missing.push( block.attributes?.originalName ?? 'unknown' );
							} else if ( block.isValid === false ) {
								invalid.push( block.name );
							}
							walk( block.innerBlocks ?? [] );
						}
					};
					walk( select( 'core/block-editor' ).getBlocks() );
					return { count, invalid, missing };
				} );

				expect.soft( result.count, 'blocks in the editor' ).toBeGreaterThan( 0 );
				const reasons = ( await Promise.all( validation ) ).filter( Boolean );
				expect.soft( result.invalid, `invalid blocks${ reasons.length ? `: ${ reasons.join( '; ' ) }` : '' }` ).toEqual( [] );
				expect.soft( result.missing, 'unregistered block types' ).toEqual( [] );
				expect.soft( errors, 'JavaScript errors in the editor' ).toEqual( [] );
			} );
		}
	} );
}
