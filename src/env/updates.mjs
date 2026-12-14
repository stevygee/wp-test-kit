// Database updates after a version change, as production would run them.
import { projectHooks } from '../config.mjs';
import { updateTranslations, wp } from '../lib.mjs';
import { activeQuirks } from '../quirks.mjs';

export async function runUpdates() {
	updateTranslations();
	wp( [ 'core', 'update-db' ], { allowFail: true } );
	for ( const quirk of activeQuirks() ) {
		await quirk.afterUpdates?.();
	}
	await ( await projectHooks() ).afterUpdates?.();
	wp( [ 'rewrite', 'flush' ], { allowFail: true } );
	wp( [ 'cache', 'flush' ], { allowFail: true } );
}
