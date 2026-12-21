import os from 'node:os';
import { defineConfig } from '@playwright/test';

// The specs are in a folder for each area (tests/e2e/<area>/), the same areas as the hub's tests, so
// `npx playwright test auth/` (or `npm run test:e2e -- auth/`) runs one area. docs/testing.md lists them.
// Most of a test's time is spent waiting for the app's own timers, not on the CPU, so the tests of a file
// are spread over the workers too (`fullyParallel`), and there are as many workers as cores.
// `PW_WORKERS` sets another number.
export default defineConfig({
	testDir: 'tests/e2e',
	globalSetup: './tests/e2e/helpers/global-setup.js',
	retries: 0,
	timeout: 90_000,
	expect: { timeout: 10_000 },
	workers: Number(process.env.PW_WORKERS) || Math.max(2, os.availableParallelism()),
	reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
	use: { trace: 'off', viewport: { width: 1100, height: 750 } },
	projects: [
		{ name: 'dev', testMatch: '**/*.spec.js', testIgnore: '**/production.spec.js', fullyParallel: true },
		// Builds the app once and runs the real server, so its tests stay in one worker. After the dev project:
		// both write under .svelte-kit. `npm run test:e2e:production` runs it alone.
		{ name: 'production', testMatch: '**/production.spec.js', dependencies: ['dev'] }
	]
});
