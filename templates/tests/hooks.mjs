// Project hooks for wp-test-kit. All are optional.
import { parseJsonOutput, wpEval } from '@stevygee/wp-test-kit';

/**
 * Pages the tests visit (env/urls.json), picked from the database after
 * env:reset-db: [{ name, path, id?, user? }]. `id` is the post whose content
 * the page shows (the block-editor check opens it). Pick by rule, not by ID, so
 * the same pages come up with a newer database copy.
 */
export function urls() {
	const found = parseJsonOutput( wpEval( `echo wp_json_encode( array(
		'home' => home_url( '/' ),
		'post' => ( $p = get_posts( array( 'numberposts' => 1, 'orderby' => 'ID', 'order' => 'ASC' ) ) ) ? get_permalink( $p[0] ) : null,
	) );` ) );
	const path = ( url ) => new URL( url ).pathname + new URL( url ).search;
	return Object.entries( found ).filter( ( [ , url ] ) => url ).map( ( [ name, url ] ) => ( { name, path: path( url ) } ) );
}

/**
 * Test users, created after env:reset-db (and with `npm run env:users`):
 * return [{ login, … }]; the password is `password`.
 */
// export function users( { password } ) {
// 	return [];
// }

/** After env:reset-db, e.g. settings a local copy needs. */
// export function afterReset( { productionUrl, localUrl } ) {}

/** After the database updates (on every wp-env start and env:reset-db). */
// export function afterUpdates() {}
