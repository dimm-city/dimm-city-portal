import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { io as connectClient } from 'socket.io-client';
import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, state } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// The hub keeps its sessions in a directory of its own, which every process that loads this file removes on exit.
const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
test.use({ hubOptions: { ruleSets: [dimmCity], storage: createFileStorage(dir) } });

/** Roll on `socket` (or by `emit`) with the hub's dice forced to `value` for its time only; resolves with the hub's result. */
async function forcedRoll(socket, value, emit) {
	const got = new Promise((resolve) => socket.once('diceRollResult', resolve));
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

test('a hub restarted with a clock that is behind: the control follows the roll the hub made last', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const creds = await ari.evaluate((id) => JSON.parse(localStorage.getItem('dc-portal:' + id)), id);
	const connect = async () => {
		const socket = connectClient(app.url, { path: '/portal-hub', forceNew: true, transports: ['websocket'], auth: { sessionId: id, ...creds } });
		await new Promise((resolve) => socket.once('sessionJoined', resolve));
		return socket;
	};
	const other = await connect();
	await inApp(ari, ({ m }) => {
		window.__joins = 0;
		m.socket.on('sessionJoined', () => window.__joins++);
	});

	// Ari shows Surreal. Another connection of the seat then rolls a 20 (next Lucid) that Ari's page has rolling when the hub restarts.
	await forcedRoll(other, 1, () => inApp(ari, ({ m }) => m.requestDiceRoll('1d20{success}')));
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.diceNext)), { timeout: 15_000 }).toBe('Surreal');
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.rollBusy))).toBe(false);
	await forcedRoll(other, 20, () => other.emit('requestDiceRoll', { expression: '1d20{success}' }));
	other.disconnect();

	// The new process's clock is 20 s behind. A roll made after the restart has an earlier time than the one before it.
	const realNow = Date.now;
	await app.restartHub();
	Date.now = () => realNow() - 20_000;
	try {
		await expect.poll(() => ari.evaluate(() => window.__joins), { timeout: 20_000 }).toBe(1);
		await expect.poll(() => inApp(ari, ({ m, g }) => g(m.diceNext)), { timeout: 15_000 }).toBe('Lucid');
		await expect.poll(() => inApp(ari, ({ m, g }) => g(m.rollBusy))).toBe(false);
		// A natural 1 now: the hub's next is Surreal, whatever the clocks say.
		const again = await connect();
		await forcedRoll(again, 1, () => inApp(ari, ({ m }) => m.requestDiceRoll('1d20{success}')));
		await expect.poll(async () => (await state(ari)).diceRolls.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
		await expect.poll(() => inApp(ari, ({ m, g }) => g(m.diceNext)), { timeout: 15_000 }).toBe('Surreal');
		again.disconnect();
	} finally {
		Date.now = realNow;
	}
});
