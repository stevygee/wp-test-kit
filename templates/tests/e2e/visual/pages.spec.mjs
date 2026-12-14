import { expect, sitePage, test } from '@stevygee/wp-test-kit/playwright';

test( 'header', async ( { page } ) => {
	await page.goto( sitePage( 'home' ).path );
	await page.waitForLoadState( 'networkidle' );
	await expect( page.locator( 'header' ).first() ).toHaveScreenshot( 'header.png' );
} );
