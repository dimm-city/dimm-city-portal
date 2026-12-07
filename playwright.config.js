import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: 'tests/e2e',
	globalSetup: './tests/e2e/helpers/global-setup.js',
	retries: 0,
	timeout: 90_000,
	expect: { timeout: 10_000 },
	reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
	use: { trace: 'off', viewport: { width: 1100, height: 750 } },
	projects: [
		{ name: 'dev', testMatch: '*.spec.js', testIgnore: 'production.spec.js' },
		// Builds the app and runs the real server. After the dev project: both write under .svelte-kit.
		{ name: 'production', testMatch: 'production.spec.js', dependencies: ['dev'] }
	]
});
