import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, state } from '../helpers/portal.js';

const open = (page) => page.locator('dialog[open]');
// The library's ConfirmDialog: the safe answer first, the confirming one last
const buttons = (page) => open(page).locator('.dcg-dialog__footer button');
const message = (page) => open(page).locator('.dcg-confirm__message');
const yes = (page) => buttons(page).last();
const no = (page) => buttons(page).first();

/** The four ways to say no besides the No button itself. Each takes the page that is asked. */
const WAYS_TO_SAY_NO = {
	'the No button': (page) => no(page).click(),
	Escape: (page) => page.keyboard.press('Escape'),
	'a click on the backdrop': (page) => page.mouse.click(5, 5),
	'the close button': (page) => open(page).getByRole('button', { name: 'Close', exact: true }).click()
};

/** The dialog is the library's ConfirmDialog: open, modal, with the question and the two labels. */
async function expectAsking(page, text, yes, no) {
	await expect(open(page)).toBeVisible();
	expect(await open(page).evaluate((d) => d.matches(':modal'))).toBe(true);
	await expect(message(page)).toHaveText(text);
	// The dialog is named by its title, the confirming label; the question is its message
	await expect(page.getByRole('dialog', { name: yes })).toBeVisible();
	await expect(buttons(page)).toHaveText([no, yes]);
}

/** A host and players in one session; `manual` pages leave the Portal's questions to the test. */
async function table(participant, app, names = ['Ari'], manual = []) {
	const host = await participant('host', { manualConfirm: manual.includes('host') });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const players = [];
	for (const name of names) {
		const page = await participant(name, { manualConfirm: manual.includes(name) });
		await joinSession(page, app.url, id, name);
		players.push(page);
	}
	return { host, players, id };
}

async function openFog(host) {
	// The button toggles the menu, and a menu that a dialog's focus change closed looks open to the DOM; press until it is on screen.
	const clear = host.getByRole('button', { name: 'Clear fog' });
	// What an earlier question left of the menu is a layer that takes the next press.
	const layer = host.locator('.toolbar-edgemenu-container');
	// It can also go by itself between the look and the press: then there is nothing to press.
	if (await layer.isVisible()) await layer.click({ position: { x: 5, y: 5 }, timeout: 2000 }).catch(() => {});
	for (let i = 0; i < 3; i++) {
		await host.locator('.toolbar-internalWidgetId--FogMenu .toolbar-button').click();
		try {
			await expect(clear).toBeInViewport({ timeout: 1500 });
			return;
		} catch {
			// toggled the other way
		}
	}
	await expect(clear).toBeInViewport();
}

const fogList = (page) => inApp(page, ({ m, g }) => g(m.fog));

test('Clear fog asks in the Portal dialog: yes clears, every way of saying no keeps the fog', async ({ participant, app }) => {
	const { host } = await table(participant, app, [], ['host']);
	await inApp(host, ({ m }) => m.changeFog('fogAdd', { op: 'cover' }));
	await expect.poll(async () => (await fogList(host)).length).toBe(1);

	for (const [way, say] of Object.entries(WAYS_TO_SAY_NO)) {
		await openFog(host);
		await host.getByRole('button', { name: 'Clear fog' }).click();
		await expectAsking(host, 'Clear all the fog for everyone?', 'Clear fog', 'Cancel');
		await say(host);
		await expect(open(host), way).toHaveCount(0);
		expect((await fogList(host)).length, way).toBe(1);
	}

	await openFog(host);
	await host.getByRole('button', { name: 'Clear fog' }).click();
	await expectAsking(host, 'Clear all the fog for everyone?', 'Clear fog', 'Cancel');
	await yes(host).click();
	await expect(open(host)).toHaveCount(0);
	await expect.poll(() => fogList(host)).toEqual([]);
});

test('End session asks in the Portal dialog: yes ends it for everyone, every way of saying no keeps it', async ({
	participant,
	app
}) => {
	const { host, players } = await table(participant, app, ['Ari'], ['host']);
	const [ari] = players;

	for (const [way, say] of Object.entries(WAYS_TO_SAY_NO)) {
		await host.getByRole('button', { name: 'End session' }).click();
		await expectAsking(host, 'End this session for everyone? Everyone leaves the table, and a table created in the browser is deleted with its board, chat and rolls. Use Save scene first to keep the board.', 'End session', 'Cancel');
		await say(host);
		await expect(open(host), way).toHaveCount(0);
		expect((await state(host)).inSession, way).toBe(true);
		expect((await state(ari)).inSession, way).toBe(true);
	}

	await host.getByRole('button', { name: 'End session' }).click();
	await expectAsking(host, 'End this session for everyone? Everyone leaves the table, and a table created in the browser is deleted with its board, chat and rolls. Use Save scene first to keep the board.', 'End session', 'Cancel');
	await yes(host).click();
	await expect(host.getByLabel('Table name')).toBeVisible();
	await expect(ari.getByLabel('Your name')).toBeVisible();
});

test('Leave table asks in the Portal dialog: yes leaves, every way of saying no stays', async ({ participant, app }) => {
	const { host, players } = await table(participant, app, ['Ari'], ['Ari']);
	const [ari] = players;

	for (const [way, say] of Object.entries(WAYS_TO_SAY_NO)) {
		await ari.getByRole('button', { name: 'Leave table' }).click();
		await expectAsking(ari, 'Are you sure you want to leave?', 'Leave table', 'Cancel');
		await say(ari);
		await expect(open(ari), way).toHaveCount(0);
		expect((await state(ari)).inSession, way).toBe(true);
		expect((await state(host)).players.map((p) => p.name), way).toEqual(['Ari']);
	}

	await ari.getByRole('button', { name: 'Leave table' }).click();
	await expectAsking(ari, 'Are you sure you want to leave?', 'Leave table', 'Cancel');
	await yes(ari).click();
	await expect(ari.getByLabel('Your name')).toBeVisible();
	await expect.poll(async () => (await state(host)).players).toEqual([]);
});

test('window.confirm is never called by any of the three questions', async ({ participant, app }) => {
	const { host, players, id } = await table(participant, app, ['Ari']);
	const [ari] = players;
	const watch = (page) =>
		page.evaluate(() => {
			window.__nativeConfirms = [];
			window.confirm = (m) => (window.__nativeConfirms.push(m), true);
		});
	await watch(host);
	await watch(ari);
	await inApp(host, ({ m }) => m.changeFog('fogAdd', { op: 'cover' }));
	await openFog(host);
	await host.getByRole('button', { name: 'Clear fog' }).click();
	await expect.poll(() => fogList(host)).toEqual([]);
	await ari.getByRole('button', { name: 'Leave table' }).click();
	await expect.poll(() => ari.evaluate(() => window.__confirms)).toEqual(['Are you sure you want to leave?']);
	await host.getByRole('button', { name: 'End session' }).click();
	await expect(host.getByLabel('Table name')).toBeVisible();
	expect(await host.evaluate(() => window.__confirms)).toEqual([
		'Clear all the fog for everyone?',
		'End this session for everyone? Everyone leaves the table, and a table created in the browser is deleted with its board, chat and rolls. Use Save scene first to keep the board.'
	]);
	expect(await host.evaluate(() => window.__nativeConfirms)).toEqual([]);
	expect(await ari.evaluate(() => window.__nativeConfirms)).toEqual([]);
	expect(id).toBeTruthy();
});

test('a question open on a player\'s page closes when the host ends the session, and does not show in the next', async ({
	participant,
	app
}) => {
	const { host, players, id } = await table(participant, app, ['Ari'], ['Ari']);
	const [ari] = players;
	await ari.getByRole('button', { name: 'Leave table' }).click();
	await expectAsking(ari, 'Are you sure you want to leave?', 'Leave table', 'Cancel');

	await host.getByRole('button', { name: 'End session' }).click(); // answered yes by the fixture
	await expect(ari.getByLabel('Your name')).toBeVisible();
	await expect(open(ari)).toHaveCount(0);

	// A new session on the same page: nothing is asked.
	const second = await createSession(host, app.url, 'Dana', 'Second Game');
	await joinSession(ari, app.url, second, 'Ari');
	await expect(ari.getByRole('button', { name: 'Leave table' })).toBeVisible();
	await expect(open(ari)).toHaveCount(0);
	expect(id).not.toBe(second);
});

test('at 320 px the dialog and both buttons are inside the window', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari', { manualConfirm: true, viewport: { width: 320, height: 640 } });
	await joinSession(ari, app.url, id, 'Ari');
	await ari.getByRole('button', { name: 'Leave table' }).click();
	await expect(message(ari)).toHaveText('Are you sure you want to leave?');
	await ari.waitForTimeout(600); // the slide-in has finished
	for (const box of [open(ari), no(ari), yes(ari)]) {
		const b = await box.boundingBox();
		expect(b.x).toBeGreaterThanOrEqual(0);
		expect(b.x + b.width).toBeLessThanOrEqual(320);
		expect(b.y).toBeGreaterThanOrEqual(0);
		expect(b.y + b.height).toBeLessThanOrEqual(640);
	}
	await no(ari).click();
});

test('the player list is the library\'s Dialog, named by its title', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	for (const [store, title] of [
		['showPlayerList', 'Players']
	]) {
		await inApp(host, ({ m }, s) => m[s].set(true), store);
		await expect(open(host)).toBeVisible();
		await expect(open(host)).toHaveClass(/dcg-dialog/);
		await expect(open(host)).not.toHaveClass(/dcg-dialog--compact/);
		await expect(host.getByRole('dialog', { name: title })).toBeVisible();
		await inApp(host, ({ m }, s) => m[s].set(false), store);
		await expect(open(host)).toHaveCount(0);
	}
});
