import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { createIn, inApp, joinIn, signIn, state } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// The page's Leave and the hub's answer to a rejoin cross: the page must not take the answer for the portal it left.
const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-leave-ack-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const files = createFileStorage(dir);
const control = { loadDelayMs: 0 };
const storage = {
	...files,
	load: async (id) => {
		if (control.loadDelayMs) await new Promise((r) => setTimeout(r, control.loadDelayMs));
		return files.load(id);
	}
};
const USERS = { ada: { id: 'u-ada', name: 'Ada' }, bo: { id: 'u-bo', name: 'Bo' } };
test.use({ hubOptions: { ruleSets: [dimmCity], authenticate: (h) => USERS[h.auth?.token], storage } });
test.afterEach(() => Object.assign(control, { loadDelayMs: 0 }));

const status = (page) => inApp(page, ({ m, g }) => ({ inSession: g(m.inSession), connection: g(m.connectionStatus), connected: m.socket?.connected }));
const isBo = (s) => s.handshake.auth?.token === 'bo';
const boSockets = (app) => [...app.hub.io.of('/').sockets.values()].filter(isBo);

/** What the hub sends to Bo's sockets reaches the page `ms` later, in order. */
const slowDown = (ms) => (socket, next) => {
	if (isBo(socket)) {
		const client = socket.client;
		const write = client.writeToEngine.bind(client);
		client.writeToEngine = (packet, opts) => void setTimeout(() => write(packet, opts), ms);
	}
	next();
};

async function table(participant, app) {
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
	return { host, bo, id };
}

test('signed in, connected but not back in: Leave pressed after the hub bound the rejoin, before its answer arrived', async ({ participant, app }) => {
	const { host, bo } = await table(participant, app);
	control.loadDelayMs = 2000;
	await app.restartHub();
	app.hub.io.of('/').use(slowDown(1500));
	await expect.poll(() => boSockets(app).some((s) => s.data.sessionId), { timeout: 20_000, intervals: [20] }).toBe(true);
	await bo.getByRole('button', { name: 'Leave Session' }).click();
	await bo.waitForTimeout(4000);
	expect((await status(bo)).inSession).toBe(false);
	expect((await state(host)).players.map((p) => p.connected)).not.toContain(true);
	expect(boSockets(app).map((s) => s.data.sessionId ?? null)).toEqual([null]);
});

test('a Leave pressed offline whose acknowledgement is lost with the connection: Connect to the same portal takes the seat', async ({ participant, app }) => {
	const { host, bo, id } = await table(participant, app);
	const slow = (socket, next) => (isBo(socket) ? setTimeout(next, 3000) : next());
	// The hub handles the Leave, but its acknowledgement never reaches the page.
	const noAck = (socket, next) => {
		if (isBo(socket)) {
			socket.use((packet, n) => {
				if (packet[0] === 'leaveSession' && typeof packet.at(-1) === 'function') packet[packet.length - 1] = () => (acked += 1);
				n();
			});
		}
		next();
	};
	let acked = 0;
	app.hub.io.of('/').use(slow);
	app.hub.io.of('/').use(noAck);
	for (const s of boSockets(app)) s.disconnect(true);
	await expect.poll(async () => (await status(bo)).connected, { intervals: [50] }).toBe(false);
	await bo.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await status(bo)).inSession).toBe(false);
	await expect.poll(() => acked, { timeout: 10_000 }).toBe(1);
	// The connection drops before the acknowledgement could arrive; it comes back by itself.
	for (const s of boSockets(app)) s.disconnect(true);
	await expect.poll(async () => (await status(bo)).connected, { timeout: 10_000 }).toBe(true);
	await bo.getByRole('button', { name: 'connect mode' }).click();
	await bo.getByLabel('Portal ID').fill(id);
	await bo.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect.poll(async () => (await status(bo)).inSession, { timeout: 10_000 }).toBe(true);
	expect((await state(host)).players.map((p) => p.connected)).toContain(true);
});
