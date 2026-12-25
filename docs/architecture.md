# Architecture

## Module map

| Path | Role |
|---|---|
| `bin/wp-test-kit.mjs` | CLI: command name → module in `src/`, each exporting `default( args )` |
| `src/config.mjs` | Finds the project root, loads `wp-test-kit.config.mjs`, fills in defaults; exports every path and setting (`ROOT`, `ENV_DIR`, `SITE_URL`, `ADMIN`, `PLUGIN_STORE`, `CONTAINER_PROJECT_DIR`…) and `projectHooks()` |
| `src/lib.mjs` | WP-CLI in the containers (`wp`, `sql`, `wpEval`, `wpEvalFile`, `wpEnvRun`), container lookup, versions, `syncCode` / `syncMuPlugins`, `activatePluginSet`, translations, plugin/theme header versions |
| `src/quirks.mjs` | Built-in handling of common plugins (WooCommerce, Elementor, Borlabs Cookie, Discount Rules): `afterUpdates`, `afterReset`, `hideSelectors`, `blockAjaxActions`, applied when the plugin is in the selected set |
| `src/queue.mjs` | Decides which runs may work at the same time (`waitForTurn()`), and names suites after their config file (`suiteOf()`) |
| `src/env/*.mjs` | `env:*` commands. `updates.mjs` (`runUpdates`) is shared by `after-start` and `reset-db`. `multisite.mjs` reads the dump header (WordPress and PHP version, the network's sites), picks the configured site, filters the dump and turns the site into a single site (`extractSite`) |
| `src/test/*.mjs` | `test:functional` (suite runner, `suitesFor()`), `test:overrides`, `test:compare`, `test:a11y`, `check` (`composer lint` + the PHP tests in `check.php` + `test:functional changed`) |
| `src/playwright/` | Everything the browser tests import: `pw.mjs` (the project's Playwright), `fixtures.mjs` (`test`, `expect`), `configs.mjs` (`define*Config`), global setups, `auth.mjs`, `mail.mjs`, `pages.mjs`, `smoke.mjs`, `editor.mjs` (block-editor check), `progress-reporter.mjs`, `step-reporter.mjs`. `index.mjs` is the `./playwright` export |
| `src/a11y/` | Parts of `test:a11y`: `worker.mjs` (audits in a worker thread), `report.mjs` (grouping, baseline, HTML summary), `lighthouse.mjs` (the project's Lighthouse) |
| `src/index.mjs` | The main export: Node helpers for specs, hooks and scripts |
| `src/init.mjs` | `init`: copies `templates/`, patches `.wp-env.json`, `.gitignore` and `package.json` |
| `src/init-lint.mjs` | `init:lint`: copies `lint-templates/` with the placeholders (`__PREFIX__`, `__TEXT_DOMAIN__`, `__PHP__`…) filled in, adds WooCommerce stubs when WooCommerce is in the plugin set |
| `mu-plugins/wp-test-kit.php` | Copied into the project's `env/mu-plugins/`: memory limit, mail to files, Action Scheduler off, per-request PHP log (`X-Test-Id`) |
| `php/replace-in-objects.php` | URL replacement inside serialized objects in `wp_options` (WP-CLI's search-replace skips them) |
| `templates/` | Starter files for `init` (they must work as they are) |
| `lint-templates/` | Starter files for `init:lint` (Composer, PHPCS, PHPStan) |

## How a run fits together

1. `env:import-updraft` / `env:import-plugins` put plugins and themes into the shared store (`~/.wp-test-kit/{plugins,themes}/<slug>/<version>/`), plus the database, uploads and translations into the project's `env/data/`. They also update `tests/versions.json`.
2. `env:use` resolves the versions (from `tests/versions.json`, plus arguments). It downloads free code from wordpress.org, writes `.wp-env.override.json` (core zip, mappings, safety constants) and `env/active-versions.json`, and fills `env/mu-plugins/`.
3. `npx wp-env start` runs the afterStart hook, `env:after-start`. It sets the PHP opcache limits, copies the changed versions into wp-env's WordPress installs (`syncCode`), activates the plugin set without activation hooks and runs `runUpdates` (core DB, quirks, the project's `afterUpdates`).
4. `env:reset-db` imports the dump (from a multisite: without the other sites' tables, then `extractSite`), renames the prefix to `wp_`, replaces URLs, anonymizes, creates the admin, applies the quirks' `afterReset`, then runs updates, the project's `afterReset`, `users` → `env/test-users.json` and `urls` → `env/urls.json`.
5. The browser tests read `env/urls.json` and `env/test-users.json`. The global setups refresh logins (`env/auth/`), empty carts and the mail folder, and start the smoke report.

## Design decisions

- **A multisite site becomes a single site.** wp-env could run a network, but every step (one host, the `wp_` prefix, one `active_plugins`, the admin, URL replacement) would need to know about it, and mapped domains would share port 8888. The dump is filtered while unpacking (UpdraftPlus marks each table with `# Table:` and `# End of data contents of table`), which keeps the import fast. The conversion runs in SQL because WordPress can't load while the tables still have the network's prefix (it may not be `wp_`). It ends with a single site under the network's prefix, so the rest of `env:reset-db` is the same as for any site. Plugin activation reads `env/site-plugins.json` because the network's sites use different plugins, and activating another site's plugins can break the site (e.g. a plugin with no saved API key fetching one).

- **Config must not import the kit.** `config.mjs` loads the project config with a top-level `await import()`. If the config imported the kit, the two modules would wait for each other forever (a top-level-await import cycle). That's why hooks are a module path (`hooks`), loaded lazily by `projectHooks()`, and the config only imports plain data such as `suites.mjs`.
- **The project root is found from `process.cwd()`**, not from `import.meta.url`: the package sits in `node_modules`, or is a symlink to `../wp-test-kit` while it's developed. npm scripts and Playwright workers run in the project root.
- **Playwright comes from the project** (`pw.mjs`: `createRequire( <root>/package.json )`). With a linked package, Node resolves the kit's own imports from its real path (`../wp-test-kit`), which would find a different `@playwright/test` or none at all. Playwright refuses to run with two copies.
- **Plugins are copied, not mounted.** APFS clones make copies instant and free. Only changed versions are copied, as recorded in `wp-content/.wp-test-kit-versions.json` of each WordPress install. Mounting ~40 plugin folders made wp-env slow, and copies inside the containers would need `WP_PLUGIN_DIR` and Apache aliases. Paths that wp-env mounts itself (from `.wp-env.json`: local folders, git/zip sources, `mappings`) are skipped: `mountedCode()` reads them from the web container's mounts, which covers every way `.wp-env.json` can mount code and per-site `env` settings. A copy there would only hide under the mount, and the mount point on the host is never deleted.
- **WP-CLI via `docker exec`** with an opcache file cache (≈1 s per call instead of ≈7 s with `wp-env run`). It falls back to `wp-env run` when the container isn't found. Containers are matched by their theme mount (`CONTAINER_PROJECT_DIR` from `ROOT`), so several projects can run side by side.
- **The shared store** lives outside the project: only the host needs to see it (copies are made from the host). Anything the containers read (dumps, PHP helpers, mu-plugins) has to be inside the theme folder.
- **Tables are always `wp_`** after `env:reset-db`, so SQL helpers may hard-code the prefix.
- **Quirks are keyed by plugin slug** and live in the kit, so a new project using the same plugins needs no code. Anything site-specific goes into the project's hooks or config instead.
- **`test:a11y` is not a Playwright test.** It must run against sites without wp-env (`env/urls.json` and the logins don't exist in CI), and Lighthouse drives its own tab. Playwright only starts Chrome, with a debugging port. Each worker has its own Chrome and its own thread, because Lighthouse keeps global state.
- **`test:a11y` logs in by opening the site once** with the login in the URL. Chrome then answers that site's basic-auth challenges itself. Lighthouse's `extraHeaders` would send the login to every host the page contacts.
- **`test:a11y` hides that Chrome is automated** (`navigator.webdriver`). Cookie dialogs that skip bots would otherwise never be audited.
- **Browser isolation**: the browser sends everything except the site's own host to a proxy that doesn't exist (cheaper than routing every request through Node). Any request to another host that still gets an answer fails the test.

- **The queue starts while the config is loaded** (`startSuite()` in `configs.mjs`). Playwright empties the results folder before any global setup, so waiting there would be too late. The `define…Config()` functions aren't async, so waiting blocks the process.
- **The queue needs no lock.** Tickets are numbered in the order of the calls, and a run only looks at the ones before its own. Whether it may start doesn't depend on what later runs do. Numbers are times and never used again, so deleting a crashed run's ticket can't hit a new one. A ticket holds the start time of its process, because process IDs are reused, e.g. after a restart.
- **One turn covers all child processes**: they inherit `TK_HAS_TURN`. That includes Playwright's workers, which load the config again, both steps of `test:functional`, and commands called in hooks.
- **The suite's name comes from the call stack**, not from the arguments: workers load the config file too, but don't have `-c` in their arguments, and need the same results folder.
- **No automatic retries.** They would hide real problems, and the queue removes the main cause of false failures.

## Pitfalls

- The PHPCS config must exclude `.phpstan-cache/` (PHPStan writes PHP files there): otherwise PHPCS checks thousands of cache files, runs out of memory and puts them into its baseline.
- PHPStan can't ignore or baseline "class extends unknown class": the project needs a stub of that class (`scanFiles`).
- The block editor's validation in current WordPress is lenient for some blocks (a paragraph accepts any markup as its content), so a test post for the editor check needs blocks with a fixed structure, e.g. a heading whose level doesn't match its tag.
- Uploads are shared by the sites of a project. Removing generated files there (Elementor's CSS) breaks styles until they're generated again.

- Deleting and recreating a bind-mounted folder leaves the container with a "Stale file handle". Empty it instead (see `syncMuPlugins`).
- wp-env doesn't show the output of lifecycle scripts. To see what `env:after-start` did, run `npm run env:sync` or check the site.
- `wp eval-file` runs the file inside a function: variables aren't globals, `$args` holds the arguments, and notices may be printed before the output. Read JSON output with `parseJsonOutput()`.
- WordPress gets new auth salts on every wp-env start, so saved logins stop working. `ensureSessions()` checks each one before reusing it.
