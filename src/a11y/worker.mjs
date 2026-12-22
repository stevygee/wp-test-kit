// Worker thread of test:a11y: audits one page after the other in the Chrome on
// workerData.port. Lighthouse keeps global state, so parallel audits each need
// their own thread.
//
//   in:  { url, device }
//   out: { score, issues, html? } or { error }
import { parentPort, workerData } from 'node:worker_threads';
import { loadLighthouse } from './lighthouse.mjs';

const ATTEMPTS = 2;

const { default: lighthouse, desktopConfig, generateReport } = await loadLighthouse();
// Lighthouse's default config is mobile.
const CONFIGS = { mobile: undefined, desktop: desktopConfig };

async function auditPage( url, device ) {
	let error;
	for ( let attempt = 1; attempt <= ATTEMPTS; attempt++ ) {
		try {
			const { lhr } = await lighthouse(
				url,
				{ port: workerData.port, onlyCategories: [ 'accessibility' ], logLevel: 'silent' },
				CONFIGS[ device ]
			);
			if ( lhr.runtimeError ) {
				throw new Error( lhr.runtimeError.message );
			}
			const { score, auditRefs } = lhr.categories.accessibility;
			const broken = auditRefs
				.map( ( { id } ) => lhr.audits[ id ] )
				.find( ( audit ) => audit.scoreDisplayMode === 'error' );
			if ( score === null || broken ) {
				throw new Error( broken?.errorMessage ?? 'Lighthouse returned no score' );
			}
			return lhr;
		} catch ( caught ) {
			error = caught;
		}
	}
	throw error;
}

function getIssues( lhr ) {
	return lhr.categories.accessibility.auditRefs
		.filter( ( { weight } ) => weight > 0 )
		.map( ( { id } ) => lhr.audits[ id ] )
		.filter( ( { score } ) => score !== null && score < 1 )
		.map( ( { id, title, description, details } ) => ( {
			id,
			title,
			description,
			elements: ( details?.items ?? [] )
				.filter( ( { node } ) => node )
				.map( ( { node } ) => ( {
					selector: node.selector ?? '',
					snippet: node.snippet ?? '',
					explanation: node.explanation ?? '',
				} ) ),
		} ) );
}

parentPort.on( 'message', async ( { url, device } ) => {
	try {
		const lhr = await auditPage( url, device );
		const issues = getIssues( lhr );
		parentPort.postMessage( {
			score: Math.round( lhr.categories.accessibility.score * 100 ),
			issues,
			html: issues.length ? generateReport( lhr, 'html' ) : undefined,
		} );
	} catch ( error ) {
		parentPort.postMessage( { error: error.message } );
	}
} );
