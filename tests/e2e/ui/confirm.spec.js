import { test, expect } from '../helpers/fixtures.js';
import { barButton, chooseEntry, chooseTool, createIn, createSession, inApp, joinSession, state, tableEntry } from '../helpers/portal.js';

const open = (page) => page.locator('dialog[open]');
// The library's ConfirmDialog: the safe answer first, the confirming one last
const buttons = (page) => open(page).locator('.dcg-dialog__footer button');
const message = (page) => open(page).locator('.dcg-confirm__message');
const yes = (page) => buttons(page).last();
/** Each question as its dialog shows it: the title asks, the message says what follows from a yes. */
const FOG = { title: 'Clear the fog?', message: 'The whole board is shown to everyone.', yes: 'Clear fog' };
const DELETE = { title: 'Delete Friday Game?', message: 'Its scenes, characters, handouts and chat are deleted for everyone. This can’t be undone.', yes: 'Delete table' };
const no = (page) => buttons(page).first();

/** The four ways to say no besides the No button itself. Each takes the page that is asked. */
const WAYS_TO_SAY_NO = {
	'the No button': (page) => no(page).click(),
	Escape: (page) => page.keyboard.press('Escape'),
	'a click on the backdrop': (page) => page.mouse.click(5, 5),
	'the close button': (page) => open(page).getByRole('button', { name: 'Close', exact: true }).click()
};

/** The dialog is the library's ConfirmDialog: open, modal, named by the question, with its answers, Cancel first and yes last. */
async function expectAsking(page, { title, message: text, yes }) {
	await expect(open(page)).toBeVisible();
	expect(await open(page).evaluate((d) => d.matches(':modal'))).toBe(true);
	await expect(message(page)).toHaveText(text);
	await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();
	await expect(buttons(page)).toHaveText(['Cancel', yes]);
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

const fogList = (page) => inApp(page, ({ m, g }) => g(m.fog));

test('Clear fog asks in the Portal dialog: yes clears, every way of saying no keeps the fog', async ({ participant, app }) => {
	const { host } = await table(participant, app, [], ['host']);
	await inApp(host, ({ m }) => m.changeFog('fogAdd', { op: 'cover' }));
	await expect.poll(async () => (await fogList(host)).length).toBe(1);

	for (const [way, say] of Object.entries(WAYS_TO_SAY_NO)) {
		await chooseTool(host, 'Fog of war');
		await host.getByRole('button', { name: 'Clear fog' }).click();
		await expectAsking(host, FOG);
		await say(host);
		await expect(open(host), way).toHaveCount(0);
		expect((await fogList(host)).length, way).toBe(1);
	}

	await chooseTool(host, 'Fog of war');
	await host.getByRole('button', { name: 'Clear fog' }).click();
	await expectAsking(host, FOG);
	await yes(host).click();
	await expect(open(host)).toHaveCount(0);
	await expect.poll(() => fogList(host)).toEqual([]);
});

test('Delete table asks in the Portal dialog: yes deletes it for everyone, every way of saying no keeps it', async ({
	participant,
	app
}) => {
	const { host, players } = await table(participant, app, ['Ari'], ['host']);
	const [ari] = players;

	for (const [way, say] of Object.entries(WAYS_TO_SAY_NO)) {
		await chooseEntry(host, 'Delete table');
		await expectAsking(host, DELETE);
		await say(host);
		await expect(open(host), way).toHaveCount(0);
		expect((await state(host)).inSession, way).toBe(true);
		expect((await state(ari)).inSession, way).toBe(true);
	}

	await chooseEntry(host, 'Delete table');
	await expectAsking(host, DELETE);
	await yes(host).click();
	await expect(host.getByLabel('Table name')).toBeVisible();
	await expect(ari.getByLabel('Your name')).toBeVisible();
});

test('on a table a site or the operator runs, End session says that the table is kept', async ({
	participant,
	app
}) => {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
	expect((await api.rooms.put(as, { room: 'run', name: 'Run table' })).ok).toBe(true);
	const started = await api.sittings.start(as, { room: 'run', op: 'run-start' });
	const invite = await api.seats.invite(as, { room: 'run', sitting: started.sitting, generation: started.generation, op: 'run-invite', seat: 'host' });
	const host = await participant('host', { manualConfirm: true });
	await host.goto(`${app.url}/?mode=join&session=run#seat=host&secret=${encodeURIComponent(invite.secret)}`);
	await expect.poll(async () => (await state(host)).isHost).toBe(true);
	await chooseEntry(host, 'End session');
	await expectAsking(host, { title: 'End session?', message: 'Play stops for everyone. The table is kept.', yes: 'End session' });
	await no(host).click();
});

test('window.confirm is never called by a question', async ({ participant, app }) => {
	const { host } = await table(participant, app, []);
	await host.evaluate(() => {
		window.__nativeConfirms = [];
		window.confirm = (m) => (window.__nativeConfirms.push(m), true);
	});
	await inApp(host, ({ m }) => m.changeFog('fogAdd', { op: 'cover' }));
	await chooseTool(host, 'Fog of war');
	await host.getByRole('button', { name: 'Clear fog' }).click();
	await expect.poll(() => fogList(host)).toEqual([]);
	await chooseEntry(host, 'Delete table');
	await expect(host.getByLabel('Table name')).toBeVisible();
	expect(await host.evaluate(() => window.__confirms)).toEqual([FOG.message, DELETE.message]);
	expect(await host.evaluate(() => window.__nativeConfirms)).toEqual([]);
});

test('a question open in the host\'s second tab closes when the table is deleted, and does not show at the next', async ({ participant, app }) => {
	const { host, id } = await table(participant, app, [], ['host']);
	const tab = await host.context().newPage();
	await tab.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(tab)).isHost).toBe(true);
	await chooseEntry(tab, 'Delete table');
	await expectAsking(tab, DELETE);

	await chooseEntry(host, 'Delete table');
	await yes(host).click();
	await expect(tab.getByLabel('Your name')).toBeVisible();
	await expect(open(tab)).toHaveCount(0);

	await createIn(tab, 'Dana', 'Second Game');
	await expect(tableEntry(tab, 'Delete table')).toHaveCount(1);
	await expect(open(tab)).toHaveCount(0);
});

test('Cancel is focused when the question opens; focus returns to the Table menu', async ({ participant, app }) => {
	const { host } = await table(participant, app, [], ['host']);
	await host.setViewportSize({ width: 1280, height: 800 });
	const menu = barButton(host, 'Table');
	await menu.focus();
	// Up opens the list on its last entry
	await host.keyboard.press('ArrowUp');
	await expect(host.getByRole('menuitem', { name: 'Delete table' })).toBeFocused();
	await host.keyboard.press('Enter');
	await expectAsking(host, DELETE);
	await expect(no(host)).toBeFocused();
	await expect(no(host)).toHaveText('Cancel');
	await host.keyboard.press('Escape');
	await expect(open(host)).toHaveCount(0);
	await expect(menu).toBeFocused();
});

test('at 320 px the dialog and both answers are inside the window', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true, viewport: { width: 320, height: 640 } });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await chooseEntry(host, 'Delete table');
	await expectAsking(host, DELETE);
	// The slide-in has finished
	await open(host).evaluate((d) => Promise.all(d.getAnimations({ subtree: true }).map((a) => a.finished)));
	for (const box of [open(host), ...(await buttons(host).all())]) {
		const b = await box.boundingBox();
		expect(b.x).toBeGreaterThanOrEqual(0);
		expect(b.x + b.width).toBeLessThanOrEqual(320);
		expect(b.y).toBeGreaterThanOrEqual(0);
		expect(b.y + b.height).toBeLessThanOrEqual(640);
	}
	await no(host).click();
});
