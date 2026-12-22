// What test:a11y makes of the audit results: issues grouped by rule and element,
// the comparison with the baseline, and the HTML summary.

/**
 * Groups by rule, then by element, so that an issue in the header is listed
 * once with all affected pages.
 */
export function groupIssues( results ) {
	const rules = new Map();

	for ( const { path: pagePath, device, issues } of results ) {
		for ( const { id, title, description, elements } of issues ?? [] ) {
			if ( ! rules.has( id ) ) {
				rules.set( id, { id, title, description, pages: new Set(), elements: new Map() } );
			}
			const rule = rules.get( id );
			rule.pages.add( pagePath );

			for ( const element of elements ) {
				const key = `${ element.selector }\n${ element.snippet }`;
				if ( ! rule.elements.has( key ) ) {
					rule.elements.set( key, { ...element, pages: new Set(), devices: new Set() } );
				}
				rule.elements.get( key ).pages.add( pagePath );
				rule.elements.get( key ).devices.add( device );
			}
		}
	}

	return [ ...rules.values() ]
		.map( ( rule ) => ( {
			...rule,
			pages: [ ...rule.pages ],
			elements: [ ...rule.elements.values() ]
				.map( ( element ) => ( {
					...element,
					pages: [ ...element.pages ],
					devices: [ ...element.devices ],
				} ) )
				.sort( ( a, b ) => b.pages.length - a.pages.length ),
		} ) )
		.sort( ( a, b ) => b.pages.length - a.pages.length );
}

/**
 * The baseline lists the selectors of the known issues per rule. It leaves out
 * the pages, so that a known issue does not fail the test on another page.
 */
export function toBaseline( issues ) {
	return Object.fromEntries(
		issues
			.map( ( { id, elements } ) => [
				id,
				[ ...new Set( elements.map( ( { selector } ) => selector ) ) ].sort(),
			] )
			.sort( ( [ a ], [ b ] ) => a.localeCompare( b ) )
	);
}

/**
 * Marks the issues that are not in the baseline and returns their number.
 */
export function markNewIssues( issues, baseline ) {
	let count = 0;

	for ( const rule of issues ) {
		const known = baseline[ rule.id ];
		for ( const element of rule.elements ) {
			element.isNew = ! known?.includes( element.selector );
		}
		// Some rules are about the page and list no elements.
		rule.isNew = ! known || rule.elements.some( ( { isNew } ) => isNew );
		count += rule.elements.filter( ( { isNew } ) => isNew ).length || Number( rule.isNew );
	}

	return count;
}

const escapeHtml = ( text ) =>
	String( text ).replace(
		/[&<>"']/g,
		( char ) => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } )[ char ]
	);

// Lighthouse descriptions contain Markdown links and code spans.
const formatText = ( text ) =>
	escapeHtml( text )
		.replace( /\[([^\]]+)\]\((https:[^)\s]+)\)/g, '<a href="$2">$1</a>' )
		.replace( /`([^`]+)`/g, '<code>$1</code>' );

export function renderSummary( { site, baseUrl, date, devices, results, issues } ) {
	const byPath = new Map();
	for ( const result of results ) {
		byPath.set( result.path, [ ...( byPath.get( result.path ) ?? [] ), result ] );
	}

	const scoreCell = ( result ) => {
		if ( result.error ) {
			return `<td>Error: ${ escapeHtml( result.error ) }</td>`;
		}
		return result.report
			? `<td><a href="${ escapeHtml( result.report ) }">${ result.score }</a></td>`
			: `<td>${ result.score }</td>`;
	};

	const rows = [ ...byPath ].map(
		( [ pagePath, pageResults ] ) => `<tr>
<th scope="row"><a href="${ escapeHtml( baseUrl + pagePath ) }">${ escapeHtml( pagePath ) }</a></th>
${ pageResults.map( scoreCell ).join( '' ) }
</tr>`
	);

	const pageList = ( pages ) =>
		`<details><summary>${ pages.length } ${ pages.length === 1 ? 'page' : 'pages' }</summary>
<ul>${ pages.map( ( page ) => `<li>${ escapeHtml( page ) }</li>` ).join( '' ) }</ul></details>`;

	const rules = issues.map(
		( rule ) => `<section>
<h3>${ rule.isNew ? 'New: ' : '' }${ formatText( rule.title ) }</h3>
<p>${ formatText( rule.description ) }</p>
${ pageList( rule.pages ) }
<ol>${ rule.elements
			.map(
				( element ) => `<li>
${ element.isNew ? '<strong>New</strong>' : '' }
<pre>${ escapeHtml( element.snippet ) }</pre>
<p><code>${ escapeHtml( element.selector ) }</code> (${ element.devices.join( ', ' ) })</p>
<p class="explanation">${ escapeHtml( element.explanation ) }</p>
${ pageList( element.pages ) }
</li>`
			)
			.join( '' ) }</ol>
</section>`
	);

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Accessibility report: ${ site }</title>
<style>
body { font: 1rem/1.5 system-ui, sans-serif; max-width: 70rem; margin: 2rem auto; padding: 0 1rem; }
table { border-collapse: collapse; }
th, td { border-bottom: 1px solid #ccc; padding: .3rem 1rem .3rem 0; text-align: left; }
tbody th { font-weight: normal; }
section { border-top: 1px solid #ccc; margin-top: 2rem; }
pre { background: #f3f3f3; padding: .5rem; white-space: pre-wrap; overflow-wrap: anywhere; }
code { overflow-wrap: anywhere; }
.explanation { white-space: pre-line; }
</style>
</head>
<body>
<h1>Accessibility report: ${ site }</h1>
<p>${ escapeHtml( baseUrl ) }, ${ escapeHtml( date ) }</p>
<h2>Scores</h2>
<table>
<thead><tr><th scope="col">Page</th>${ devices
		.map( ( device ) => `<th scope="col">${ device }</th>` )
		.join( '' ) }</tr></thead>
<tbody>${ rows.join( '' ) }</tbody>
</table>
<h2>Issues by rule</h2>
${ rules.join( '' ) || '<p>No issues found.</p>' }
</body>
</html>
`;
}
