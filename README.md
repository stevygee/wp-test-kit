# wp-test-kit

Test a WordPress theme against a local copy of production before and after updating WordPress core or a plugin. Smoke tests catch errors, visual tests catch layout changes, and functional tests check behavior: the things an update could break without a PHP error or a visible change.

- **Production copy from UpdraftPlus**: imports a backup (database, plugins, themes, uploads, translations), anonymizes personal data, and blocks outgoing mail, HTTP, cron and queued jobs.
- **Plugin version store** shared by all your projects, so you can switch any plugin to another version and back in seconds.
- **wp-env** setup with fast WP-CLI (`docker exec` plus an opcache file cache) and a tuned PHP opcache.
- **Playwright** configs and fixtures: requests to other hosts are blocked so live tracking and payment accounts are never contacted, logins are saved, and mails are captured.
- **Block-editor check**: opens posts, templates and template parts in the editor and fails on invalid or unregistered blocks.
- **Accessibility test**: Lighthouse audits of every page, on the local copy or any other site (also in CI), with a baseline of known issues.
- **PHP linting** starter (PHPCS with the WordPress Coding Standards, PHPStan) with baselines, and one `check` command for after a code change.
- **Runners**: smoke reports with a before/after comparison, a visual baseline, functional suites with a `changed` mode that runs only the suites the uncommitted changes touch, and a check for outdated template overrides.

The tests themselves live in each theme. The kit is configured by a `wp-test-kit.config.mjs` and a hooks module in the theme.

Requirements: macOS or Linux, Docker, Node 20.11+, `curl`, `unzip`, `@wordpress/env` and `@playwright/test` in the theme's devDependencies, and the theme in a git repository (`test:functional changed` and `check` read the changes from git). Composer is optional: linting runs it in wp-env's container when it isn't installed.

## Setup

```sh
npm install --save-dev @stevygee/wp-test-kit @playwright/test @wordpress/env
npx wp-test-kit init      # config, starter tests, .wp-env.json hook, .gitignore, npm scripts
```

`init` never overwrites existing files. Edit `wp-test-kit.config.mjs` (at least `host` and `admin`) and `tests/hooks.mjs`. If `host` isn't `localhost`, add it to `/etc/hosts` and set `WP_HOME`/`WP_SITEURL` in `.wp-env.json`'s `config`.

Then import production:

1. In UpdraftPlus, download the files of the newest backup (`backup_<date>_<site>_<id>-db.gz`, `-plugins.zip`, `-plugins2.zip`…, `-themes.zip`, `-uploads.zip`…, `-others.zip`).
2. Run:

   ```sh
   npm run env:import-updraft -- ~/Downloads   # or put them into env/data/updraft/ and leave out the folder
   npm run env:import-plugins -- ~/Downloads   # premium plugin zips that aren't in the backup (optional)
   npm run env:use                             # select the production versions; lists missing plugins
   npx wp-env start
   npm run env:reset-db
   npx playwright install chromium
   ```

`env:reset-db` imports the newest dump from `env/data/db/`. It anonymizes the data and creates the admin (`<admin>` / `password`). The `users` hook then creates the test users, and the `urls` hook writes `env/urls.json`.

### New project checklist

1. Install and run `init` (above). Edit `wp-test-kit.config.mjs` and `tests/hooks.mjs`: the `urls` hook picks the pages every test visits.
2. Import production and run `env:reset-db` (above).
3. Block theme, or content edited in the block editor: set `templates: true` in `tests/e2e/editor.spec.mjs` and give the pages in the `urls` hook their post `id` ([Block-editor check](#block-editor-check)). With the Classic Editor, leave it as it is or delete the spec.
4. Linting ([Linting](#linting)): `npx wp-test-kit init:lint`, check the prefix and text domain in `phpcs.xml.dist`, then `composer install` and `composer lint:baseline`. Without Composer on the host, run them in wp-env's container:

   ```sh
   npx wp-env run cli --env-cwd=wp-content/themes/<theme folder> composer install
   npx wp-env run cli --env-cwd=wp-content/themes/<theme folder> composer lint:baseline
   ```

5. First runs: `npm run test:smoke`, `npm run test:functional` and `npm run test:editor` should pass. Then record the layout with `npm run test:visual:baseline`. Add functional tests for the theme's own features as you go ([Writing tests](#writing-tests)).
6. Commit the config, `tests/`, the lint files and both baselines. `env/` and `.wp-env.override.json` stay out (`init` puts them into `.gitignore`).

From then on: `npm run check` after a code change ([Commands](#commands)), and the steps in [Before/after an update](#beforeafter-an-update) around updates.

## Folders

The theme's `env/` folder is gitignored. It holds everything that belongs to one site:

| Path | Contents |
|---|---|
| `env/data/db/` | Production database dumps (`.sql` or `.sql.gz`) |
| `env/data/uploads/` | Copy of production `wp-content/uploads` (mounted) |
| `env/data/languages/` | Translations (mounted; installed/updated on start) |
| `env/data/updraft/`, `env/data/plugins/` | Default folders for `env:import-updraft` and `env:import-plugins` |
| `env/mu-plugins/` | Mounted as `wp-content/mu-plugins`: the kit's mu-plugin plus the theme's own (`tests/mu-plugins/`). Rewritten on `env:use`, `env:sync` and every start |
| `env/active-versions.json` | The versions selected by `env:use` |
| `env/site-plugins.json` | Multisite: the plugins active on the imported site (written by `env:reset-db`) |
| `env/test-users.json` | The test users the `users` hook returned |
| `env/urls.json` | The pages the tests visit (`urls` hook plus `tests/fixtures.json`) |
| `env/auth/` | Saved logins of the admin and test users (reused for 12 hours while they still work) |
| `env/logs/debug.log` | PHP log of the site |
| `env/logs/requests/` | PHP messages per smoke-test page (requests sent with an `X-Test-Id` header) |
| `env/logs/mail/` | Mails the site "sent" during the last functional run, one JSON file each |
| `env/reports/` | Smoke-test reports (JSON and screenshots) |
| `env/a11y/` | Accessibility reports |
| `env/progress/` | Progress of running Playwright tests |
| `env/visual-baseline/` | Reference screenshots |

The plugin and theme store is shared by all projects: `~/.wp-test-kit/plugins/<slug>/<version>/` and `~/.wp-test-kit/themes/<slug>/<version>/`. You can set another location with `store` in the config or the `TK_STORE` environment variable. Free plugins and themes are downloaded from wordpress.org when they're needed. Premium plugins come from the UpdraftPlus backup or from `env:import-plugins`. You can also unpack them into the store yourself or drop the vendor zip in as `<slug>/<version>.zip`.

`tests/versions.json` lists what production runs:

```json
{
	"core": "6.9",
	"themes": { "storefront": "4.6.2" },
	"plugins": { "woocommerce": "10.4.0", "elementor-pro": "3.30.0" },
	"manual": [ "elementor-pro" ],
	"excluded": { "updraftplus": "Backups", "wp-rocket": "Page cache would hide changes" }
}
```

`manual` lists plugins that aren't on wordpress.org (or whose wordpress.org slug is a different plugin). `excluded` lists plugins that are never stored or loaded. `env:import-updraft` updates the plugin and theme versions from the backup, and `core` from the WordPress version in the database dump's header. It also warns when the dump's PHP version differs from `phpVersion` in `.wp-env.json`.

## Before/after an update

```sh
npm run env:use && npx wp-env start && npm run env:reset-db
npm run test:overrides
npm run test:functional
TK_LABEL=before npm run test:smoke
npm run test:visual:baseline

npm run env:use -- woocommerce=10.5.0     # one change at a time
npx wp-env start                          # runs the DB updates
npm run test:overrides
npm run test:functional                   # must still pass
npm run test:visual                       # npm run test:visual:report shows the diffs
TK_LABEL=woocommerce-10.5.0 npm run test:smoke
npm run test:compare                      # what's new since the "before" run
```

- `env:use` always starts from `tests/versions.json`, then applies the `slug=version` arguments. You can give several at once, and `core=6.9` sets the core version.
- `latest` picks the newest version: from wordpress.org for core, themes and free plugins, and from the store for `manual` plugins. `--latest` does that for everything; versions given next to it win. `--allow-missing` skips plugins that aren't in the store.
- To go back to the old versions, run `npm run env:reset-db` again: plugin updates migrate the database.
- Keep `env/urls.json` the same for both runs. Only `env:reset-db` and `env:urls` rewrite it.
- After a production update, update `tests/versions.json`.

## Commands

All commands are `wp-test-kit <command>`; `init` sets up npm scripts with the same names.

| Command | |
|---|---|
| `env:use [slug=version…] [--latest] [--allow-missing]` | Select versions and write `.wp-env.override.json` |
| `env:sync [--force]` | Copy the selected versions into wp-env's WordPress installs (done on every start); `--force` copies everything again, e.g. after editing files in the store |
| `env:after-start` | wp-env's `afterStart` hook: PHP settings, copy, activate the plugin set, DB updates |
| `env:import-updraft [folder \| file]` | Import an UpdraftPlus backup. Without a named set, each type (database, plugins, themes, uploads, others) comes from the newest set that has it, since UpdraftPlus often keeps uploads in their own set. Numbered and incremental parts are extracted on top of each other. Plugins and themes go into the store and update `tests/versions.json`. Uploads **replace** `env/data/uploads/` (from a multisite, only the chosen site's: see [Multisite](#multisite)). The database is copied to `env/data/db/`, and `env:reset-db` imports it. Encrypted backups aren't supported |
| `env:import-plugins [folder \| zip]` | Store premium plugin zips under the version in their plugin header, also from vendor packages that contain the plugin zip |
| `env:reset-db [dump]` | Import (from a multisite: the chosen site, as a single site), rename the table prefix to `wp_`, replace URLs (also JSON-escaped, in serialized objects and in generated CSS/JS files in uploads), anonymize, create the admin, activate the plugin set and compare it with the plugins active on production, run DB updates, then the hooks `afterReset`, `users` and `urls` |
| `env:users`, `env:urls` | Run the `users` / `urls` hook alone (after `env:users`, run `env:urls` too if pages depend on the users) |
| `test:functional [suite…\|changed[:base]\|list] [playwright args]` | Functional suites (see below) |
| `test:overrides` | Compare `@version` headers of template overrides with the selected plugin version's templates; exit code 1 when one is outdated |
| `test:a11y [--site name] [--baseline] …` | Lighthouse accessibility audits (see [Accessibility test](#accessibility-test)) |
| `init:lint` | Set up PHP linting (see [Linting](#linting)) |
| `check [base branch]` | After a code change: `composer lint` (if `composer.json` has a `lint` script; Composer on the host, or in wp-env's cli container when it isn't installed), then the PHP tests in `check.php`, then `test:functional changed[:base]` (if there are suites). Exit code 1 when any of them fails |
| `test:compare [before after]` | Compare the two newest smoke reports: new PHP messages, console errors, failed requests, status and redirect changes. Exit code 1 when something is new |

Smoke, visual and editor tests run with Playwright directly (`playwright test -c tests/playwright.config.mjs`, `… -c tests/playwright.visual.config.mjs [--update-snapshots=all]`, `… -c tests/playwright.editor.config.mjs`).

## Configuration

`wp-test-kit.config.mjs` in the theme root. Every field is optional. The file must not import `@stevygee/wp-test-kit`, because the kit imports it; put code that needs the kit into the hooks module.

| Field | Default | |
|---|---|---|
| `host` | `localhost` | Site host; the URL is `http://<host>:8888` (`:8889` with `TK_WP_ENV=tests`) |
| `admin` | `test-admin` | Login of the local admin (password `password`) |
| `site` | main site | Multisite backups: the site to import, as blog ID (`2`) or domain (`'example.org'`) ([Multisite](#multisite)) |
| `slug` | folder name | The theme's folder name in WordPress |
| `testsDir` | `tests` | |
| `versions`, `fixtures`, `muPlugins`, `hooks` | `tests/versions.json`, `tests/fixtures.json`, `tests/mu-plugins`, `tests/hooks.mjs` | |
| `store` | `~/.wp-test-kit` | Plugin and theme store |
| `wpConfig` | `{}` | Extra `wp-config.php` constants for `.wp-env.override.json` |
| `locale`, `timezoneId` | browser default | Playwright `use` options |
| `criticalErrorTexts` | `[]` | The site language's "critical error" text (English is always checked) |
| `hideSelectors` | `[]` | Elements hidden in every browser test (cookie dialogs) |
| `blockAjaxActions` | `[]` | `admin-ajax.php` actions the browser never sends (slow tracking calls) |
| `overrides` | `{ woocommerce: [ 'woocommerce', 'templates' ] }` | `{ '<folder in theme>': [ '<plugin slug>', '<template folder in plugin>' ] }` for `test:overrides` |
| `functional.suites` | `{}` | `{ name: { description, specs: [ 'cart', 'mutating/order' ] } }`, spec names relative to `functional.dir` without `.spec.mjs` |
| `functional.rules` | `[]` | `[ { match: RegExp, suites: [ … ] \| ( match ) => [ … ], hint?: 'visual' \| 'smoke' } ]`: changed file → suites, first match wins |
| `functional.groups` | `{}` | `{ projectName: [ specs ] }`: specs that change the database |
| `check.php` | `[]` | Plain PHP tests that `check` runs, e.g. `[ 'tests/php/prices-test.php' ]` (paths relative to the theme). They run without WordPress, in wp-env's cli container (PHP version from `.wp-env.json`), or with the host's PHP when wp-env isn't running. A test fails with an exit code other than 0 |
| `a11y.sites` | `{}` | Other sites for `test:a11y`: `{ name: 'https://…' }` or `{ name: { url, auth: 'PREFIX' } }` ([Accessibility test](#accessibility-test)) |
| `a11y.postTypes` | `[ 'posts' ]` | REST names of the post types of which `test:a11y` tests the newest entry, besides all pages |
| `a11y.baseline` | `tests/lighthouse-a11y.baseline.json` | Known accessibility issues |
| `functional.dir`, `functional.config` | `tests/e2e/functional`, `tests/playwright.functional.config.mjs` | |

### Hooks

`tests/hooks.mjs` can export:

- `users( { password } )`: create test users after `env:reset-db` and return `[ { login, … } ]`. Each user can bring its own `password`. Extra fields (group, ID…) are kept for the tests (`testUser( { group: 'customer' } )`).
- `urls()`: return the pages to visit, `[ { name, path, id?, user? } ]`. `id` is the post whose content the page shows; the block-editor check opens it. Pages with a `user` are opened logged in as that user. Pick pages by rule, not by ID, so they still work with a newer database copy. Without this hook, only the home page is visited.
- `afterReset( { productionUrl, localUrl, productionHost, localHost } )`: anything a local copy needs after the import.
- `afterUpdates()`: runs after the DB updates, on every start and after `env:reset-db`.

PHP is easiest in files, for example `tests/php/discover-urls.php` run with `wpEvalFile( 'tests/php/discover-urls.php', [ args ] )` and read with `parseJsonOutput()`.

### Built-in plugin handling

When these plugins are in the plugin set, the kit takes care of them:

- **WooCommerce**: `wp wc update` after updates, test users' carts emptied before functional runs, order data anonymized.
- **Elementor**: `wp elementor update db` and `flush-css` after updates.
- **Borlabs Cookie**: cookie domain set to the local host, config cache rebuilt, dialog hidden in tests.
- **Discount Rules (Easy WooCommerce Discounts Pro)**: its tracking AJAX call is blocked.

## Writing tests

```js
import { expect, test, sitePage, authFile, testUser, waitForMail, mailText, now } from '@stevygee/wp-test-kit/playwright';
import { ADMIN, sql, wp, wpEval, wpEvalFile } from '@stevygee/wp-test-kit';
```

- **Import `test` and `expect` from the kit**, not from `@playwright/test`. The fixture sends every browser request except the site's own to a proxy that doesn't exist, because a copy of production still has production's analytics, ads and payment scripts. Any request to another host that gets an answer fails the test. Configs with `metadata: { images: false }` (the functional default) load no images.
- **Logged-in tests**: `test.use( { storageState: authFile( ADMIN.login ) } )` or `authFile( testUser( { group: 'customer' } ).login )`. Logins are refreshed at the start of a run when needed, because a wp-env restart gives WordPress new salts.
- **Mail**: nothing is sent. The kit's mu-plugin writes each mail to `env/logs/mail/` as `{ to, subject, message, headers, attachments, time }` (attachments as `[ { name, size, type } ]`; the files themselves aren't kept). `waitForMail( { to, since: now(), subject: /Order/ } )` returns the mail, and `mailText( html )` gives its visible text.
- **Database-changing tests** go into a `mutating/` folder and into a group in `functional.groups`. The global setup fails until they're in one. They run after the read-only tests, on desktop, one test at a time per group, with the groups side by side, so two groups must not change what the other uses. Each test puts back what it changed in `afterEach`/`afterAll`, also when it fails.
- **Expected values** should come from the database (computed in PHP), never hard-coded names, prices or counts, so the tests keep working with a newer production copy. Skip with a clear message when the database has no matching data.
- **Speed**: page loads take most of the time, so visit each page as few times as possible. Make checks on the same page steps of one test (`test.step()` with `expect.soft()`), and put checks that change the page last. To see where the time goes, add `--reporter=list,./node_modules/@stevygee/wp-test-kit/src/playwright/step-reporter.mjs`.

Playwright configs: `defineSmokeConfig()`, `defineFunctionalConfig()`, `defineVisualConfig( { stylePath } )` and `defineEditorConfig()` take overrides. `use` and `expect` are merged one level deep, and a `globalSetup` runs after the kit's own. Projects are `desktop` (1440×900 Chrome) and `mobile` (Pixel 7), plus one per functional group.

The name of the config file is the name of the suite: `playwright.sweep.config.mjs` is `sweep` and writes to `env/visual-results-sweep/` and `env/visual-report-sweep/` (or, with the other `define…Config()` functions, to `env/test-results-sweep/`). `playwright.config.mjs` is `smoke`, and the only suite that writes a smoke report and empties the request logs. Visual suites share the baseline folder, so give their screenshots different names.

### Running several suites

Start as many suites as you like, also in several projects: they wait for each other and say what they are waiting for.

- At most two run at the same time, because they share the computer. `TK_PARALLEL` changes the number.
- The same suite of the same project never runs twice at once.
- Visual baselines (`--update-snapshots`), `test:a11y` and the commands that change the database or the environment (all `env:*` except `env:import-plugins`) run alone.
- They start in the order they were called.
- `--list`, `--ui` and the VS Code extension don't wait.

Each run leaves a ticket in `~/.wp-test-kit/running/`. Tickets of runs that crashed are ignored. The kit can't see other programs: don't build the theme or change the database by hand while tests run. `npx wp-env start` waits for running tests, too, in its last step (`env:after-start`), but wp-env doesn't show the message.

Every run writes its progress to `env/progress/<process id>.json` once a second, so other tools can show it: `{ label, done, total, failed, secondsLeft, updatedAt, isFinished }` (`label` is the config's name, e.g. `visual`; `secondsLeft` is an estimate or `null`). `--reporter` and the `reporter` override replace this reporter; to keep it, add `@stevygee/wp-test-kit/progress-reporter`.

## Block-editor check

For block themes and sites that edit content in the block editor: after a WordPress or plugin update, blocks whose saved markup no longer matches what the block produces show "This block contains unexpected or invalid content", and blocks of a removed plugin show up as unsupported. Neither shows on the front end. `tests/e2e/editor.spec.mjs` (run with `npm run test:editor`):

```js
import { defineEditorTests } from '@stevygee/wp-test-kit/playwright';
defineEditorTests( { templates: true } );
```

It opens each page with an `id` in `env/urls.json` in the editor as the admin, and with `templates: true` every block template and template part of the active theme in the site editor. A test fails on invalid blocks (with the editor's reason, e.g. "Expected tag name h3, instead saw h2"), unregistered block types and JavaScript errors in the editor. Options: `pages` (names in `env/urls.json`; default all with an `id`), `posts` (more post IDs), `templates`, `ignoreConsole` (RegExps of console errors to ignore). Errors from the blocked requests to other hosts are always ignored. With the Classic Editor plugin, posts don't open in the block editor and the test says so.

## Accessibility test

```sh
npm install --save-dev lighthouse        # optional peer dependency, needs Node 22.19+
npm run test:a11y                        # the local site
npm run test:a11y -- --site staging      # a site from a11y.sites
npm run test:a11y -- --filter contact --device mobile
```

Runs Lighthouse's accessibility audits on all published pages plus the newest entry of each post type in `a11y.postTypes`, on mobile and desktop. The pages come from the site's REST API, so nothing needs to be installed there, and wp-env isn't needed for other sites. The report in `env/a11y/<site>-<date>/index.html` has the score per page and the issues grouped by rule and element, so that an issue in the header is listed once. `--limit <n>` tests only the first pages, `--workers <n>` sets the number of parallel audits (default: up to 6, depending on the CPU cores).

- **Exit code**: 1 when a page couldn't be tested. Low scores don't fail the test.
- **Baseline**: `--update-baseline` writes the issues found (rule and element selector) to `a11y.baseline`. With `--baseline`, issues that aren't in it fail the test and are marked "New" in the report.
- **Sites with HTTP basic auth**: `{ url: 'https://staging.example.org', auth: 'STAGING_AUTH' }` reads the login from the environment variables `STAGING_AUTH_USER` and `STAGING_AUTH_PASSWORD`. It is sent only to that site and isn't in the report.
- **Cookie dialogs** are shown and tested: unlike in the other browser tests, Chrome doesn't identify itself as automated, and `hideSelectors` doesn't apply.
- **Other hosts** are blocked on the local site only.
- **CI**: Chrome comes from Playwright (`npx playwright install chromium`), or set `CHROME_PATH` to an installed Chrome or Chromium. For example, in GitLab CI:

  ```yaml
  test:a11y:
    image: node:22
    variables:
      CHROME_PATH: /usr/bin/chromium
    before_script:
      - apt-get update -qq && apt-get install -y -qq --no-install-recommends chromium
    script:
      - npm ci
      - npm run test:a11y -- --site staging --baseline
    artifacts:
      when: always
      paths: [ env/a11y/ ]
  ```

Lighthouse finds only part of all accessibility problems. Check with keyboard and screen reader too.

## Linting

```sh
npx wp-test-kit init:lint
composer install
composer lint:baseline   # record the findings in today's code
composer lint            # passes; new code is checked in full
```

`init:lint` adds Composer dev dependencies (PHPCS with the WordPress Coding Standards, WordPress-Extra; PHPStan level 5 with WordPress types; WooCommerce stubs when WooCommerce is in `tests/versions.json`), `phpcs.xml.dist`, `phpstan.neon.dist`, an empty PHPStan baseline, the caches in `.gitignore`, and the npm scripts `lint` and `check`. It fills in the prefix (the folder name, `-` → `_`), the text domain (`Text Domain` in `style.css`) and the PHP version (`phpVersion` in `.wp-env.json`); check those in the two files. It never overwrites a file.

The baselines (`phpcs.baseline.xml`, `phpstan-baseline.neon`) hold the findings that were there when linting started, so `composer lint` passes and fails only on new ones. Fix old findings over time and run `composer lint:baseline` again to shrink them; `composer fix` corrects formatting automatically (check the diff). Typical project settings:

- Template overrides (copies of plugin templates) fire the plugin's hooks and use the template loader's variables: exclude them from `WordPress.NamingConventions.PrefixAllGlobals` and ignore PHPStan's `variable.undefined` there.
- Plugin functions and classes the theme calls: a stubs package (`scanFiles`), a small stub file of the classes the theme extends (PHPStan can't ignore "extends unknown class"), or an `ignoreErrors` entry with the reason.
- Strings reused from a plugin's text domain: add that domain to `WordPress.WP.I18n`'s `text_domain`.

## Multisite

A backup of a multisite network holds all its sites. The kit imports one of them as a single site: set `site` in the config (blog ID or domain; default the main site), and `host` and `WP_HOME`/`WP_SITEURL` to the local host for that site. UpdraftPlus lists the network's sites in the dump's header, and the kit reads them from there.

- `env:import-updraft` takes only that site's uploads: `uploads/sites/<id>/` for a site other than the main site, the uploads without `sites/` for the main site.
- `env:reset-db` leaves the other sites' tables out while unpacking. After the import it:
  - copies the network settings (`sitemeta`) the site has no option for into its options (a single site reads `get_site_option()` from there), except the ones only a network uses;
  - drops the other sites' roles and settings in `usermeta`, and deletes users with no role on the site and no posts there;
  - drops the network tables (`blogs`, `site`, `sitemeta`…), the other sites' tables and, for a site other than the main site, the main site's tables that the site has its own of (tables of network plugins stay);
  - renames the site's tables (`wp_2_posts` → `wp_posts`) and prefixed options (`wp_2_user_roles`), and replaces its uploads URL (`…/wp-content/uploads/sites/2`) with the local `/wp-content/uploads` before the site's own URL.
- Sites in a network use different plugins: list the plugins of every site you test in `tests/versions.json`. `env:reset-db` writes the plugins active on the imported site (its own plus the network-activated ones) to `env/site-plugins.json`, and only those are activated, also on every start. Plugins active there but missing from `tests/versions.json` are listed.
- To switch sites, change `site`, `host` and `WP_HOME`/`WP_SITEURL`, run `npx wp-env start`, and `env:import-updraft` again if you have uploads, then `env:reset-db`. `env/` holds one site at a time (uploads, logins, reports, visual baseline).

## Safety of the local copy

`env:reset-db` anonymizes users, orders, addresses and comment e-mails. It also deletes sessions, API keys, mail and security logs, cancels pending Action Scheduler jobs and deletes transients. The kit's settings in `.wp-env.override.json` and its mu-plugin:

- block outgoing HTTP from PHP except wordpress.org (`WP_HTTP_BLOCK_EXTERNAL`), because the database contains live API keys
- turn off mail (each mail is written to `env/logs/mail/` instead), WP-Cron and the Action Scheduler runner
- raise PHP's memory limit to 1 GB (production plugin sets need it in the CLI container)

Plugins under `excluded` are never loaded. Put caching, security, backup, mail and ERP/sync plugins there.

## Speed

- wp-env's default opcache holds 4,000 files, and WordPress plus a large plugin set has about 50,000. The afterStart hook raises the limits in both web server containers: pages took about 0.65 s instead of 1.2 s.
- WP-CLI runs with `docker exec` instead of `wp-env run` (≈7 s per call), with PHP's file cache in the container: ≈1 s per call instead of ≈3 s.
- Plugins and themes aren't mounted. They're copied (APFS clones: instant, no disk space) into wp-env's WordPress installs, and only versions that changed are copied. Uploads, translations, mu-plugins and the theme stay mounted.
- A plugin or theme that `.wp-env.json` mounts itself (`"plugins": [ "../my-plugin" ]`, a git or zip source, or `mappings`), e.g. one you develop next to the theme, isn't copied: the mounted version runs. Keep it in `tests/versions.json` so it's activated; `env:use` still wants its production version in the store (or `--allow-missing`).
- Most of a page's time is the site's own AJAX requests after load, which the tests wait for. Routing files through Playwright to cache them made pages slower.

## Environment variables

| Variable | |
|---|---|
| `TK_LABEL` | Name of the smoke report (`TK_LABEL=before npm run test:smoke`) |
| `TK_FRESH=1` | Log in again (and let the project recompute cached expected values) |
| `TK_WP_ENV=tests` | Use wp-env's tests site (port 8889) instead of the development site (see below) |
| `TK_BASE_URL` | Another site URL |
| `TK_STORE` | Another store folder |
| `TK_PARALLEL` | How many suites run at the same time (default 2, see [Running several suites](#running-several-suites)) |
| `CHROME_PATH` | `test:a11y`: the Chrome or Chromium to use instead of Playwright's |

**wp-env's tests site** (port 8889) runs next to the development site because wp-env always starts both, but no test or script uses it. It has its own database. On each start it gets the PHP settings and the selected plugin and theme versions, but the plugin set isn't activated and the DB updates don't run, so its database falls behind. It shares `env/data/uploads/`, `env/data/languages/` and `env/mu-plugins/` with the development site: generated files (Elementor's CSS, caches) and uploads one site writes or deletes change the other too. Use it as scratch space only (e.g. trying a theme or setting without touching the development database: export its database first, import it again afterwards), never to compare plugin sets.

## Troubleshooting

- **Pages without styles, requests to `uploads/elementor/css/` answered with 404**: Elementor's generated CSS is missing. Run `npx wp-test-kit env:after-start`, which flushes it so Elementor generates it again.
- **Every admin page shows "Database update required"**: run `wp core update-db` on that site, or `env:reset-db`. Seen on wp-env's tests site (`TK_WP_ENV=tests`).

## Development

See `CLAUDE.md`, `docs/architecture.md` (module map, design decisions) and `docs/known-issues.md` (limitations). Changes are listed in `CHANGELOG.md`.

## License

MIT
