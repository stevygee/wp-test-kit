// Node helpers for tests, hooks and scripts: paths, WP-CLI, versions.
export {
	ACTIVE_VERSIONS_FILE, ADMIN, AUTH_DIR, CONTAINER_PROJECT_DIR, DATA_DIR, DEBUG_LOG, ENV_DIR, LOG_DIR, MAIL_DIR,
	PLUGIN_STORE, REPORT_DIR, ROOT, SITE_URL, TEST_USERS_FILE, TEST_USER_PASSWORD, THEME_STORE, URLS_FILE, VERSIONS_FILE,
	config,
} from './config.mjs';
export {
	compareVersions, containerPath, hasPlugin, parseJsonOutput, readActiveVersions, readJson, readVersions, sql,
	versionChanges, wp, wpEnvRun, wpEval, wpEvalFile, writeJson,
} from './lib.mjs';
