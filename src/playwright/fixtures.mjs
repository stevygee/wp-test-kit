// Playwright `test` for all browser tests:
// - Requests to other hosts never leave the machine: the local copy has
//   production's analytics, ads, search and payment scripts, which would
//   otherwise send tracking and stats to the live accounts. The browser sends
//   everything except the site itself to a proxy that doesn't exist (also
//   covers IP addresses), which is cheaper than routing every request through
//   Node. Any request to another host that still gets an answer fails the test.
// - admin-ajax.php actions in config.blockAjaxActions (and those of known
//   plugins, see quirks.mjs) are dropped.
// - Configs with `metadata: { images: false }` load no images.
// - Elements matching config.hideSelectors (and known cookie dialogs) are hidden.
import { SITE_URL, config } from '../config.mjs';
import { activeQuirks } from '../quirks.mjs';
import { baseTest, expect } from './pw.mjs';

const SITE_HOST = new URL( SITE_URL ).hostname;
const quirks = activeQuirks();
const BLOCKED_ACTIONS = [ ...config.blockAjaxActions, ...quirks.flatMap( ( q ) => q.blockAjaxActions ?? [] ) ];
const HIDDEN = [ ...config.hideSelectors, ...quirks.flatMap( ( q ) => q.hideSelectors ?? [] ) ];

export const test = baseTest.extend( {
	launchOptions: [ async ( {}, use, workerInfo ) => {
		const args = [];
		if ( workerInfo.config.metadata?.images === false ) {
			args.push( '--blink-settings=imagesEnabled=false' );
		}
		await use( {
			args,
			proxy: { server: 'http://127.0.0.1:9', bypass: `${ SITE_HOST },localhost,127.0.0.1` },
		} );
	}, { scope: 'worker' } ],

	context: async ( { context, baseURL }, use ) => {
		const host = new URL( baseURL ).host;
		if ( BLOCKED_ACTIONS.length ) {
			const blocked = new RegExp( `(^|&)action=(${ BLOCKED_ACTIONS.map( ( a ) => a.replace( /\W/g, '\\$&' ) ).join( '|' ) })(&|$)` );
			await context.route( '**/wp-admin/admin-ajax.php', ( route ) => {
				if ( blocked.test( route.request().postData() ?? '' ) || blocked.test( new URL( route.request().url() ).search.slice( 1 ) ) ) {
					return route.abort( 'blockedbyclient' );
				}
				return route.fallback();
			} );
		}
		// Safety net: any request to another host that got an answer fails the test.
		const leaked = [];
		context.on( 'requestfinished', ( request ) => {
			const url = new URL( request.url() );
			if ( /^https?:$/.test( url.protocol ) && url.host !== host ) {
				leaked.push( request.url() );
			}
		} );
		if ( HIDDEN.length ) {
			await context.addInitScript( ( css ) => {
				// Add the style as early as possible and again once the page is parsed
				// (the parser can replace the early document element).
				const hide = () => {
					if ( document.getElementById( 'wp-test-kit-hide' ) ) {
						return;
					}
					const style = document.createElement( 'style' );
					style.id = 'wp-test-kit-hide';
					style.textContent = css;
					( document.head || document.documentElement ).appendChild( style );
				};
				if ( document.documentElement ) {
					hide();
				}
				document.addEventListener( 'DOMContentLoaded', hide );
			}, `${ HIDDEN.join( ', ' ) } { display: none !important; }` );
		}
		await use( context );
		expect( leaked, 'requests to other hosts must be blocked' ).toEqual( [] );
	},
} );

export { expect };
