// A scene the host shows is a line of the sitting's record, `scene.show` with the scene's id, where the table keeps a record.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { world } from './recordFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { CODES } from '../../../src/lib/server/codes.js';
import { MAX_RECORD_OPS } from '../../../src/lib/server/records.js';
import { emitAck, hostAndPlayer, received, startHub } from '../fixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';

after(removeTmpDirs);

/** The host of a managed table, and the scene on its table. */
async function sitHost(t) {
	const host = await t.sit('host', 1, 'p-host');
	await until(() => received(host, 'sessionJoined').length, 'the host to join');
	return { host, first: received(host, 'sessionJoined')[0][0].sceneId };
}
const shows = (ops) => ops.filter((o) => o.type === 'scene.show');

describe('the record of a table that keeps one', () => {
	test('each scene shown is a line with its id and the host as actor; the scene already there and a failed look write none', async () => {
		const t = await world();
		const { host, first } = await sitHost(t);
		const { sceneId: second } = await emitAck(host, 'sceneAdd', { name: 'Two' });
		assert.equal((await emitAck(host, 'sceneOpen', { id: second })).ok, true, 'looking at a scene shows nothing to the table');
		assert.deepEqual((await emitAck(host, 'sceneShow', { id: first })).ok, true, 'the scene already there');
		assert.equal((await emitAck(host, 'sceneShow', { id: 'none' })).ok, false);
		assert.equal((await emitAck(host, 'sceneShow', { id: second })).ok, true);
		assert.equal((await emitAck(host, 'sceneShow', { id: first })).ok, true);
		await t.pause();
		const { ops, header } = await t.read();
		assert.deepEqual(shows(ops).map((o) => o.data), [{ scene: second }, { scene: first }]);
		assert.deepEqual(shows(ops)[0].actor, { seat: 'host', incarnation: 1, person: 'p-host' });
		assert.deepEqual(ops.map((o) => o.n), ops.map((_, i) => i + 1));
		assert.equal(header.count, ops.length);
		await t.close();
	});

	test('the lines are kept through a restart', async () => {
		const dir = await tmpDir();
		const t = await world({ dir });
		const { host } = await sitHost(t);
		const { sceneId } = await emitAck(host, 'sceneAdd', { name: 'Two' });
		await emitAck(host, 'sceneShow', { id: sceneId });
		await t.restart();
		await t.pause();
		const { ops } = await t.read();
		assert.deepEqual(shows(ops).map((o) => o.data), [{ scene: sceneId }]);
		await t.close();
	});

	test('a table that keeps no record writes none', async () => {
		const dir = await tmpDir();
		const hub = await startHub({ storage: createFileStorage(dir) });
		try {
			const { host } = await hostAndPlayer(hub);
			const { sceneId } = await emitAck(host, 'sceneAdd', { name: 'Two' });
			assert.equal((await emitAck(host, 'sceneShow', { id: sceneId })).ok, true);
			await hub.hub.flush();
			const files = await readdir(dir, { recursive: true });
			assert.ok(files.some((f) => f.endsWith('scenes.3.json') || f.endsWith('meta.json')), 'the table was stored');
			assert.deepEqual(files.filter((f) => f.split('/').includes('records')), [], 'no record');
		} finally {
			await hub.close();
		}
	});

	test('a full record refuses the show and the board stays as it was', { timeout: 120_000 }, async () => {
		const t = await world();
		assert.equal((await t.register('hero', { audience: 'everyone' })).status, 200);
		assert.equal((await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'everyone', data: {} })).status, 200);
		const { host, first } = await sitHost(t);
		const { sceneId: second } = await emitAck(host, 'sceneAdd', { name: 'Two' });
		for (let version = 1; ; version++) {
			const r = await t.table.send('PATCH', '/items/note', { version, data: { n: version } });
			if (r.status !== 200) break;
			assert.ok(version < MAX_RECORD_OPS, 'the record fills');
		}
		const refused = await emitAck(host, 'sceneShow', { id: second });
		assert.deepEqual([refused.ok, refused.code], [false, CODES.recordFull]);
		assert.match(refused.error, /record is full/);
		assert.equal(received(host, 'sceneChanged').length, 0, 'no page was moved');
		const late = await t.sit('host', 1, 'p-host');
		await until(() => received(late, 'sessionJoined').length, 'the host to come back');
		assert.equal(received(late, 'sessionJoined')[0][0].sceneId, first, 'the first scene is still on the table');
		await t.pause();
		assert.deepEqual(shows((await t.read()).ops), []);
		await t.close();
	});
});
