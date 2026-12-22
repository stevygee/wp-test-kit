// The project's own @playwright/test. Imported from the project's
// node_modules, not resolved from this package: Playwright refuses to run with
// two copies, and a linked package (npm link, file:) would resolve its own.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../config.mjs';

const pkg = createRequire( join( ROOT, 'package.json' ) ).resolve( '@playwright/test/package.json' );
const playwright = await import( pathToFileURL( join( dirname( pkg ), 'index.mjs' ) ).href );

export const { test: baseTest, expect, chromium, defineConfig, devices, request } = playwright;
