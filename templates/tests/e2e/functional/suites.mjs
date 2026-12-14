// Functional test suites and which changed files each one covers
// (`npm run test:functional -- <suite>|changed|list`). Spec names are relative
// to tests/e2e/functional/, without .spec.mjs.

export const SUITES = {
	general: {
		description: 'site-wide checks',
		specs: [ 'home' ],
	},
};

const ALL = Object.keys( SUITES );

// Changed file (path relative to the repository) → suites. The first matching
// rule wins. `hint` suggests another check: 'visual' or 'smoke'.
export const RULES = [
	{ match: /\.md$|^docs\//, suites: [] },
	{ match: /^tests\/e2e\/functional\/([\w/-]+)\.spec\.mjs$/, suites: ( m ) => ALL.filter( ( s ) => SUITES[ s ].specs.includes( m[ 1 ] ) ) },
	{ match: /^tests\/e2e\/visual\//, suites: [], hint: 'visual' },
	{ match: /^tests\//, suites: ALL },
	{ match: /\.s?css$/, suites: [], hint: 'visual' },
	{ match: /./, suites: ALL, hint: 'visual' },
];
