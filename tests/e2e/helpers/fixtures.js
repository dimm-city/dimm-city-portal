import { test as base, expect } from '@playwright/test';
import { dimmCityDice } from '../../../src/lib/server/PortalServer.js';
import { startApp } from './server.js';

export { APP_ORIGIN } from './server.js';

export { expect };

/** Collects every toast into window.__toasts, so a test can read what was shown and in what order. */
function collectToasts() {
	window.__toasts = [];
	const seen = new WeakSet();
	const scan = () => {
		for (const n of document.querySelectorAll('[class*="toastMsg"]')) {
			if (seen.has(n)) continue;
			seen.add(n);
			const text = n.textContent.trim();
			if (text) window.__toasts.push(text);
		}
	};
	new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true });
}

/**
 * `test` for the end-to-end suite.
 * - `hubOptions`: what the spec file passes to `createPortalServer` (`test.use({ hubOptions })`).
 *   The default is what the real servers use.
 * - `publicHubUrl`: true gives the page `hubUrl` = the app's 127.0.0.1 origin, as a deployment with
 *   PUBLIC_PORTAL_HUB_URL set has; a page opened as `localhost` then reaches the hub cross-origin.
 * - `app`: the app on a free port, one per worker and per set of options. `{ url, hub }`.
 * - `participant(name)`: a new browser context (its own storage) with one page. Confirm dialogs
 *   are accepted, toasts are collected, and the test fails if any page raised an error.
 */
export const test = base.extend({
	hubOptions: [{ diceRules: dimmCityDice }, { option: true, scope: 'worker' }],
	publicHubUrl: [false, { option: true, scope: 'worker' }],
	app: [
		async ({ hubOptions, publicHubUrl }, use) => {
			const app = await startApp(hubOptions, undefined, publicHubUrl);
			await use(app);
			await app.close();
		},
		{ scope: 'worker' }
	],
	participant: async ({ browser }, use) => {
		const errors = [];
		const contexts = [];
		/** @param {string} name @param {{ viewport?: { width: number, height: number } }} [options] */
		const make = async (name, options = {}) => {
			const context = await browser.newContext({ viewport: { width: 1100, height: 750 }, ...options });
			contexts.push(context);
			await context.addInitScript(collectToasts);
			context.on('page', (p) => {
				p.on('pageerror', (e) => errors.push(`${name}: ${e.message.split('\n')[0]}`));
				p.on('dialog', (d) => d.accept());
			});
			return context.newPage();
		};
		await use(make);
		for (const context of contexts) await context.close();
		expect(errors, 'page errors').toEqual([]);
	}
});
