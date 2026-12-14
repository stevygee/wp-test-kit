# Changelog

All notable changes to `@stevygee/wp-test-kit`. Versions follow [semver](https://semver.org/); while 0.x, minor versions may break the config, hooks, exports or command names (with a migration note here).

## Unreleased

## 0.1.0

First version.

- Commands: `init`, `env:use`, `env:sync`, `env:after-start`, `env:import-updraft`, `env:import-plugins`, `env:reset-db`, `env:users`, `env:urls`, `test:functional`, `test:overrides`, `test:compare`.
- Plugin and theme store shared by all projects in `~/.wp-test-kit/` (`store` / `TK_STORE`).
- Configuration in `wp-test-kit.config.mjs`; hooks `users`, `urls`, `afterReset`, `afterUpdates` in `tests/hooks.mjs`.
- Playwright: `test` / `expect` fixture with requests to other hosts blocked, `defineSmokeConfig`, `defineFunctionalConfig` (groups of data-changing specs), `defineVisualConfig`, `defineSmokeTests`, logins, mail capture, step reporter.
- Built-in handling of WooCommerce, Elementor, Borlabs Cookie and Discount Rules.

