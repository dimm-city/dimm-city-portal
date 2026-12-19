import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { createSession, elements, inApp, joinSession, state } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// The hub keeps its sessions in a directory of its own, which every process that loads this file removes on exit.
const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
test.use({ hubOptions: { ruleSets: [dimmCity], storage: createFileStorage(dir) } });

/** What the hub holds: the snapshot's last command id and the retained commands after it. */
const hubCommands = (page) =>
	inApp(page, async ({ m }) => {
		const ask = (since) => new Promise((resolve) => m.socket.emit('commandsSince', since, resolve));
		const uptoId = (await ask(0)).snapshot?.uptoId ?? 0;
		let retained = 0;
		for (let since = uptoId; ; ) {
			const answer = await ask(since);
			retained += answer.commands?.length ?? 0;
			if (!answer.hasMore || !answer.commands.length) break;
			since = answer.commands.at(-1).id;
		}
		return uptoId + retained;
	});

/** Slow down what one player's connection posts, so a restart can come between two groups of a scene load. */
function delayPosts(app, playerId, ms) {
	const delay = { ms };
	const install = (socket) =>
		socket.use((packet, next) => {
			if (packet[0] !== 'postCommand' || socket.data.playerId !== playerId || !delay.ms) return next();
			setTimeout(next, delay.ms);
		});
	app.hub.io.of('/').sockets.forEach(install);
	app.hub.io.on('connection', install);
	return delay;
}

test('a scene load cut by a hub restart stops posting from the editor that is gone', async ({ participant, app }, testInfo) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	// Three elements that are each a group of their own.
	const big = (n) => ({
		name: 'stroke',
		zIndex: n,
		id: `scene-${n}`,
		loadSaveData: {},
		data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: `M${n * 50},0${'l1,1'.repeat(40000)}` }]
	});
	const file = testInfo.outputPath('scene.json');
	writeFileSync(file, JSON.stringify({ format: 'dimm-city-scene', version: 1, name: 'x', elements: [big(1), big(2), big(3)], fog: [] }));
	const before = await hubCommands(host);
	const delay = delayPosts(app, (await state(host)).player.id, 1500);
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), host.getByRole('button', { name: 'Load scene' }).click()]);
	await chooser.setFiles(file);

	// The restart comes after the first group has reached the hub and before the load is over.
	await expect.poll(() => hubCommands(host), { timeout: 15_000 }).toBeGreaterThan(before);
	delay.ms = 0;
	await app.restartHub();

	for (const page of [host, ari]) {
		await expect
			.poll(() => inApp(page, ({ m, g }) => g(m.inSession) && g(m.connectionStatus) === 'connected' && g(m.canvasCurrent)), { timeout: 30_000 })
			.toBe(true);
	}
	// The editor that was loading is gone: nothing it had left is posted, and everyone shows the hub's elements.
	await host.waitForTimeout(5000);
	const shown = async (page) => (await elements(page)).map((e) => e.id).sort();
	const held = await shown(host);
	expect(await shown(ari)).toEqual(held);
});
