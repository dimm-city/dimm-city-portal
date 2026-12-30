import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { io as connectClient } from 'socket.io-client';
import { test, expect } from '../helpers/fixtures.js';
import {
	createSession,
	diceButtonChanges,
	drawStroke,
	expectSameCanvas,
	inApp,
	joinSession,
	joinWithoutToken,
	openPanel,
	recordDiceButtons,
	state,
	toasts
} from '../helpers/portal.js';

const OUTCOMES = 'Triumph|Success|Hard Choice|Failure|Catastrophe';

/**
 * Set the hub's clock (it runs in this process) back to `at`, the time of a roll, and let it tick on from there until the
 * returned function is called. A page that rejoins is told the hub's time and holds a roll back for what is left of
 * its reveal time; how long the machine took to get from the roll to the rejoin is then no part of what the test sees.
 * @param {number} at
 */
function hubClockFrom(at) {
	const realNow = Date.now;
	const start = realNow();
	Date.now = () => at + (realNow() - start);
	return () => (Date.now = realNow);
}

test('the front page opens a table with no rule set and plain dice; picking an installed rule set gives its dice', async ({ participant, app }) => {
	const plain = await participant('plain');
	const plainId = await createSession(plain, app.url, 'Dana', 'Plain Game');
	expect(await inApp(plain, ({ m, g }) => [g(m.ruleSet), g(m.diceOptions).map((o) => o.value)])).toEqual([
		null,
		['1d4', '1d6', '1d8', '1d10', '1d12', '1d20', '1d100']
	]);
	expect((await app.hub.api.rooms.get(app.hub.callers.operator, { room: plainId })).ruleset).toBeNull();

	const dc = await participant('dc');
	await dc.goto(app.url);
	await expect(dc.getByLabel('Rule set')).toHaveValue('');
	await expect(dc.getByLabel('Rule set').locator('option')).toHaveText(['No rule set (plain dice)', 'Dimm City']);
	await expect(dc.getByLabel('Rule set').locator('option').last()).toHaveAttribute('value', 'dimm-city'); // shown by its title, picked by its name (Minor 3)
	// What the pick does
	await expect(dc.getByLabel('Rule set')).toHaveAccessibleDescription('Sets the dice and rolls of the new table.');
	const dcId = await createSession(dc, app.url, 'Dana', 'Dimm Game', 'dimm-city');
	expect(await inApp(dc, ({ m, g }) => g(m.diceOptions).map((o) => o.label))).toEqual(['1d20', '2d20', 'Lucid', 'Surreal']);
	expect((await app.hub.api.rooms.get(app.hub.callers.operator, { room: dcId })).ruleset.name).toBe('dimm-city');
});

test('with no rule set the dice menu offers d4 to d100 and how many, and rolls that through the hub', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Plain Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await openPanel(host, 'dice');
	const menu = host.locator('.dice-tray');
	await expect(menu.getByRole('button')).toHaveText(['1d4', '1d6', '1d8', '1d10', '1d12', '1d20', '1d100']);
	const count = menu.getByLabel('How many');
	// Out of the hub's limits: told at the field, and nothing is rolled
	await count.fill('51');
	await menu.getByRole('button', { name: '51d6', exact: true }).or(menu.getByRole('button', { name: '1d6', exact: true })).click();
	await expect(count).toHaveAccessibleDescription(/Enter 1 to 50\./);
	await count.fill('3');
	await expect(count).not.toHaveAccessibleDescription(/Enter/);
	await expect(menu.getByRole('button')).toHaveText(['3d4', '3d6', '3d8', '3d10', '3d12', '3d20', '3d100']);
	await menu.getByRole('button', { name: '3d6', exact: true }).click();
	// The hub rolled three six-sided dice, and the other seat is told
	await expect.poll(async () => (await toasts(ari)).find((t) => t.startsWith('Dana rolled 3d6')), { timeout: 45_000 }).toMatch(/^Dana rolled 3d6: [1-6] \+ [1-6] \+ [1-6] = \d+/);
});

test('with no rule set the dice menu takes a modifier, sent with the roll and told in its sentence; a rule set\'s menu has none (M28)', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Plain Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await openPanel(host, 'dice');
	const menu = host.locator('.dice-tray');
	await menu.getByLabel('How many').fill('2');
	const field = menu.getByLabel('Modifier');
	// Not a whole number: told at the field, and nothing is rolled
	await field.fill('2.5');
	await menu.getByRole('button', { name: '2d6', exact: true }).click();
	await expect(field).toHaveAccessibleDescription(/Enter -1000 to 1000, or leave it empty\./);
	await expect(field).toHaveAttribute('aria-invalid', 'true');
	await field.fill('-1');
	await expect(menu.getByRole('button', { name: '2d6-1', exact: true })).toBeVisible();
	await field.fill('3');
	await menu.getByRole('button', { name: '2d6+3', exact: true }).click();
	await expect.poll(async () => (await toasts(ari)).find((t) => t.startsWith('Dana rolled 2d6+3')), { timeout: 45_000 }).toMatch(/^Dana rolled 2d6\+3: [1-6] \+ [1-6] \+ 3 = \d+\./);

	const dc = await participant('dc');
	await createSession(dc, app.url, 'Dana', 'Dimm Game', 'dimm-city');
	await openPanel(dc, 'dice');
	await expect(dc.locator('.dice-tray').getByLabel('Modifier')).toHaveCount(0);
});

test('a roll gives one toast per client naming the roller, and own buttons are disabled meanwhile', { tag: '@smoke' }, async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	const ari = await participant('ari');
	const bo = await participant('bo');
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');

	// The menu's buttons exist in the page once the menu has been opened.
	for (const page of [ari, bo]) {
		await openPanel(page, 'dice');
		await expect(page.getByRole('button', { name: 'Lucid', exact: true })).toBeVisible();
		await recordDiceButtons(page);
	}
	await ari.getByRole('button', { name: 'Lucid', exact: true }).click();

	// A roll is shown when the dice settle, or after 6 seconds when they cannot; on a busy
	// machine that takes longer.
	const shape = new RegExp(`^Ari rolled Lucid(?: \\(.*?\\))?: \\d+, \\d+, kept \\d+\\. (${OUTCOMES})\\.`);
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

	// The roll is in the chat, in the toast's own words.
	await openPanel(bo, 'chat');
	const told = (await rolled(bo))[0];
	await expect(bo.getByRole('log', { name: 'Chat messages' })).toContainText(told.slice(told.indexOf('rolled')));
});

test('a stroke drawn while dice are on screen is drawn, kept and seen by the other page', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');

	// A real roll: the layer is on screen above the canvas, and it takes no pointer input.
	await host.evaluate(() => {
		window.__layer = [];
		const watch = (container) => {
			new MutationObserver(() => {
				if (container.classList.contains('on-board')) {
					const canvas = container.querySelector('canvas');
					window.__layer.push({
						container: getComputedStyle(container).pointerEvents,
						canvas: canvas ? getComputedStyle(canvas).pointerEvents : 'none'
					});
				}
			}).observe(container, { attributes: true, attributeFilter: ['class'] });
		};
		const find = () => {
			const container = document.querySelector('.dice-container');
			if (container) watch(container);
			else requestAnimationFrame(find);
		};
		find();
	});
	await openPanel(host, 'dice');
	await host.getByRole('button', { name: 'Lucid', exact: true }).click();
	await expect.poll(async () => (await toasts(ari)).filter((t) => /rolled/.test(t)).length, { timeout: 45_000 }).toBeGreaterThan(0);
	await expect(host.locator('.dice-container.on-board')).toHaveCount(0, { timeout: 15_000 });
	const layer = await host.evaluate(() => window.__layer);
	expect(layer.length, 'the layer was rolling').toBeGreaterThan(0);
	await host.keyboard.press('Escape');
	for (const l of layer) expect(l).toEqual({ container: 'none', canvas: 'none' });

	// How long the dice stay on screen depends on the machine, so hold the layer on the board
	// (as a roll sets it) while the stroke is drawn, and draw it where the layer lies over the canvas.
	await host.evaluate(() => document.querySelector('.dice-container').classList.add('on-board'));
	const top = await host.evaluate(() => {
		const at = document.elementFromPoint(450, 300);
		return at?.closest('.dice-container') ? 'dice' : at?.className;
	});
	expect(top, 'the dice layer does not take the pointer').not.toBe('dice');
	await drawStroke(host, [[450, 300], [550, 350]]);
	await expectSameCanvas([host, ari], 1);
	await host.evaluate(() => document.querySelector('.dice-container').classList.remove('on-board'));
});

test('a roll shows the roller\'s name as text: a name with markup runs nothing', async ({ participant, app }) => {
	const name = 'A&amp;<img src=x onerror="window.__ran=1">';
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	const mark = await participant('mark');
	const bo = await participant('bo');
	await joinSession(mark, app.url, id, name);
	await joinSession(bo, app.url, id, 'Bo');

	await openPanel(mark, 'dice');
	await mark.getByRole('button', { name: 'Lucid', exact: true }).click();

	const rolled = async (page) => (await toasts(page)).filter((t) => /rolled/.test(t));
	for (const page of [host, mark, bo]) {
		await expect.poll(async () => (await rolled(page)).length, { timeout: 45_000 }).toBeGreaterThan(0);
	}
	// A script from the message would run when the toast is made; look again after a wait.
	await mark.waitForTimeout(1000);
	for (const page of [host, mark, bo]) {
		expect(await page.evaluate(() => window.__ran ?? null)).toBeNull();
		expect(await page.locator('.dcg-toast img').count()).toBe(0);
		expect((await rolled(page))[0].startsWith(`${name} rolled`)).toBe(true);
	}
});

test('a tab that reloads while dice are rolling lists the roll only when the others see it', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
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
	// The hub tells the page the time it has when the page rejoins: it is the time of the roll, as it would be if the machine were fast.
	const released = Date.now();
	const restoreClock = hubClockFrom(at);
	hold = false;
	try {
		for (const route of stalled) await route.continue();
		await expect.poll(async () => (await state(ari)).inSession).toBe(true);
	} finally {
		restoreClock();
	}
	await inApp(ari, ({ m }) => {
		window.__listedAt = 0;
		m.diceRolls.subscribe((list) => {
			if (list.length && !window.__listedAt) window.__listedAt = Date.now();
		});
	});

	// Not listed while it is younger than the reveal time, listed within about a second after it. The roll was as old as
	// the rejoin took, by the hub's clock, so it is listed about the reveal time after the release.
	expect((await state(ari)).diceRolls).toEqual([]);
	await expect.poll(() => ari.evaluate(() => window.__listedAt), { timeout: 15_000 }).toBeGreaterThan(0);
	const held = (await ari.evaluate(() => window.__listedAt)) - released;
	expect(held).toBeGreaterThanOrEqual(5900);
	expect(held).toBeLessThanOrEqual(7000);
	expect((await state(ari)).diceRolls[0].playerName).toBe('Dana');
});

test('a reconnect while a roll is rolling keeps the recent-rolls list newest first', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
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
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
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
	// The rejoin is made at the time of the roll by the hub's clock, however long the machine took to get here.
	const restoreClock = hubClockFrom(await ari.evaluate(() => window.__at));
	try {
		await inApp(ari, ({ m }) => m.socket.io.engine.close());
		await expect.poll(() => ari.evaluate(() => window.__joined)).not.toBeNull();
	} finally {
		restoreClock();
	}
	await ari.waitForTimeout(7000);

	// The rejoin was inside the reveal time of the roll, and the page's list never went back to empty.
	const seen = await ari.evaluate(() => ({ age: window.__joined - window.__at, lists: window.__lists }));
	expect(seen.age).toBeLessThan(6000);
	expect(seen.lists.slice(seen.lists.indexOf(1))).not.toContain(0);
	expect((await state(ari)).diceRolls).toHaveLength(1);
});

for (const how of ['reload', 'reconnect']) {
	test(`a ${how} while my own roll is held back does not show what it made next until it is listed`, async ({
		participant,
		app
	}) => {
		const host = await participant('host');
		const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
		const ari = await participant('ari');
		await joinSession(ari, app.url, id, 'Ari');

		// A second connection on Ari's seat rolls, with the hub's dice forced to a natural 20 for this test only.
		const creds = await ari.evaluate((id) => JSON.parse(localStorage.getItem('dc-portal:' + id)), id);
		const other = connectClient(app.url, {
			path: '/portal-hub',
			forceNew: true,
			transports: ['websocket'],
			auth: { sessionId: id, ...creds }
		});
		await new Promise((resolve) => other.once('sessionJoined', resolve));
		await inApp(host, ({ m }) => {
			window.__at = 0;
			m.socket.on('diceRollResult', (r) => (window.__at = r.at));
		});

		// Ari's page loses its connection (or reloads) and gets it back only once the roll exists.
		let hold = true;
		const stalled = [];
		await ari.route('**/portal-hub/**', (route) => (hold ? stalled.push(route) : route.continue()));
		if (how === 'reload') await ari.reload();
		else {
			await inApp(ari, ({ m }) => {
				// How many rolls each rejoin brought: the one after the roll must have it.
				window.__joins = [];
				m.socket.on('sessionJoined', (p) => window.__joins.push(p.diceRolls.length));
				m.socket.io.engine.close();
			});
		}
		const original = crypto.randomInt;
		crypto.randomInt = () => 20;
		syncBuiltinESMExports();
		try {
			other.emit('requestDiceRoll', { expression: '1d20{success}' });
			await expect.poll(() => host.evaluate(() => window.__at)).toBeGreaterThan(0);
		} finally {
			crypto.randomInt = original;
			syncBuiltinESMExports();
		}
		const at = await host.evaluate(() => window.__at);
		// The hub tells the page the time it has when the page rejoins: the time of the roll, as it would be if the machine were fast.
		const restoreClock = hubClockFrom(at);
		hold = false;
		try {
			for (const route of stalled) await route.continue();
			if (how === 'reload') await expect.poll(async () => (await state(ari)).inSession).toBe(true);
			else await expect.poll(() => ari.evaluate(() => window.__joins)).toEqual([1]);
		} finally {
			restoreClock();
		}

		// Held back: the roll is not listed and the dice control has not been told what it made next.
		expect((await state(ari)).diceRolls).toEqual([]);
		expect(await inApp(ari, ({ m, g }) => g(m.diceNext))).toBe('');
		await openPanel(ari, 'dice');
		await expect(ari.locator('.dice-tray .pending')).toHaveCount(0);

		// Listed: it is what a revealed roll sets.
		await expect.poll(async () => (await state(ari)).diceRolls.length, { timeout: 15_000 }).toBe(1);
		expect(await inApp(ari, ({ m, g }) => g(m.diceNext))).toBe('Lucid');
		await expect(ari.locator('.dice-tray .pending')).toHaveText('Your next roll is Lucid.');
		other.disconnect();
	});
}

test('a roll of mine that was rolling when the connection dropped sets what comes next when it is listed', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await inApp(host, ({ m }) => {
		window.__at = 0;
		m.socket.on('diceRollResult', (r) => (window.__at = r.at));
	});

	// The hub's dice are forced for the time one roll takes, and not otherwise.
	const original = crypto.randomInt;
	const rollForced = async (value, then) => {
		const before = await host.evaluate(() => window.__at);
		crypto.randomInt = () => value;
		syncBuiltinESMExports();
		try {
			await inApp(ari, ({ m }) => m.requestDiceRoll('1d20{success}'));
			await expect.poll(() => host.evaluate(() => window.__at)).toBeGreaterThan(before);
		} finally {
			crypto.randomInt = original;
			syncBuiltinESMExports();
		}
		return then?.();
	};

	// A natural 1 first: the control shows Surreal.
	await rollForced(1);
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.diceNext)), { timeout: 15_000 }).toBe('Surreal');
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.rollBusy))).toBe(false);

	// A natural 20: the connection drops as the result arrives, and the page rejoins while its dice are still rolling.
	await inApp(ari, ({ m, g }) => {
		window.__joins = 0;
		window.__early = [];
		m.socket.on('sessionJoined', () => window.__joins++);
		m.socket.once('diceRollResult', () => m.socket.io.engine.close());
		// Whenever the second roll is listed, the control must already show what it made next.
		m.diceRolls.subscribe((list) => {
			if (list.length === 2 && g(m.diceNext) !== 'Lucid') window.__early.push(g(m.diceNext));
		});
	});
	await rollForced(20);
	await expect.poll(() => ari.evaluate(() => window.__joins), { timeout: 15_000 }).toBe(1);
	await expect.poll(async () => (await state(ari)).diceRolls.length, { timeout: 15_000 }).toBe(2);
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.diceNext)), { timeout: 15_000 }).toBe('Lucid');
	expect(await ari.evaluate(() => window.__early)).toEqual([]);
});

// Two rolls of Ari's seat are rolling on Ari's page when its connection drops: the first is the page's own, the second
// comes from another connection of the seat. The page's dice take `anim` ms (a stub roller). The control follows the hub's order.
for (const [label, anim] of [
	['the live reveals of both come before the older roll\'s held copy', 3000],
	['the older roll\'s held copy comes between the two live reveals', 5500]
]) {
	test(`two of my rolls rolling when the connection drops: ${label}`, async ({ participant, app }) => {
		const host = await participant('host');
		const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
		const ari = await participant('ari');
		await joinSession(ari, app.url, id, 'Ari');
		const creds = await ari.evaluate((id) => JSON.parse(localStorage.getItem('dc-portal:' + id)), id);
		const other = connectClient(app.url, {
			path: '/portal-hub',
			forceNew: true,
			transports: ['websocket'],
			auth: { sessionId: id, ...creds }
		});
		await new Promise((resolve) => other.once('sessionJoined', resolve));

		// The dice of this page settle after `anim` ms (the 3D roller is replaced for this page only).
		await ari.evaluate(async (anim) => {
			const dice = await import(/* @vite-ignore */ '/src/lib/components/DiceStore.js');
			dice.roller.set({ roll: () => new Promise((resolve) => setTimeout(() => resolve('ok'), anim)) });
		}, anim);
		await inApp(ari, ({ m, g }) => {
			m.socket.io.reconnectionDelay(100);
			m.socket.io.randomizationFactor(0);
			window.__joins = 0;
			window.__results = 0;
			window.__states = [];
			// One entry per synchronous update: the control and the list are set one after the other.
			let queued = false;
			const record = () => {
				if (queued) return;
				queued = true;
				queueMicrotask(() => {
					queued = false;
					window.__states.push(`${g(m.diceNext) || '-'}/${g(m.diceRolls).length}`);
				});
			};
			m.diceNext.subscribe(record);
			m.diceRolls.subscribe(record);
			m.socket.on('sessionJoined', () => window.__joins++);
			m.socket.on('diceRollResult', () => ++window.__results === 2 && m.socket.io.engine.close());
		});

		// The hub's dice are forced for the time one roll takes, and not otherwise.
		const original = crypto.randomInt;
		const rollForced = async (value, emit) => {
			const got = new Promise((resolve) => other.once('diceRollResult', resolve));
			crypto.randomInt = () => value;
			syncBuiltinESMExports();
			try {
				await emit();
				return await got;
			} finally {
				crypto.randomInt = original;
				syncBuiltinESMExports();
			}
		};
		await rollForced(1, () => inApp(ari, ({ m }) => m.requestDiceRoll('1d20{success}')));
		await ari.waitForTimeout(1000);
		await rollForced(20, () => other.emit('requestDiceRoll', { expression: '1d20{success}' }));
		await expect.poll(() => ari.evaluate(() => window.__joins), { timeout: 15_000 }).toBe(1);
		await expect.poll(async () => (await state(ari)).diceRolls.length, { timeout: 15_000 }).toBe(2);
		await ari.waitForTimeout(2500); // the held copies' timers have run too
		other.disconnect();

		// Nothing before a roll is listed, then the older roll's value, then the newer roll's, and never back.
		const states = await ari.evaluate(() => window.__states.filter((s, i, all) => s !== all[i - 1]));
		expect(states).toEqual(['-/0', 'Surreal/1', 'Lucid/2']);
	});
}

// The control follows the order the hub made the rolls in, not the hub's clock: the cases below break a clock-based order.
const seatOfAri = async (participant, app) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const creds = await ari.evaluate((id) => JSON.parse(localStorage.getItem('dc-portal:' + id)), id);
	const other = connectClient(app.url, {
		path: '/portal-hub',
		forceNew: true,
		transports: ['websocket'],
		auth: { sessionId: id, ...creds }
	});
	await new Promise((resolve) => other.once('sessionJoined', resolve));
	await inApp(ari, ({ m }) => {
		window.__joins = 0;
		m.socket.on('sessionJoined', () => window.__joins++);
	});
	return { ari, other };
};

/** A roll of the seat with the hub's dice forced to `value` for its time only; resolves with the hub's result. */
async function forcedSeatRoll(other, value, emit) {
	const got = new Promise((resolve) => other.once('diceRollResult', resolve));
	const original = crypto.randomInt;
	crypto.randomInt = () => value;
	syncBuiltinESMExports();
	try {
		await emit();
		return await got;
	} finally {
		crypto.randomInt = original;
		syncBuiltinESMExports();
	}
}

/** Hold the hub's clock (it runs in this process) at one value until the returned function is called. */
function freezeClock() {
	const realNow = Date.now;
	const t = realNow();
	Date.now = () => t;
	return () => (Date.now = realNow);
}

test('a roll made in the same millisecond as the join, after it, sets what comes next', async ({ participant, app }) => {
	const { ari, other } = await seatOfAri(participant, app);
	await forcedSeatRoll(other, 1, () => inApp(ari, ({ m }) => m.requestDiceRoll('1d20{success}')));
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.diceNext)), { timeout: 15_000 }).toBe('Surreal');
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.rollBusy))).toBe(false);

	// The page's connection is held until the clock is frozen, so the join and the roll have one timestamp.
	let hold = true;
	const stalled = [];
	await ari.route('**/portal-hub/**', (route) => (hold ? stalled.push(route) : route.continue()));
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await ari.waitForTimeout(300);
	const thaw = freezeClock();
	try {
		hold = false;
		for (const route of stalled) await route.continue();
		await expect.poll(() => ari.evaluate(() => window.__joins)).toBe(1);
		await forcedSeatRoll(other, 20, () => other.emit('requestDiceRoll', { expression: '1d20{success}' }));
	} finally {
		thaw();
	}
	await expect.poll(async () => (await state(ari)).diceRolls.length, { timeout: 15_000 }).toBe(2);
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.diceNext))).toBe('Lucid');
	other.disconnect();
});

test('two rolls of one seat in the same millisecond: the control shows the later one', async ({ participant, app }) => {
	const { ari, other } = await seatOfAri(participant, app);
	const thaw = freezeClock();
	try {
		await forcedSeatRoll(other, 1, () => other.emit('requestDiceRoll', { expression: '1d20{success}' }));
		await forcedSeatRoll(other, 20, () => other.emit('requestDiceRoll', { expression: '1d20{success}' }));
	} finally {
		thaw();
	}
	await expect.poll(async () => (await state(ari)).diceRolls.length, { timeout: 15_000 }).toBe(2);
	await ari.waitForTimeout(1000);
	expect(await inApp(ari, ({ m, g }) => g(m.diceNext))).toBe('Lucid');
	other.disconnect();
});

test('a second rejoin while a roll held back by the first is still waiting: the control follows the later roll', async ({
	participant,
	app
}) => {
	const { ari, other } = await seatOfAri(participant, app);
	await ari.evaluate(async () => {
		const dice = await import(/* @vite-ignore */ '/src/lib/components/DiceStore.js');
		dice.roller.set({ roll: () => new Promise((resolve) => setTimeout(() => resolve('ok'), 5500)) });
	});
	await inApp(ari, ({ m }) => {
		m.socket.io.reconnectionDelay(100);
		m.socket.io.randomizationFactor(0);
	});

	// The page drops; another connection of the seat rolls a 1 (next Surreal); the page rejoins and holds that roll back.
	let hold = true;
	const stalled = [];
	await ari.route('**/portal-hub/**', (route) => (hold ? stalled.push(route) : route.continue()));
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await forcedSeatRoll(other, 1, () => other.emit('requestDiceRoll', { expression: '1d20{success}' }));
	hold = false;
	for (const route of stalled) await route.continue();
	await expect.poll(() => ari.evaluate(() => window.__joins)).toBe(1);

	// Before it is listed, a 20 (next Lucid) arrives live and the page drops again as it does, and rejoins at once.
	await inApp(ari, ({ m }) => m.socket.once('diceRollResult', () => m.socket.io.engine.close()));
	await forcedSeatRoll(other, 20, () => other.emit('requestDiceRoll', { expression: '1d20{success}' }));
	await expect.poll(() => ari.evaluate(() => window.__joins)).toBe(2);
	await expect.poll(async () => (await state(ari)).diceRolls.length, { timeout: 15_000 }).toBe(2);
	await ari.waitForTimeout(3000); // the held copies' timers have run too
	expect(await inApp(ari, ({ m, g }) => g(m.diceNext))).toBe('Lucid');
	other.disconnect();
});

test('a secret roll is the host\u2019s alone, and a player\u2019s is theirs and the host\u2019s', async ({ participant, app }) => {
	const host = await participant('host', { reducedMotion: 'reduce' });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const [ari, bo] = [await participant('ari', { reducedMotion: 'reduce' }), await participant('bo', { reducedMotion: 'reduce' })];
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');
	const rolls = (page) => inApp(page, ({ m, g }) => g(m.diceRolls).length);
	const secretly = async (page) => {
		await openPanel(page, 'dice');
		await page.getByRole('switch', { name: 'Secret roll' }).click();
		await page.getByRole('button', { name: '1d20', exact: true }).click();
	};
	await secretly(host);
	await expect.poll(async () => (await toasts(host)).at(-1)).toMatch(/^Dana rolled 1d20: \d+\. A secret roll\.$/);
	await secretly(ari);
	for (const page of [ari, host]) await expect.poll(async () => (await toasts(page)).at(-1)).toMatch(/^Ari rolled 1d20: \d+\. A secret roll\.$/);
	await openPanel(ari, 'chat');
	await expect(ari.getByRole('log', { name: 'Chat messages' }).getByRole('listitem').filter({ hasText: 'rolled' })).toHaveCount(1);
	expect(await rolls(host)).toBe(2);

	// One for everyone, which comes after them: it is all that Bo has
	await openPanel(host, 'dice');
	await openPanel(host, 'dice');
	await host.getByRole('switch', { name: 'Secret roll' }).click();
	await host.getByRole('button', { name: '1d6', exact: true }).click();
	await expect.poll(async () => await toasts(bo)).toEqual([expect.stringMatching(/^Dana rolled 1d6: \d+\.$/)]);
	expect(await rolls(bo)).toBe(1);
	expect(await bo.content()).not.toContain('1d20:');
});

test('a d100 is rolled with a tens die and a ones die, which show the number told', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Plain Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	// The dice box each page has already loaded keeps the dice that lie on its board: which die each is, and the face that is up
	for (const page of [host, ari])
		await page.evaluate(async () => {
			const loaded = performance.getEntriesByType('resource').find((r) => /dice-box-threejs\.js/.test(r.name));
			const { default: DiceBox } = await import(/* @vite-ignore */ loaded.name);
			const roll = DiceBox.prototype.roll;
			DiceBox.prototype.roll = async function (notation) {
				const done = await roll.call(this, notation);
				window.__dice = this.diceList.map((die) => ({ type: die.notation.type, up: die.result.at(-1).value }));
				return done;
			};
		});
	await openPanel(host, 'dice');
	await host.getByRole('button', { name: '1d100', exact: true }).click();
	for (const page of [host, ari]) {
		const told = async () => (await toasts(page)).find((t) => t.startsWith('Dana rolled 1d100'));
		await expect.poll(told, { timeout: 45_000 }).toMatch(/^Dana rolled 1d100: \d+/);
		const dice = await page.evaluate(() => window.__dice);
		expect(dice.map((d) => d.type)).toEqual(['d100', 'd10']);
		// 00 and 0 are 100
		expect((dice[0].up % 100) + (dice[1].up % 10) || 100).toBe(Number((await told()).match(/: (\d+)/)[1]));
	}
});

test('the dice a person picks are the ones everyone sees them roll, and are kept', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Plain Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	// What each page's dice box draws the dice of a roll with
	for (const page of [host, ari])
		await page.evaluate(async () => {
			const loaded = performance.getEntriesByType('resource').find((r) => /dice-box-threejs\.js/.test(r.name));
			const { default: DiceBox } = await import(/* @vite-ignore */ loaded.name);
			const roll = DiceBox.prototype.roll;
			window.__drawn = [];
			DiceBox.prototype.roll = function (notation) {
				const { dice_color, label_color, dice_texture, baseScale } = this.DiceFactory;
				window.__drawn.push([dice_color, label_color, dice_texture.name, baseScale]);
				return roll.call(this, notation);
			};
		});
	const drawn = (page) => page.evaluate(() => window.__drawn.at(-1));
	const rolls = (page) => page.evaluate(() => window.__drawn.length);
	/** Roll, and see it over on both pages. @param {import('@playwright/test').Page} page @param {number} n */
	async function roll(page, n) {
		await page.getByRole('button', { name: '1d6', exact: true }).click();
		for (const p of [host, ari]) await expect.poll(() => rolls(p), { timeout: 45_000 }).toBe(n);
		await expect(page.getByRole('button', { name: '1d6', exact: true })).toBeEnabled({ timeout: 45_000 });
	}
	for (const page of [host, ari]) await openPanel(page, 'dice');
	await host.getByText('My dice').click();
	await host.getByRole('radio', { name: 'Dark Royalty' }).check();
	await host.getByLabel('Size', { exact: true }).selectOption('Large');
	await roll(host, 1);
	for (const page of [host, ari]) expect(await drawn(page)).toEqual(['#4b1b40', '#fbd40e', 'none', 190]);
	// Ari's own are still the Portal's
	await roll(ari, 2);
	for (const page of [host, ari]) expect(await drawn(page)).toEqual(['#ef1ebf', '#ffffff', 'none', 150]);

	// Colours of their own start from the look they had
	await host.getByRole('radio', { name: 'My own' }).check();
	await expect(host.getByLabel('Numbers')).toHaveValue('#fbd40e');
	await host.getByLabel('Dice', { exact: true }).and(host.locator('input')).fill('#0a7d4f');
	await host.getByLabel('Finish').selectOption('Metal');
	await roll(host, 3);
	for (const page of [host, ari]) expect(await drawn(page)).toEqual(['#0a7d4f', '#fbd40e', 'Stainless Steel', 190]);

	await host.reload();
	await openPanel(host, 'dice');
	await host.getByText('My dice').click();
	await expect(host.getByRole('radio', { name: 'My own' })).toBeChecked();
	await expect(host.getByLabel('Finish')).toHaveValue('Metal');
	await expect(host.getByLabel('Size', { exact: true })).toHaveValue('large');
});

test('with results over the board turned off a roll is told in the chat alone', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Plain Game');
	await openPanel(host, 'dice');
	await host.getByText('My dice').click();
	await host.getByRole('switch', { name: 'Results over the board' }).click();
	await host.getByRole('button', { name: '1d6', exact: true }).click();
	await openPanel(host, 'chat');
	await expect(host.locator('.side-panel:visible')).toContainText(/rolled 1d6: \d/, { timeout: 45_000 });
	expect((await toasts(host)).filter((t) => /rolled/.test(t))).toEqual([]);
});

test('the dice stay on the board to be read beside the result, then go; a press takes them off and tells the result at once', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const dice = host.locator('.dice-container.on-board');
	const rolled = async () => (await toasts(host)).filter((t) => /rolled/.test(t)).length;
	const roll = () => host.getByRole('button', { name: '1d20', exact: true }).click();
	await openPanel(host, 'dice');
	await roll();
	await expect(dice).toHaveCount(1, { timeout: 15_000 });
	await expect.poll(rolled, { timeout: 45_000 }).toBe(1);
	await expect(dice).toHaveCount(1);
	await expect(dice).toHaveCount(0, { timeout: 8_000 });

	// The tray is still out for the next roll. Escape while they roll: the dice go and the result is there long before they would have settled
	await roll();
	await expect(dice).toHaveCount(1, { timeout: 15_000 });
	await host.keyboard.press('Escape');
	await expect(dice).toHaveCount(0);
	await expect.poll(rolled, { timeout: 1_000 }).toBe(2);
});

test('under reduced motion no dice tumble: the result is shown without them', async ({ participant, app }) => {
	const host = await participant('host', { reducedMotion: 'reduce' });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(host.locator('.dice-container')).toHaveCount(1);
	await host.evaluate(() => {
		window.__tumbled = false;
		const container = document.querySelector('.dice-container');
		new MutationObserver(() => container.classList.contains('on-board') && (window.__tumbled = true)).observe(container, { attributes: true });
	});
	await openPanel(host, 'dice');
	await host.getByRole('button', { name: '1d20', exact: true }).click();
	await expect.poll(async () => (await toasts(host)).filter((t) => /rolled/.test(t)).length).toBe(1);
	expect(await host.evaluate(() => window.__tumbled)).toBe(false);
});
