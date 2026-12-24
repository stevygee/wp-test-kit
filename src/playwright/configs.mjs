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
import { join } from 'node:path';
import { ENV_DIR, ROOT, SITE_URL, config } from '../config.mjs';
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

/** Smoke test: tests/e2e/smoke.spec.mjs, every page of env/urls.json on desktop and mobile. */
export function defineSmokeConfig( overrides = {} ) {
	return merge( {
		testDir: join( testsDir, 'e2e' ),
		testMatch: /smoke\.spec\.mjs$/,
		outputDir: join( ENV_DIR, 'test-results' ),
		// PHP messages are matched to pages by the X-Test-Id header, so pages can load in parallel.
		workers: 4,
		fullyParallel: true,
		retries: 0,
		timeout: 60_000,
		reporter: [ [ 'list' ], PROGRESS ],
		globalSetup: join( here, 'smoke-setup.mjs' ),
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
	const groups = config.functional.groups;
	const specPattern = ( specs ) => new RegExp( `(^|[\\\\/])(${ specs.map( ( s ) => s.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ).replace( /\//g, '[\\\\/]' ) ).join( '|' ) })\\.spec\\.mjs$` );
	const mutating = Object.values( groups ).flat();
	const readOnly = mutating.length ? { testIgnore: specPattern( mutating ) } : {};
	return merge( {
		testDir: join( ROOT, config.functional.dir ),
		outputDir: join( ENV_DIR, 'test-results-functional' ),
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
	return merge( {
		testDir: join( testsDir, 'e2e/visual' ),
		outputDir: join( ENV_DIR, 'visual-results' ),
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
		reporter: [ [ 'list' ], [ 'html', { outputFolder: join( ENV_DIR, 'visual-report' ), open: 'never' } ], PROGRESS ],
		use: baseUse(),
		projects: viewports(),
	}, overrides );
}

/**
 * Block-editor check (tests/e2e/editor.spec.mjs, see editor.mjs): desktop
 * only, logged in as the admin.
 */
export function defineEditorConfig( overrides = {} ) {
	return merge( {
		testDir: join( testsDir, 'e2e' ),
		testMatch: /[\\/]e2e[\\/]editor\.spec\.mjs$/, // not functional/editor.spec.mjs
		outputDir: join( ENV_DIR, 'test-results-editor' ),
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
