// Playwright reporter that adds up where the test time goes: page loads,
// clicks, expects, waits, hooks (top-level steps of every test that ran).
// Use it next to the normal reporter to measure the suite, e.g.
//   npx playwright test -c tests/playwright.functional.config.mjs --project desktop --project mobile --no-deps --reporter=list,./node_modules/@stevygee/wp-test-kit/src/playwright/step-reporter.mjs
// (see "Speed" in the README).
export default class StepReporter {
	constructor() { this.sum = {}; this.n = {}; this.tests = 0; this.total = 0; }
	add( key, ms ) { this.sum[ key ] = ( this.sum[ key ] ?? 0 ) + ms; this.n[ key ] = ( this.n[ key ] ?? 0 ) + 1; }
	onStepEnd( test, result, step ) {
		if ( step.parent && step.parent.category !== 'test.step' ) return; // top-level steps only
		let key = step.category;
		const t = step.title;
		if ( step.category === 'pw:api' ) {
			key = /goto|reload/.test( t ) ? 'navigate' : /timeout/i.test( t ) ? 'waitForTimeout' : /load state/i.test( t ) ? 'waitForLoadState' : /function/i.test( t ) ? 'waitForFunction' : /click|select|fill|check/i.test( t ) ? 'interact' : /evaluate/i.test( t ) ? 'evaluate' : 'other api: ' + t.replace( /"[^"]*"|'[^']*'|\d+/g, '…' ).slice( 0, 40 );
		} else if ( step.category === 'hook' || step.category === 'fixture' ) {
			key = `${ step.category }: ${ t.slice( 0, 30 ) }`;
		}
		this.add( key, step.duration );
	}
	onTestEnd( test, result ) { if ( result.status !== 'skipped' ) { this.tests++; this.total += result.duration; } }
	onEnd() {
		const lines = [ `tests ${ this.tests }, total ${ Math.round( this.total / 1000 ) } s` ];
		for ( const [ k, v ] of Object.entries( this.sum ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 16 ) ) lines.push( `${ ( v / 1000 ).toFixed( 1 ).padStart( 7 ) }s ${ String( this.n[ k ] ).padStart( 4 ) }x ${ k }` );
		console.log( lines.join( '\n' ) );
	}
}
