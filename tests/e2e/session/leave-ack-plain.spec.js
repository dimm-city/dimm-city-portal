import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { createSession, joinSession, state, chooseEntry } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// Without a site sign-in: the page's Leave and the hub's answer to a rejoin cross.
const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-leave-ack-plain-'));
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
test.use({ hubOptions: { ruleSets: [dimmCity], storage } });
test.afterEach(() => Object.assign(control, { loadDelayMs: 0 }));

test('connected but not back in: Leave pressed after the hub bound the rejoin, before its answer arrived', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => (await state(host)).players.length).toBe(1);
	const ariId = (await state(ari)).player.id;
	const isAri = (s) => s.handshake.auth?.playerId === ariId;
	const ariSockets = () => [...app.hub.io.of('/').sockets.values()].filter(isAri);
	control.loadDelayMs = 2000;
	await app.restartHub();
	app.hub.io.of('/').use((socket, next) => {
		if (isAri(socket)) {
			const client = socket.client;
			const write = client.writeToEngine.bind(client);
			client.writeToEngine = (packet, opts) => void setTimeout(() => write(packet, opts), 1500);
		}
		next();
	});
	await expect.poll(() => ariSockets().some((s) => s.data.sessionId), { timeout: 20_000, intervals: [20] }).toBe(true);
	await chooseEntry(ari, 'Leave table');
	await ari.waitForTimeout(4000);
	expect((await state(ari)).inSession).toBe(false);
	expect((await state(host)).players.map((p) => p.connected)).toEqual([false]);
	expect(ariSockets().map((s) => s.data.sessionId ?? null)).toEqual([null]);
});
