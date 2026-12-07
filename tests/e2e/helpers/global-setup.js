import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { SHARED_CACHE, startApp } from './server.js';
import { editorSelector } from './selectors.js';

/**
 * Vite optimises dependencies the first time it sees them, and reloads the page when it finds
 * more later. Tests run with a cold cache in CI, so do that once here, before any test starts:
 * open a session and roll, so every dependency is discovered.
 */
export default async function globalSetup() {
	execFileSync('npx', ['svelte-kit', 'sync'], { stdio: 'ignore' });
	const app = await startApp(undefined, SHARED_CACHE);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(app.url);
		await page.getByLabel('Your Name').fill('Warm');
		await page.getByLabel('Portal Name').fill('Warm up');
		await page.getByRole('button', { name: 'Create', exact: true }).click();
		await page.locator(editorSelector).waitFor();
		await page.getByRole('button', { name: 'Roll Dice', exact: true }).click();
		await page.getByRole('button', { name: '1d20', exact: true }).click();
		// The 3D roller is loaded on the first roll; wait for the roll to be shown.
		await page.locator('[class*="toastMsg"]', { hasText: 'rolled' }).waitFor({ timeout: 30_000 });
		await page.waitForLoadState('networkidle');
	} finally {
		await browser.close();
		await app.close();
	}
}
