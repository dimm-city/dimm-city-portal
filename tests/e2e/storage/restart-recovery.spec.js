import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { createSession, drawStroke, elements, expectSameCanvas, inApp, joinSession, state, toasts } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// The hub's storage is a directory removed on exit, with a `load` the tests can slow down or break.
const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-recovery-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const files = createFileStorage(dir);
const control = { loadDelayMs: 0, failLoad: false, loads: 0 };
const storage = {
	...files,
	load: async (id) => {
		control.loads += 1;
		if (control.loadDelayMs) await new Promise((r) => setTimeout(r, control.loadDelayMs));
		if (control.failLoad) throw new Error('the storage is down (test)');
		return files.load(id);
	}
};
test.use({ hubOptions: { ruleSets: [dimmCity], storage } });
test.afterEach(() => Object.assign(control, { loadDelayMs: 0, failLoad: false, loads: 0 }));

const RESTARTED = 'The portal was loaded again on the server and the canvas was reloaded. A change that was not confirmed before that may be missing.';
const restartToasts = async (page) => (await toasts(page)).filter((t) => t === RESTARTED).length;
const connection = (page) => inApp(page, ({ m, g }) => g(m.connectionStatus));
const built = (page) => expect.poll(() => inApp(page, ({ ed, g, m }) => !!ed && g(m.canvasCurrent))).toBe(true);

async function table(participant, app) {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => (await state(host)).players.length).toBe(1);
	await built(host);
	await built(ari);
	return { host, ari, id };
}

test('Leave Session pressed while the restarted hub is loading the session leaves the seat', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	control.loadDelayMs = 4000;
	await app.restartHub();
	// Ari's socket has reached the hub and the load has begun but not ended: Ari is not back in.
	await expect.poll(() => inApp(ari, ({ m }) => m.socket?.connected), { intervals: [50] }).toBe(true);
	await expect.poll(() => control.loads, { intervals: [50] }).toBeGreaterThan(0);
	expect(await connection(ari)).toBe('offline');
	await ari.getByRole('button', { name: 'Leave Session' }).click();
	// The form shows at once, as connected as the socket is.
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	expect(await connection(ari)).toBe('connected');
	await expect(ari.getByText('Cannot reach the portal hub')).toHaveCount(0);
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	// The load ends: Ari's seat is gone for the host, and Ari is not back in.
	await expect.poll(async () => (await state(host)).players.length, { timeout: 20_000 }).toBe(0);
	expect((await state(ari)).inSession).toBe(false);
	expect((await state(host)).isHost).toBe(true);
});

test('a rejoin whose load fails: the page does not look connected, and gets back in by itself once storage works', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, [[450, 250], [550, 300]]);
	await expectSameCanvas([host, ari], 1);

	control.failLoad = true;
	await app.restartHub();
	for (const page of [host, ari]) {
		await expect.poll(() => connection(page)).toBe('offline');
		expect((await state(page)).inSession).toBe(true);
	}

	control.failLoad = false;
	for (const page of [host, ari]) {
		await expect.poll(async () => restartToasts(page), { timeout: 30_000 }).toBe(1);
		await expect.poll(() => connection(page)).toBe('connected');
	}
	await expectSameCanvas([host, ari], 1);
	await drawStroke(host, [[300, 500], [400, 550]]);
	await expectSameCanvas([host, ari], 2);
	expect((await elements(ari)).length).toBe(2);
});

test('after a restart a plain reconnect is not taken for another restart', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, [[450, 250], [550, 300]]);
	await app.restartHub();
	for (const page of [host, ari]) await expect.poll(() => restartToasts(page)).toBe(1);
	await expectSameCanvas([host, ari], 1);
	for (const page of [host, ari]) await built(page);

	const mark = (page) => inApp(page, ({ ed }) => (ed.__marked = true));
	const marked = (page) => inApp(page, ({ ed }) => !!ed?.__marked);
	for (const page of [host, ari]) await mark(page);
	const backs = (page) => toasts(page).then((all) => all.filter((t) => /back in the session/.test(t)).length);
	const before = [await backs(host), await backs(ari)];
	app.hub.io.disconnectSockets(true);
	for (const [i, page] of [host, ari].entries()) {
		await expect.poll(() => backs(page)).toBe(before[i] + 1);
		await expect.poll(() => connection(page)).toBe('connected');
	}
	for (const page of [host, ari]) {
		expect(await restartToasts(page)).toBe(1);
		expect(await marked(page), 'the editor was not rebuilt').toBe(true);
	}
});

const roster = async (page) => (await state(page)).players.map((p) => `${p.name} connected=${p.connected}`);
const offline = (pages) => Promise.all(pages.map((page) => expect.poll(() => connection(page), { timeout: 20_000 }).toBe('offline')));

test('Leave pressed while the page waits to retry a failed load leaves the seat once storage works', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	control.failLoad = true;
	await app.restartHub();
	await offline([host, ari]);
	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	control.failLoad = false;
	await expect.poll(() => connection(host), { timeout: 20_000 }).toBe('connected');
	await expect.poll(() => roster(host), { timeout: 10_000 }).toEqual([]);
	// The page can create at once.
	await ari.getByLabel('Portal Name').fill('Another');
	await ari.getByRole('button', { name: 'Create', exact: true }).click();
	await expect.poll(async () => (await state(ari)).inSession).toBe(true);
});

test('Leave pressed while the retry is still connecting leaves the seat, and Create then works', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	control.failLoad = true;
	await app.restartHub();
	await offline([host, ari]);
	const slow = (socket, next) => setTimeout(next, 3000);
	app.hub.io.of('/').use(slow);
	await expect.poll(() => inApp(ari, ({ m }) => m.socket?.connected), { timeout: 10_000, intervals: [50] }).toBe(false);
	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	await ari.waitForTimeout(4000);
	const fns = app.hub.io.of('/')._fns;
	fns.splice(fns.indexOf(slow), 1);
	control.failLoad = false;
	await expect.poll(() => connection(host), { timeout: 20_000 }).toBe('connected');
	await expect.poll(() => roster(host), { timeout: 10_000 }).toEqual([]);
	await ari.getByLabel('Portal Name').fill('Another');
	await ari.getByRole('button', { name: 'Create', exact: true }).click();
	await expect.poll(async () => (await state(ari)).inSession, { timeout: 10_000 }).toBe(true);
});

test('End Session pressed while not back in is sent once the page is back in', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	control.failLoad = true;
	await app.restartHub();
	await offline([host, ari]);
	await inApp(host, ({ m }) => m.endSession());
	await host.waitForTimeout(500);
	control.failLoad = false;
	await expect.poll(async () => (await state(ari)).inSession, { timeout: 30_000 }).toBe(false);
	await expect.poll(async () => (await state(host)).inSession).toBe(false);
});

test('while a load is under way the page does not look connected, and chat and dice behave as offline', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	control.loadDelayMs = 4000;
	await app.restartHub();
	await expect.poll(() => inApp(ari, ({ m }) => m.socket?.connected), { timeout: 10_000, intervals: [50] }).toBe(true);
	expect(await connection(ari)).toBe('offline');
	expect(await inApp(ari, ({ m }) => m.requestDiceRoll('1d20'))).toBe(false);
	expect(await toasts(ari)).toContain('You are offline, so that roll was not sent.');
	// The host's fog change is not sent either (its page is in the same state).
	await expect.poll(() => connection(host), { intervals: [50] }).toBe('offline');
	const fog = await inApp(host, ({ m }) => m.changeFog('fogAdd', { op: 'cover' }, true));
	expect(fog).toEqual({ ok: false, error: 'You are offline, so the fog was not changed.' });
	await expect.poll(() => connection(ari), { timeout: 20_000 }).toBe('connected');
	await expect.poll(() => connection(host), { timeout: 20_000 }).toBe('connected');
	expect((await inApp(host, ({ m, g }) => g(m.fog))).length).toBe(0);
	await built(host);
});

test('a page reloaded while loads fail shows the form within the wait, says so once, and keeps its seat for a later reload', async ({ participant, app }) => {
	const { host, ari, id } = await table(participant, app);
	control.failLoad = true;
	await app.restartHub();
	await offline([host, ari]);
	await ari.reload();
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.rejoining)), { timeout: 12_000 }).toBe(false);
	await ari.waitForTimeout(3000);
	expect((await state(ari)).inSession).toBe(false);
	expect((await toasts(ari)).filter((t) => /could not be loaded/.test(t))).toHaveLength(1);
	expect((await state(ari)).credentials).toEqual([`dc-portal:${id}`]);
	control.failLoad = false;
	await ari.reload();
	await expect.poll(async () => (await state(ari)).inSession, { timeout: 20_000 }).toBe(true);
});

test('one retry is pending at any time: dropped connections do not add loops', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	control.failLoad = true;
	await app.restartHub();
	await offline([host, ari]);
	for (let i = 0; i < 3; i++) {
		app.hub.io.disconnectSockets(true);
		await host.waitForTimeout(700);
	}
	await host.waitForTimeout(3000);
	const before = control.loads;
	await host.waitForTimeout(10_000);
	// Two pages, one try every 2 s each: about 10 loads in 10 s (it was 40 with a loop added by each drop).
	expect(control.loads - before).toBeLessThanOrEqual(12);
});

test('Leave pressed while a retry is connecting and the load hangs: Create goes straight away', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	control.failLoad = true;
	await app.restartHub();
	await offline([host, ari]);
	// The network is slow (a handshake takes 2 s), and from now on a load never settles.
	const slow = (socket, next) => setTimeout(next, 2000);
	app.hub.io.of('/').use(slow);
	control.failLoad = false;
	control.loadDelayMs = 60_000;
	await expect.poll(() => inApp(ari, ({ m }) => m.socket?.connected), { timeout: 10_000, intervals: [50] }).toBe(false);
	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	// The answered question fades out and the page is inert until it is gone.
	await expect(ari.locator('dialog[open]')).toHaveCount(0);
	await ari.getByLabel('Portal Name').fill('Another');
	const started = Date.now();
	await ari.getByRole('button', { name: 'Create', exact: true }).click();
	await expect.poll(async () => (await state(ari)).inSession, { timeout: 30_000 }).toBe(true);
	expect(Date.now() - started).toBeLessThan(6000);
	const fns = app.hub.io.of('/')._fns;
	fns.splice(fns.indexOf(slow), 1);
	// What Ari left behind is not on Ari's page.
	expect((await state(ari)).sessionName).toBe('Another');
});
