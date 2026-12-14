import { test as base, expect } from '@playwright/test';
import { dimmCityDice } from '../../../src/lib/server/PortalServer.js';
import { startApp } from './server.js';

export { APP_ORIGIN } from './server.js';

export { expect };

/** Collects every toast into window.__toasts, so a test can read what was shown and in what order. */
function collectToasts() {
	window.__toasts = [];
	const seen = new Set();
	// The queue, not the screen: the library shows three toasts at a time and holds the rest until they leave.
	const push = (id, message) => {
		if (seen.has(id)) return;
		seen.add(id);
		const text = String(message).trim();
		if (text) window.__toasts.push(text);
	};
	let queue; // the dev server serves the module; the built app does not, and is read from the screen
	const scan = async () => {
		try {
			if (queue === undefined) queue = (await import(/* @vite-ignore */ '/src/lib/components/toast.js')).toasts;
			for (const item of queue.items) push(`q${item.id}`, item.message);
		} catch {
			queue = null;
			for (const n of document.querySelectorAll('.dcg-toast__text')) {
				if (seen.has(n)) continue;
				seen.add(n);
				// A warning's or an error's hidden tone word ("Warning: ") is not part of the message
				const text = n.textContent.replace(/^\s*(Warning|Error): /, '').trim();
				if (text) window.__toasts.push(text);
			}
		}
	};
	// A test reads them through `toasts()`, which scans first, so a toast just pushed is in
	window.__scanToasts = scan;
	setInterval(scan, 100);
}

/**
 * Answers the Portal's own yes-or-no questions the way `window.__confirmAnswer` says, and records each
 * question's text in `window.__confirms`. The default answer is yes, so a test that is not about a
 * question presses through it. 'ask' leaves the dialog for the test to look at and answer.
 */
function answerQuestions() {
	window.__confirms = [];
	window.__confirmAnswer = window.__manualConfirm ? 'ask' : 'yes';
	const seen = new WeakSet();
	const scan = () => {
		for (const text of document.querySelectorAll('.dcg-confirm__message')) {
			if (seen.has(text)) continue;
			seen.add(text);
			window.__confirms.push(text.textContent);
			const buttons = text.closest('dialog')?.querySelectorAll('.dcg-dialog__footer button');
			const answer = window.__confirmAnswer;
			if (buttons && answer !== 'ask') setTimeout(() => buttons[answer === 'yes' ? buttons.length - 1 : 0].click(), 0);
		}
	};
	new MutationObserver(scan).observe(document, { childList: true, subtree: true });
}

/**
 * `test` for the end-to-end suite.
 * - `hubOptions`: what the spec file passes to `createPortalServer` (`test.use({ hubOptions })`).
 *   The default is what the real servers use.
 * - `publicHubUrl`: true gives the page `hubUrl` = the app's 127.0.0.1 origin, as a deployment with
 *   PUBLIC_PORTAL_HUB_URL set has; a page opened as `localhost` then reaches the hub cross-origin.
 * - `app`: the app on a free port, one per worker and per set of options. `{ url, hub }`.
 * - `participant(name)`: a new browser context (its own storage) with one page. The Portal's questions
 *   are answered yes (`manualConfirm: true` leaves them to the test), toasts are collected, and the test
 *   fails if any page raised an error or opened a native dialog.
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
		/** @param {string} name @param {{ viewport?: { width: number, height: number }, manualConfirm?: boolean }} [options] */
		const make = async (name, { manualConfirm = false, ...options } = {}) => {
			const context = await browser.newContext({ viewport: { width: 1100, height: 750 }, ...options });
			contexts.push(context);
			await context.addInitScript(collectToasts);
			if (manualConfirm) await context.addInitScript(() => (window.__manualConfirm = true));
			await context.addInitScript(answerQuestions);
			context.on('page', (p) => {
				p.on('pageerror', (e) => errors.push(`${name}: ${e.message.split('\n')[0]}`));
				p.on('dialog', (d) => {
					errors.push(`${name}: a native ${d.type()} dialog opened: ${d.message()}`);
					d.dismiss();
				});
			});
			return context.newPage();
		};
		await use(make);
		for (const context of contexts) await context.close();
		expect(errors, 'page errors').toEqual([]);
	}
});
