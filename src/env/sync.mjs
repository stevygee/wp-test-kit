// Copy the selected plugin and theme versions into wp-env's WordPress installs
// (the afterStart hook does this on every start).
//   env:sync               copy what changed
//   env:sync --force       copy everything again, e.g. after editing files in the store
import { syncCode, syncMuPlugins } from '../lib.mjs';

export default function sync( args ) {
	syncMuPlugins();
	syncCode( { force: args.includes( '--force' ) } );
	console.log( 'Plugins, themes and mu-plugins are up to date.' );
}
