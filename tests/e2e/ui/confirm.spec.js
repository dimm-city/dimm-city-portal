import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, placeToken, state } from '../helpers/portal.js';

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
		await expectAsking(host, 'Clear all the fog for everyone?', 'Clear Fog', 'Cancel');
		await say(host);
		await expect(open(host), way).toHaveCount(0);
		expect((await fogList(host)).length, way).toBe(1);
	}

	await openFog(host);
	await host.getByRole('button', { name: 'Clear fog' }).click();
	await expectAsking(host, 'Clear all the fog for everyone?', 'Clear Fog', 'Cancel');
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
		await expectAsking(host, 'End this session for everyone? Everyone leaves the table, and a table opened in the browser is deleted with its board, chat and rolls. Use Save scene first to keep the board.', 'End session', 'Cancel');
		await say(host);
		await expect(open(host), way).toHaveCount(0);
		expect((await state(host)).inSession, way).toBe(true);
		expect((await state(ari)).inSession, way).toBe(true);
	}

	await host.getByRole('button', { name: 'End session' }).click();
	await expectAsking(host, 'End this session for everyone? Everyone leaves the table, and a table opened in the browser is deleted with its board, chat and rolls. Use Save scene first to keep the board.', 'End session', 'Cancel');
	await yes(host).click();
	await expect(host.getByLabel('Table Name')).toBeVisible();
	await expect(ari.getByLabel('Your Name')).toBeVisible();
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
	await expect(ari.getByLabel('Your Name')).toBeVisible();
	await expect.poll(async () => (await state(host)).players).toEqual([]);
});

/** A player joins, places a token and leaves; the host's page is asked about it. Returns the token's id. */
async function playerLeaves(participant, app, id, name) {
	const page = await participant(name);
	await joinSession(page, app.url, id, name);
	await placeToken(page);
	const { tokenComponentId } = await inApp(page, ({ m, g }) => g(m.player));
	await page.getByRole('button', { name: 'Leave table' }).click();
	return tokenComponentId;
}

const hostHas = (host, tokenId) =>
	inApp(host, ({ ed }, id) => !!ed?.image.lookupElement(id), tokenId);

test('a leaver\'s token is asked about in the Portal dialog: yes removes it, every way of saying no keeps it', async ({
	participant,
	app
}) => {
	const { host, id } = await table(participant, app, [], ['host']);
	let n = 0;
	for (const [way, say] of Object.entries(WAYS_TO_SAY_NO)) {
		const name = `Ari${n++}`;
		const token = await playerLeaves(participant, app, id, name);
		await expectAsking(host, `${name} left the table. Remove their token from the board?`, 'Remove Token', 'Keep Token');
		await say(host);
		await expect(open(host), way).toHaveCount(0);
		expect(await hostHas(host, token), way).toBe(true);
	}
	const name = 'Bo';
	const token = await playerLeaves(participant, app, id, name);
	await expectAsking(host, 'Bo left the table. Remove their token from the board?', 'Remove Token', 'Keep Token');
	await yes(host).click();
	await expect(open(host)).toHaveCount(0);
	await expect.poll(() => hostHas(host, token)).toBe(false);
});

test('window.confirm is never called by any of the four questions', async ({ participant, app }) => {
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
	await placeToken(ari);
	await ari.getByRole('button', { name: 'Leave table' }).click();
	await expect.poll(() => host.evaluate(() => window.__confirms.length)).toBe(2);
	await host.getByRole('button', { name: 'End session' }).click();
	await expect(host.getByLabel('Table Name')).toBeVisible();
	expect(await host.evaluate(() => window.__confirms)).toEqual([
		'Clear all the fog for everyone?',
		'Ari left the table. Remove their token from the board?',
		'End this session for everyone? Everyone leaves the table, and a table opened in the browser is deleted with its board, chat and rolls. Use Save scene first to keep the board.'
	]);
	expect(await host.evaluate(() => window.__nativeConfirms)).toEqual([]);
	expect(await ari.evaluate(() => window.__nativeConfirms)).toEqual([]);
	expect(id).toBeTruthy();
});

test('two players leave together: two questions, the second after the first is answered', async ({ participant, app }) => {
	const { host, players } = await table(participant, app, ['Ari', 'Bo'], ['host']);
	const [ari, bo] = players;
	await placeToken(ari);
	await placeToken(bo);
	const asked = (name) => `${name} left the table. Remove their token from the board?`;
	// Both leave while the host's page holds its answer back.
	await Promise.all([
		ari.getByRole('button', { name: 'Leave table' }).click(),
		bo.getByRole('button', { name: 'Leave table' }).click()
	]);
	await expect.poll(async () => (await state(host)).players).toEqual([]);
	const first = await message(host).textContent();
	expect(['Ari', 'Bo'].map(asked)).toContain(first);
	await expect(open(host)).toHaveCount(1);
	const second = first === asked('Ari') ? asked('Bo') : asked('Ari');
	expect(await host.evaluate(() => window.__confirms)).toEqual([first]);
	await no(host).click();
	await expect(message(host)).toHaveText(second);
	await expect(buttons(host)).toHaveText(['Keep Token', 'Remove Token']);
	await no(host).click();
	await expect(open(host)).toHaveCount(0);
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
	await expect(ari.getByLabel('Your Name')).toBeVisible();
	await expect(open(ari)).toHaveCount(0);

	// A new session on the same page: nothing is asked.
	const second = await createSession(host, app.url, 'Dana', 'Second Game');
	await joinSession(ari, app.url, second, 'Ari');
	await expect(ari.getByRole('button', { name: 'Leave table' })).toBeVisible();
	await expect(open(ari)).toHaveCount(0);
	expect(id).not.toBe(second);
});

test('the token is already gone when yes is pressed: nothing happens and no page error is raised', async ({
	participant,
	app
}) => {
	const { host, players, id } = await table(participant, app, ['Ari'], ['host']);
	const [ari] = players;
	await placeToken(ari);
	const { tokenComponentId } = await inApp(ari, ({ m, g }) => g(m.player));
	const tab = await host.context().newPage();
	await tab.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(tab)).isHost).toBe(true);
	await expect.poll(() => hostHas(tab, tokenComponentId)).toBe(true);
	await tab.evaluate(() => (window.__confirmAnswer = 'yes'));

	await ari.getByRole('button', { name: 'Leave table' }).click();
	await expect(open(host)).toBeVisible();
	// The second tab removes the token (it answers yes by itself), then the first answers yes.
	await expect.poll(() => hostHas(tab, tokenComponentId)).toBe(false);
	await expect.poll(() => hostHas(host, tokenComponentId)).toBe(false);
	const before = await inApp(host, ({ ed }) => ed.history.undoStackSize ?? ed.image.getAllElements().length);
	await yes(host).click();
	await expect(open(host)).toHaveCount(0);
	expect(await inApp(host, ({ ed }) => ed.history.undoStackSize ?? ed.image.getAllElements().length)).toBe(before);
	expect(await inApp(host, ({ ed }) => ed.image.getAllElements().length)).toBe(0);
});

test('focus is on Cancel when the question opens and back on the toolbar button when it closes', async ({
	participant,
	app
}) => {
	const { players } = await table(participant, app, ['Ari'], ['Ari']);
	const [ari] = players;
	const leave = ari.getByRole('button', { name: 'Leave table' });
	await leave.focus();
	await leave.click();
	await expectAsking(ari, 'Are you sure you want to leave?', 'Leave table', 'Cancel');
	await expect(no(ari)).toBeFocused();
	await expect(no(ari)).toHaveText('Cancel');
	await ari.keyboard.press('Escape');
	await expect(open(ari)).toHaveCount(0);
	await expect(leave).toBeFocused();
});

test('at 320 px the dialog and both buttons are inside the window, and a name with markup is shown as text', async ({
	participant,
	app
}) => {
	const host = await participant('host', { manualConfirm: true, viewport: { width: 320, height: 640 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const name = '<b>Ari</b> ' + 'x'.repeat(40);
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, name);
	await placeToken(ari);
	await ari.getByRole('button', { name: 'Leave table' }).click();
	const text = `${name} left the table. Remove their token from the board?`;
	await expect(message(host)).toHaveText(text);
	expect(await message(host).locator('b').count()).toBe(0);
	await host.waitForTimeout(600); // the slide-in has finished
	for (const box of [open(host), no(host), yes(host)]) {
		const b = await box.boundingBox();
		expect(b.x).toBeGreaterThanOrEqual(0);
		expect(b.x + b.width).toBeLessThanOrEqual(320);
		expect(b.y).toBeGreaterThanOrEqual(0);
		expect(b.y + b.height).toBeLessThanOrEqual(640);
	}
	await no(host).click();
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
