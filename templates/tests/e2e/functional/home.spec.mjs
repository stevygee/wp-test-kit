import { expect, sitePage, test } from '@stevygee/wp-test-kit/playwright';

test( 'home page shows the site title', async ( { page } ) => {
	await page.goto( sitePage( 'home' ).path );
	await expect( page ).toHaveTitle( /\S/ );
} );
