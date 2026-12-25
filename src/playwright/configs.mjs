// Playwright configs for the three kinds of browser tests. The project's
// config files call these, optionally with overrides:
//
//   // tests/playwright.config.mjs
//   import { defineSmokeConfig } from '@stevygee/wp-test-kit/playwright';
//   export default defineSmokeConfig();
//
// Overrides are merged into the defaults (`use` and `expect` one level deep);
// a `globalSetup` runs after the kit's own. Relative paths in overrides are
// relative to the config file, as usual in Playwright.
//
// The name of the config file is the name of the suite (playwright.sweep.config.mjs
// → sweep). Each suite has its own results folder and waits for its turn
// (queue.mjs) here, because Playwright empties that folder before any setup runs.
import { join } from 'node:path';
import { ENV_DIR, ROOT, SITE_URL, config } from '../config.mjs';
import { isInteractive, suiteOf, waitForTurn } from '../queue.mjs';
import { defineConfig, devices } from './pw.mjs';

const here = import.meta.dirname;
const testsDir = join( ROOT, config.testsDir );

/** Writes env/progress/; an override of `reporter` replaces it too. */
const PROGRESS = [ join( here, 'progress-reporter.mjs' ) ];

const DESKTOP = { ...devices[ 'Desktop Chrome' ], viewport: { width: 1440, height: 900 } };
const MOBILE = { ...devices[ 'Pixel 7' ] };

const baseUse = () => ( {
	baseURL: SITE_URL,
	...( config.locale ? { locale: config.locale } : {} ),
	...( config.timezoneId ? { timezoneId: config.timezoneId } : {} ),
} );

const viewports = () => [
	{ name: 'desktop', use: DESKTOP },
	{ name: 'mobile', use: MOBILE },
];

/**
 * The suite, from the name of the config file that calls a define…Config()
 * function. From the call stack, because workers and editors load the file, too,
 * but don't have it in their arguments.
 */
function startSuite( fallback ) {
	const file = new Error().stack.match( /[^\\/\s(]+\.config\.[cm]?[jt]s(?=[:?])/ )?.[ 0 ];
	const suite = file ? suiteOf( file ) : fallback;
	const [ command, ...args ] = process.argv.slice( 2 );
	if ( command === 'test' && ! isInteractive( args ) ) {
		waitForTurn( suite, { alone: args.some( isBaseline ) } );
	}
	return suite;
}

/** Screenshots recorded while the computer is busy can be wrong. */
const isBaseline = ( arg ) => /^(-u|--update-snapshots)(=(all|changed))?$/.test( arg );

const resultsDir = ( suite ) => join( ENV_DIR, suite === 'smoke' ? 'test-results' : `test-results-${ suite }` );

function merge( base, overrides ) {
	const { globalSetup, use, expect, ...rest } = overrides;
	return defineConfig( {
		...base,
		...rest,
		globalSetup: [ base.globalSetup, ...( globalSetup ? [ globalSetup ].flat() : [] ) ],
		use: { ...base.use, ...use },
		expect: {
			...base.expect,
			...expect,
			...( base.expect?.toHaveScreenshot || expect?.toHaveScreenshot ? { toHaveScreenshot: { ...base.expect?.toHaveScreenshot, ...expect?.toHaveScreenshot } } : {} ),
		},
	} );
}

/**
 * Smoke test: tests/e2e/smoke.spec.mjs, every page of env/urls.json on desktop
 * and mobile. Other suites can use it as a base; they don't write a smoke report.
 */
export function defineSmokeConfig( overrides = {} ) {
	const suite = startSuite( 'smoke' );
	return merge( {
		testDir: join( testsDir, 'e2e' ),
		testMatch: /smoke\.spec\.mjs$/,
		outputDir: resultsDir( suite ),
		// PHP messages are matched to pages by the X-Test-Id header, so pages can load in parallel.
		workers: 4,
		fullyParallel: true,
		retries: 0,
		timeout: 60_000,
		reporter: [ [ 'list' ], PROGRESS ],
		globalSetup: join( here, suite === 'smoke' ? 'smoke-setup.mjs' : 'sessions-setup.mjs' ),
		use: baseUse(),
		projects: viewports(),
	}, overrides );
}

/**
 * Functional tests in config.functional.dir: read-only specs on desktop and
 * mobile, then each group of config.functional.groups (specs that change the
 * database) one test at a time on desktop, the groups side by side.
 */
export function defineFunctionalConfig( overrides = {} ) {
	const suite = startSuite( 'functional' );
	const groups = config.functional.groups;
	const specPattern = ( specs ) => new RegExp( `(^|[\\\\/])(${ specs.map( ( s ) => s.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ).replace( /\//g, '[\\\\/]' ) ).join( '|' ) })\\.spec\\.mjs$` );
	const mutating = Object.values( groups ).flat();
	const readOnly = mutating.length ? { testIgnore: specPattern( mutating ) } : {};
	return merge( {
		testDir: join( ROOT, config.functional.dir ),
		outputDir: resultsDir( suite ),
		globalSetup: join( here, 'functional-setup.mjs' ),
		workers: 4,
		fullyParallel: true,
		retries: 0,
		timeout: 90_000,
		expect: { timeout: 10_000 },
		reporter: [ [ 'list' ], PROGRESS ],
		// No images (tests/fixtures: `metadata.images`); only the visual tests need them.
		metadata: { images: false },
		use: { ...baseUse(), trace: 'retain-on-failure' },
		projects: [
			{ name: 'desktop', ...readOnly, use: DESKTOP },
			{ name: 'mobile', ...readOnly, use: MOBILE },
			// After the others, one at a time per group, the groups side by side.
			// The functional runner starts them as a second step with --no-deps.
			...Object.entries( groups ).map( ( [ name, specs ] ) => ( {
				name, testMatch: specPattern( specs ), fullyParallel: false, workers: 1, dependencies: [ 'desktop', 'mobile' ], use: DESKTOP,
			} ) ),
		],
	}, overrides );
}

/**
 * Visual regression: screenshots in tests/e2e/visual compared with a baseline
 * in env/visual-baseline/ (kept out of git: the images depend on the database
 * copy). `stylePath`: CSS that hides changing content during capture.
 */
export function defineVisualConfig( { stylePath, ...overrides } = {} ) {
	const suite = startSuite( 'visual' );
	const suffix = suite === 'visual' ? '' : `-${ suite }`;
	return merge( {
		testDir: join( testsDir, 'e2e/visual' ),
		outputDir: join( ENV_DIR, `visual-results${ suffix }` ),
		snapshotPathTemplate: join( ENV_DIR, 'visual-baseline', '{projectName}', '{arg}{ext}' ),
		globalSetup: join( here, 'visual-setup.mjs' ),
		workers: 6, // measured: 6 → 51 s, 4 → 63 s, 2 → 114 s
		fullyParallel: true,
		retries: 0,
		timeout: 120_000,
		expect: {
			toHaveScreenshot: {
				animations: 'disabled',
				...( stylePath ? { stylePath } : {} ),
				caret: 'hide',
				scale: 'css',
				// Ignore anti-aliasing noise; a moved or restyled element changes far more.
				threshold: 0.2,
				maxDiffPixelRatio: 0.002,
			},
		},
		reporter: [ [ 'list' ], [ 'html', { outputFolder: join( ENV_DIR, `visual-report${ suffix }` ), open: 'never' } ], PROGRESS ],
		use: baseUse(),
		projects: viewports(),
	}, overrides );
}

/**
 * Block-editor check (tests/e2e/editor.spec.mjs, see editor.mjs): desktop
 * only, logged in as the admin.
 */
export function defineEditorConfig( overrides = {} ) {
	const suite = startSuite( 'editor' );
	return merge( {
		testDir: join( testsDir, 'e2e' ),
		testMatch: /[\\/]e2e[\\/]editor\.spec\.mjs$/, // not functional/editor.spec.mjs
		outputDir: resultsDir( suite ),
		globalSetup: join( here, 'editor-setup.mjs' ),
		workers: 4,
		fullyParallel: true,
		retries: 0,
		timeout: 90_000,
		reporter: [ [ 'list' ], PROGRESS ],
		use: { ...baseUse(), trace: 'retain-on-failure' },
		projects: [ { name: 'desktop', use: DESKTOP } ],
	}, overrides );
}
