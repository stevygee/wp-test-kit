# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`@stevygee/wp-test-kit`: a public npm package that tests a WordPress **theme** against a local copy of production. It sets up wp-env from UpdraftPlus backups, keeps a plugin version store, and provides Playwright smoke, visual and functional test tooling. The tests themselves live in each theme. The package supplies commands, configs, fixtures and helpers, configured by the theme's `wp-test-kit.config.mjs` and `tests/hooks.mjs`.

User-facing docs are in `README.md`. Read `docs/architecture.md` (module map, design decisions, pitfalls) before changing how something works, and check `docs/known-issues.md` for known limitations. When you change behavior, a command, a config field, a hook or an export, update the README and those docs in the same change, and add a line under "Unreleased" in `CHANGELOG.md`.

## Commands

No build step, no dependencies of its own: plain ESM (`.mjs`), Node ≥ 20.11.

- `node bin/wp-test-kit.mjs help`: list commands (`init`, `env:*`, `test:*`)
- `for f in $(find src bin -name '*.mjs'); do node --check $f; done`: syntax check
- `npm pack --dry-run`: what ships (the `files` list in `package.json`: `bin`, `src`, `php`, `mu-plugins`, `templates`, `lint-templates`, `CHANGELOG.md`; `docs/` and `CLAUDE.md` don't ship)

## Testing changes

There are no tests in this repo. Check changes in a reference project: a theme next to this folder whose `package.json` depends on `"@stevygee/wp-test-kit": "file:../wp-test-kit"` (a symlink, so edits here apply there at once; find it with `grep -l 'file:../wp-test-kit' ../*/package.json`). After a change, run there what it touches:

- env scripts: `npm run env:use`, `npx wp-env start`, `npm run env:reset-db` (≈2 min, replaces its database)
- browser tooling: `npm run test:functional` (≈3 min; expected: all passed), `npm run test:smoke` then `npm run test:compare` (no new problems), `npm run test:visual`
- queue: a throwaway project in the scratchpad (a `wp-test-kit.config.mjs`, `env/urls.json` with `[]`, `node_modules` linked to a reference project) whose specs only sleep; set `HOME` to an empty folder to get a separate queue
- `test:a11y`: `npm run test:a11y -- --limit 3` in a project with `lighthouse` installed, and once with `--site` for a site from its config
- linting / `check`: `composer lint` and `npm run check` there (expected: lint passes with the baselines)
- block-editor check: the reference project may use the Classic Editor. Then test on wp-env's tests site (`TK_WP_ENV=tests`): export its DB first, activate a block theme, deactivate Classic Editor, create posts with broken blocks, run a config from the scratchpad that imports the kit by absolute path, and import the DB again afterwards
- `init`: run `node <this repo>/bin/wp-test-kit.mjs init` in an empty folder in the scratchpad (with a `style.css` and `package.json`), then `wp-test-kit test:functional list` there to see that the config loads

Never run `env:import-updraft` there just to test. It replaces the theme's `env/data/uploads/` and its `tests/versions.json`.

## Rules

- Nothing project-specific goes into the package: no site names, hosts, logins, plugin slugs or German texts outside `src/quirks.mjs` (generic handling of common plugins) and opt-in config. Project specifics go through config fields or hooks.
- The package is public: no credentials, production URLs or customer data in code, docs, templates or examples.
- Paths and settings come from `src/config.mjs` (`ROOT`, `ENV_DIR`, `SITE_URL`, `ADMIN`, `config`…); never hard-code `env/…`, ports or the theme folder.
- Import `@playwright/test` only through `src/playwright/pw.mjs` (see `docs/architecture.md`). It's a peer dependency; never add it (or anything else) as a dependency here.
- PHP that runs in the containers: project files via `wpEvalFile( 'tests/php/x.php' )`, kit files from `php/` via `wpEvalFile( join( KIT_DIR, 'php/x.php' ) )`. The containers can only see the theme folder, so `containerPath()` copies kit files into `env/.wp-test-kit/`.
- Never delete a bind-mounted folder (`env/mu-plugins/`, `env/data/uploads/`, `env/data/languages/`); empty it instead.
- Commands keep their npm script names (`env:use`, `test:functional`…), and messages refer to them as `npm run <name>` (that's what `init` sets up). Environment variables start with `TK_`.
- `init` and `init:lint` never overwrite a file. Templates in `templates/` must run as they are.
- Code style: WordPress-like JS (tabs, spaces inside parentheses and brackets), small functions, a header comment per file saying what it does and how it's used.
- Versioning: semver. Breaking changes to config fields, hooks, exports or command names need a major bump while ≥ 1.0 (a minor bump while 0.x) and a migration note in `CHANGELOG.md`.
