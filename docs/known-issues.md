# Known issues and limitations

- **Themes only.** The project is mounted and activated as a theme (`CONTAINER_PROJECT_DIR`, `activatePluginSet()`). Testing a plugin project would need a `type: 'plugin'` option.
- **No tests of its own.** Changes are checked on a reference project that uses the package (see CLAUDE.md, "Testing changes").
- **macOS first.** The copies use APFS clones (`cp -c`) and fall back to a full copy elsewhere (slower, uses disk space). Linux isn't tried. Windows isn't supported (shell commands, `unzip`, `curl`).
- **Encrypted UpdraftPlus backups** (`.crypt`) aren't supported: decrypt or download them decrypted first. WordPress core isn't in a backup, so `core` in `tests/versions.json` is set by hand.
- **Anonymizing** covers WordPress users, comments and WooCommerce orders and customers. Other plugins' personal data (form submissions, CRM, newsletter tables) stays, so exclude those plugins or truncate their tables in an `afterReset` hook.
- **Template override check** compares `@version` headers only. Overrides without a header, or plugins that don't version their templates, aren't checked.
- **`TK_WP_ENV=tests`** (wp-env's second site) works for the scripts. `env:reset-db` and the logins on it are rarely used and less tried.
- **wp-env's tests environment** is deprecated upstream; wp-env still starts both sites by default, and the kit configures both.
