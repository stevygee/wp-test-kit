// Test users: the project's `users` hook creates them (e.g. one customer per
// customer group) and returns [{ login, … }]; they are saved to
// env/test-users.json for the tests. Password: "password" unless a user
// brings its own `password`. Run by env:reset-db; alone with env:users (then
// env:urls, as the pages may depend on them).
import { TEST_USERS_FILE, TEST_USER_PASSWORD, projectHooks } from '../config.mjs';
import { writeJson } from '../lib.mjs';

export async function createTestUsers() {
	const hook = ( await projectHooks() ).users;
	const users = hook ? await hook( { password: TEST_USER_PASSWORD } ) : [];
	writeJson( TEST_USERS_FILE, users );
	if ( users.length ) {
		console.log( `Test users (password "${ TEST_USER_PASSWORD }"): ${ users.map( ( u ) => u.login ).join( ', ' ) }` );
	}
	return users;
}

export default createTestUsers;
