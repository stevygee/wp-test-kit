# Known issues and limitations

- **Themes only.** The project is mounted and activated as a theme (`CONTAINER_PROJECT_DIR`, `activatePluginSet()`). Testing a plugin project would need a `type: 'plugin'` option.
- **No tests of its own.** Changes are checked on a reference project that uses the package (see CLAUDE.md, "Testing changes").
- **macOS first.** The copies use APFS clones (`cp -c`) and fall back to a full copy elsewhere (slower, uses disk space). Linux isn't tried. Windows isn't supported (shell commands, `unzip`, `curl`).
- **Encrypted UpdraftPlus backups** (`.crypt`) aren't supported: decrypt or download them decrypted first. WordPress core isn't in a backup: `core` in `tests/versions.json` comes from the dump's header.
- **Anonymizing** covers WordPress users, comments and WooCommerce orders and customers. Other plugins' personal data (form submissions, CRM, newsletter tables) stays, so exclude those plugins or truncate their tables in an `afterReset` hook.
- **Multisite** sites are imported one at a time, as single sites. Code that calls `is_multisite()`, `switch_to_blog()` or reads another site's data behaves differently than on production. Network settings are copied only where the site has no option of the same name (the site's own value wins). Subdirectory networks aren't tried: their sites' URLs share the main site's host. The per-site table check needs UpdraftPlus's `# Table:` markers in the dump.
- **Template override check** compares `@version` headers only. Overrides without a header, or plugins that don't version their templates, aren't checked.
- **`TK_WP_ENV=tests`** (wp-env's second site) works for the scripts. `env:reset-db` and the logins on it are rarely used and less tried. The site isn't managed: no plugin activation or DB updates on start, and it shares uploads, translations and mu-plugins with the development site (README, "wp-env's tests site"). Logins are saved per login name, not per site, so a run on the tests site replaces the development site's saved admin login (refreshed on the next run).
- **wp-env's tests environment** is deprecated upstream; wp-env still starts both sites by default, and the kit configures both.

## Planned

### Stop copying code into wp-env's tests site

Not implemented yet. Today `syncCode()` and `configureContainers()` handle both WordPress installs on every start, but plugin activation and DB updates only run on the development site, so the tests site has current code on a database that falls behind. The time saved is small (copies are incremental APFS clones); the point is that the tests site is no longer half-managed.

Without the copies, the tests site's database still lists the production plugins as active while their folders are missing, so it needs an explicit way to be set up:

1. `src/config.mjs`: a `WEB_CONTAINER` next to `CLI_CONTAINER` (`wordpress`, or `tests-wordpress` with `TK_WP_ENV=tests`). `syncCode()` and `configureContainers()` in `src/lib.mjs` handle only that site instead of looping over both.
2. `env:after-start` stays as it is; wp-env runs it once per start, and it sets up the development site only.
3. `env:sync` with `TK_WP_ENV=tests` sets up the tests site in full: PHP settings, code, plugin set activation and DB updates (`runUpdates`). Without the variable it stays as now (mu-plugins and code of the development site).
4. Nothing to migrate: the old copies in the tests site are clones that take no disk space, and the next `TK_WP_ENV=tests npm run env:sync` replaces them using the record file (`.wp-test-kit-versions.json`).
5. Docs: README (the "wp-env's tests site" note and the `env:sync` row), `docs/architecture.md` (step 3, module map), this file, and a `CHANGELOG.md` line: the tests site needs `TK_WP_ENV=tests npm run env:sync` before use.

Check in the reference project: restart wp-env (copies go only into the development site); `npm run test:functional` and `npm run test:smoke` give the same results as before; `TK_WP_ENV=tests npm run env:sync`, then the tests site's admin opens without "Database update required"; `npm run test:compare` finds no new problems.
