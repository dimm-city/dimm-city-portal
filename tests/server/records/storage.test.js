import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { world, png, getRaw, opId } from './recordFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';

after(removeTmpDirs);

/** The one table folder under `dir`, and what it holds. */
async function tableDir(dir) {
	const [name] = (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
	return path.join(dir, name);
}

describe('where a record is kept', () => {
	test('a sitting’s operations are appended to a file of their own, the bytes served, and the table’s metadata does not hold them', async () => {
		const dir = await tmpDir();
		const t = await world({ dir });
		await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: {} });
		await t.register('hero');
		await t.pause();
		const { text } = await t.read();
		const room = await tableDir(dir);
		const meta = await fs.readFile(path.join(room, 'meta.json'), 'utf8');
		const stored = await fs.readFile(path.join(room, 'records', `${t.table.sitting}.ndjson`), 'utf8');
		assert.equal(stored.split('\n').filter(Boolean).map((l) => `${l}\n`).join(''), text, 'the file holds the lines as served');
		assert.ok(!meta.includes('"type":"target.put"'), 'the metadata holds no operation');
		await t.close();
	});

	test('an operation whose metadata could not be written is not in the record after a restart, and the next one takes its n', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let fail = false;
		const storage = { ...real, saveMeta: async (id, meta) => (fail ? Promise.reject(new Error('disk full')) : real.saveMeta(id, meta)) };
		const t = await world({ storage });
		await t.register('hero');
		fail = true;
		assert.equal((await t.table.send('PUT', '/items/lost', { type: 'x', audience: 'host', data: {} })).status, 503);
		fail = false;
		assert.equal((await t.table.send('PUT', '/items/kept', { type: 'x', audience: 'host', data: {} })).status, 200);
		await t.restart();
		await t.pause();
		const { header, ops, text } = await t.read();
		assert.deepEqual(ops.map((o) => [o.n, o.type, o.data.item ?? null]).slice(-2), [[3, 'target.put', null], [4, 'item.put', 'kept']]);
		assert.ok(!text.includes('lost'));
		assert.equal(header.count, 4);
		await t.close();
	});

	test('a Start is not refused for sittings the site has not acknowledged yet', async () => {
		const t = await world();
		for (let i = 0; i < 21; i++) {
			assert.equal((await t.end()).status, 200);
			const started = await t.api.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId() });
			assert.equal(started.status, 200, `Start ${i + 2}`);
			Object.assign(t.table, { sitting: started.body.sitting, generation: started.body.generation });
		}
		await t.close();
	});

	test('the files, the rule-set pin and a record survive a restart in the middle of a sitting', async () => {
		const dir = await tmpDir();
		const t = await world({ dir });
		await t.register('hero');
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } })).status, 200);
		await t.restart();
		assert.deepEqual((await t.view()).ruleset, { name: 'test', version: '1.0.0' });
		assert.deepEqual((await getRaw(t.api, t.site.key, '/rooms/c12/files/rook-small')).bytes, png(1));
		assert.deepEqual((await getRaw(t.api, t.asAna(), '/rooms/c12/files/rook')).bytes, png(0));
		const next = await t.act('hero', 'test/spend', { input: { ap: 1 } });
		assert.deepEqual([next.status, next.body.rev], [200, 3], 'the pinned rule set acts after the restart');
		await t.pause();
		const { ops } = await t.read();
		assert.deepEqual(ops.filter((o) => o.type === 'action').map((o) => o.n), [4, 5], 'n runs on across the restart');
		await t.close();
	});
});
