# Changelog

All notable changes to `@stevygee/wp-test-kit`. Versions follow [semver](https://semver.org/); while 0.x, minor versions may break the config, hooks, exports or command names (with a migration note here).

## 0.5.0 (2026-12-26)

- Test runs wait for each other, across all projects: at most two at a time (`TK_PARALLEL`), never the same suite twice, and visual baselines, `test:a11y` and the `env:*` commands that change the site run alone. So any suites can be started at once.
- Each suite has its own results and report folders, named after its config file (`playwright.sweep.config.mjs` → `env/visual-results-sweep/`, `env/visual-report-sweep/`). The folders of the standard suites keep their names.
- Only the suite `smoke` (`playwright.config.mjs` or `playwright.smoke.config.mjs`) empties the request logs and creates a smoke report. Migration: a config with another name that runs `defineSmokeTests()` has to be renamed.

## 0.4.1 (2026-12-25)

- Block-editor check: much faster for templates and posts shown in their template. It waits until all requests are answered and the blocks are loaded, no longer up to 15 s for an idle network.
- `defineEditorConfig()` runs only `e2e/editor.spec.mjs`, no longer also a `functional/editor.spec.mjs`.

## 0.4.0 (2026-12-24)

- Playwright runs write their progress to `env/progress/` (new export `./progress-reporter`, part of all `define…Config()` functions), so other tools can show a progress bar.

## 0.3.0 (2026-12-22)

- `test:a11y`: Lighthouse accessibility audits of all pages, on the local site or the sites in the new config field `a11y` (also with HTTP basic auth, e.g. staging in CI), with a report grouped by issue and a baseline. `lighthouse` is a new optional peer dependency. `init` adds the npm script.
- `check` also runs the project's plain PHP tests, listed in the new config field `check.php`.

## 0.2.0 (2026-12-17)

- Captured mails list their attachments (`attachments: [ { name, size, type } ]`).
- Multisite backups: config `site` (blog ID or domain) picks the site to import as a single site. `env:import-updraft` takes only its uploads; `env:reset-db` leaves out the other sites' tables, copies network settings into the site's options, keeps only the site's users and roles, renames its tables, replaces its uploads URL, and activates only the plugins active on that site (`env/site-plugins.json`).
- `env:reset-db` lists plugins active on production that aren't in `tests/versions.json` (and, for single sites, the reverse).
- `env:import-updraft` sets `core` in `tests/versions.json` from the dump header, and warns when the dump's PHP version differs from `.wp-env.json`.
- Plugins and themes that `.wp-env.json` mounts (e.g. a plugin developed next to the theme) are no longer copied from the store on start; the mounted version runs.
- `init:lint`: PHP linting starter (PHPCS with the WordPress Coding Standards, PHPStan with WordPress and WooCommerce types, baselines) from `lint-templates/`.
- `check`: `composer lint`, then `test:functional changed`. `init` adds the npm scripts `check` and `test:editor`.
- Block-editor check: `defineEditorTests()` and `defineEditorConfig()` (invalid and unregistered blocks, editor JavaScript errors; posts by the `id` in `env/urls.json`, the theme's templates and template parts). Starter files `tests/playwright.editor.config.mjs` and `tests/e2e/editor.spec.mjs`.
- `ensureSessions( { only } )`: refresh only some logins.
- README: new project checklist; Requirements mention git and optional Composer.
- README: what wp-env's tests site is (unmanaged scratch space sharing uploads with the development site), troubleshooting.

## 0.1.0

First version.

- Commands: `init`, `env:use`, `env:sync`, `env:after-start`, `env:import-updraft`, `env:import-plugins`, `env:reset-db`, `env:users`, `env:urls`, `test:functional`, `test:overrides`, `test:compare`.
- Plugin and theme store shared by all projects in `~/.wp-test-kit/` (`store` / `TK_STORE`).
- Configuration in `wp-test-kit.config.mjs`; hooks `users`, `urls`, `afterReset`, `afterUpdates` in `tests/hooks.mjs`.
- Playwright: `test` / `expect` fixture with requests to other hosts blocked, `defineSmokeConfig`, `defineFunctionalConfig` (groups of data-changing specs), `defineVisualConfig`, `defineSmokeTests`, logins, mail capture, step reporter.
- Built-in handling of WooCommerce, Elementor, Borlabs Cookie and Discount Rules.

