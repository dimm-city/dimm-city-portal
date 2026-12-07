import { test, expect } from './helpers/fixtures.js';
import { createSession, diceButtonChanges, joinSession, recordDiceButtons, toasts } from './helpers/portal.js';

const OUTCOMES = 'Triumph|Success|Hard Choice|Failure|Catastrophe';

test('a roll gives one toast per client naming the roller, and own buttons are disabled meanwhile', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const bo = await participant('bo');
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');

	// The menu's buttons exist in the page once the menu has been opened.
	for (const page of [ari, bo]) {
		await page.getByRole('button', { name: 'Roll Dice', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Lucid', exact: true })).toBeVisible();
		await recordDiceButtons(page);
	}
	await ari.getByRole('button', { name: 'Lucid', exact: true }).click();

	// A roll is shown when the dice settle, or after 6 seconds when they cannot; on a busy
	// machine that takes longer.
	const shape = new RegExp(`^Ari rolled Lucid(?: \\(.*?\\))?: (${OUTCOMES}) \\(\\d+\\), kept \\d+ of \\d+, \\d+\\.`);
	const rolled = async (page) => (await toasts(page)).filter((t) => /rolled/.test(t));
	for (const page of [host, ari, bo]) {
		await expect.poll(async () => (await rolled(page)).length, { timeout: 45_000 }).toBeGreaterThan(0);
	}
	// Showing something twice would come later than the first showing: look again after a wait.
	await ari.waitForTimeout(4000);
	for (const page of [host, ari, bo]) {
		const shown = await rolled(page);
		expect(shown).toHaveLength(1);
		expect(shown[0]).toMatch(shape);
	}

	// Ari's own buttons were disabled for the roll and are free again. Bo's never were.
	const changes = await diceButtonChanges(ari);
	expect(changes.some((c) => c.label === 'Lucid' && c.disabled)).toBe(true);
	expect(changes.at(-1).disabled).toBe(false);
	expect(await diceButtonChanges(bo)).toEqual([]);

	// The roll is in the recent list.
	await expect(bo.getByRole('list', { name: 'Recent rolls' })).toContainText('Ari');
	await expect(bo.getByRole('list', { name: 'Recent rolls' })).toContainText('Lucid');
});
