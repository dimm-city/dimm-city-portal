// With a site sign-in the seat stays after a Leave: joining the same portal again after a Leave pressed offline during a load takes the seat.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { createIn, inApp, joinIn, signIn, state } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-authleft-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const files = createFileStorage(dir);
const control = { loadDelayMs: 0, loads: 0 };
const storage = { ...files, load: async (id) => { control.loads += 1; if (control.loadDelayMs) await new Promise((r) => setTimeout(r, control.loadDelayMs)); return files.load(id); } };
const USERS = { ada: { id: 'u-ada', name: 'Ada' }, bo: { id: 'u-bo', name: 'Bo' } };
test.use({ hubOptions: { ruleSets: [dimmCity], authenticate: (h) => USERS[h.auth?.token], storage } });
const status = (page) => inApp(page, ({ m, g }) => ({ inSession: g(m.inSession), connection: g(m.connectionStatus), connected: m.socket?.connected }));

test('signed in: left with no connection during the load, then Connect to the same portal', async ({ participant, app }) => {
	const host = await participant('ada');
	await host.goto(app.url);
	await signIn(host, 'ada');
	await createIn(host, null, 'Friday Game');
	const id = (await state(host)).sessionId;
	const bo = await participant('bo');
	await bo.goto(`${app.url}/?mode=join&session=${id}`);
	await signIn(bo, 'bo', id);
	await joinIn(bo, null);
	await expect.poll(async () => (await state(host)).players.length).toBe(1);

	control.loadDelayMs = 8000;
	await app.restartHub();
	// Bo's next handshake takes 3 s; drop Bo now, and press Leave while there is no connection.
	const slow = (socket, next) => (socket.handshake.auth?.token === 'bo' ? setTimeout(next, 3000) : next());
	app.hub.io.of('/').use(slow);
	for (const s of app.hub.io.of('/').sockets.values()) if (s.handshake.auth?.token === 'bo') s.disconnect(true);
	await expect.poll(async () => (await status(bo)).connected, { intervals: [50] }).toBe(false);
	await bo.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await status(bo)).inSession).toBe(false);
	await expect.poll(async () => (await status(bo)).connected, { timeout: 10_000 }).toBe(true);
	const fns = app.hub.io.of('/')._fns;
	fns.splice(fns.indexOf(slow), 1);
	// The load ends (the kept leave is applied; with sign-in the seat stays).
	await expect.poll(async () => (await state(host)).inSession && (await status(host)).connection, { timeout: 20_000 }).toBe('connected');
	control.loadDelayMs = 0;
	// Bo joins the same portal again.
	await bo.getByRole('button', { name: 'connect mode' }).click();
	await bo.getByLabel('Portal ID').fill(id);
	await bo.getByRole('button', { name: 'Connect', exact: true }).click();
	await bo.waitForTimeout(4000);
	expect(await status(bo)).toMatchObject({ inSession: true, connection: 'connected' });
});
