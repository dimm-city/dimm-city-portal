import { test, expect } from './helpers/fixtures.js';
import { createSession, diceButtonChanges, inApp, joinSession, recordDiceButtons, state, toasts } from './helpers/portal.js';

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

test('a tab that reloads while dice are rolling lists the roll only when the others see it', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await inApp(host, ({ m }) => {
		window.__at = 0;
		m.socket.on('diceRollResult', (r) => (window.__at = r.at));
	});

	// Ari's page reloads and loads fully, but its connection to the hub is held until the roll exists:
	// how long a page takes to load is then no part of the test.
	let hold = true;
	const stalled = [];
	await ari.route('**/portal-hub/**', (route) => (hold ? stalled.push(route) : route.continue()));
	await ari.reload();
	await inApp(host, ({ m }) => m.socket.emit('requestDiceRoll', { expression: '1d20' }));
	await expect.poll(() => host.evaluate(() => window.__at)).toBeGreaterThan(0);
	const at = await host.evaluate(() => window.__at);
	hold = false;
	for (const route of stalled) await route.continue();
	await expect.poll(async () => (await state(ari)).inSession).toBe(true);
	await inApp(ari, ({ m }) => {
		window.__listedAt = 0;
		m.diceRolls.subscribe((list) => {
			if (list.length && !window.__listedAt) window.__listedAt = Date.now();
		});
	});

	// Not listed while it is younger than the reveal time, listed within about a second after it.
	expect(Date.now() - at).toBeLessThan(6000);
	expect((await state(ari)).diceRolls).toEqual([]);
	await expect.poll(() => ari.evaluate(() => window.__listedAt), { timeout: 15_000 }).toBeGreaterThan(0);
	const held = (await ari.evaluate(() => window.__listedAt)) - at;
	expect(held).toBeGreaterThanOrEqual(5900);
	expect(held).toBeLessThanOrEqual(7000);
	expect((await state(ari)).diceRolls[0].playerName).toBe('Dana');
});

test('a reconnect while a roll is rolling keeps the recent-rolls list newest first', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await inApp(ari, ({ m }) => {
		window.__rolls = 0;
		window.__joined = 0;
		m.socket.on('diceRollResult', () => window.__rolls++);
		m.socket.on('sessionJoined', () => window.__joined++);
	});

	// An older roll, listed everywhere.
	await inApp(ari, ({ m }) => m.socket.emit('requestDiceRoll', { expression: '2d20' }));
	for (const page of [host, ari]) {
		await expect.poll(async () => (await state(page)).diceRolls.length, { timeout: 15_000 }).toBe(1);
	}

	// The host rolls and Ari's page receives it, then its connection drops and it rejoins while the dice roll.
	await inApp(host, ({ m }) => m.socket.emit('requestDiceRoll', { expression: '1d20' }));
	await expect.poll(() => ari.evaluate(() => window.__rolls)).toBe(2);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(() => ari.evaluate(() => window.__joined)).toBe(1);

	const names = async (page) => (await state(page)).diceRolls.map((r) => r.playerName);
	for (const page of [host, ari]) await expect.poll(async () => (await names(page)).length, { timeout: 15_000 }).toBe(2);
	await expect.poll(() => names(ari)).toEqual(['Dana', 'Ari']);
	expect(await names(host)).toEqual(['Dana', 'Ari']);
});

test('a roll this page already lists stays listed across a rejoin inside the reveal time', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	// Without the 3D roller a roll is shown at once, so the rejoin below comes long before the reveal time is up.
	await ari.evaluate(async () => (await import(/* @vite-ignore */ '/src/lib/components/DiceStore.js')).roller.set(undefined));
	await inApp(ari, ({ m }) => {
		window.__joined = null;
		window.__at = 0;
		window.__lists = [];
		m.socket.on('diceRollResult', (r) => (window.__at = r.at));
		m.socket.on('sessionJoined', (p) => (window.__joined = p.now));
		m.diceRolls.subscribe((list) => window.__lists.push(list.length));
	});

	await inApp(host, ({ m }) => m.socket.emit('requestDiceRoll', { expression: '1d20' }));
	await expect.poll(async () => (await state(ari)).diceRolls.length, { timeout: 15_000 }).toBe(1);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(() => ari.evaluate(() => window.__joined)).not.toBeNull();
	await ari.waitForTimeout(7000);

	// The rejoin was inside the reveal time of the roll, and the page's list never went back to empty.
	const seen = await ari.evaluate(() => ({ age: window.__joined - window.__at, lists: window.__lists }));
	expect(seen.age).toBeLessThan(6000);
	expect(seen.lists.slice(seen.lists.indexOf(1))).not.toContain(0);
	expect((await state(ari)).diceRolls).toHaveLength(1);
});
