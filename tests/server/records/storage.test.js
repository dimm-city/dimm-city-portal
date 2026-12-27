import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { world, png, getRaw, opId } from './recordFixtures.js';
import { newSite, startApi } from '../apiFixtures.js';
import { emitAck, post, received, strokeElem, addElement, until } from '../fixtures.js';
import { testRuleSet } from '../testRuleSet.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';

after(removeTmpDirs);

/** The one table folder under `dir`, and what it holds. */
async function tableDir(dir) {
	const [name] = (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
	return path.join(dir, name);
}

/** Each file of a table folder (not the subfolders) and when it was last written. A file still being written (`.tmp`) is left out: it is renamed at any moment. */
async function filesOf(room) {
	const names = (await fs.readdir(room, { withFileTypes: true })).filter((e) => e.isFile() && !e.name.endsWith('.tmp')).map((e) => e.name);
	return Object.fromEntries(await Promise.all(names.map(async (n) => [n, (await fs.stat(path.join(room, n))).mtimeMs])));
}

describe('a table’s parts in files of their own', () => {
	test('a chat line and a roll rewrite the chat and the rolls but not the sheets; a sheet change rewrites the sheets and no stale file is left', async () => {
		const dir = await tmpDir();
		const t = await world({ dir });
		assert.equal((await t.register('hero')).status, 200);
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await t.api.hub.flush();
		const room = await tableDir(dir);
		const before = await filesOf(room);
		const sheets = Object.keys(before).find((n) => n.startsWith('targets.'));
		assert.ok(sheets, 'the sheets have a file');
		assert.ok(!(await fs.readFile(path.join(room, 'meta.json'), 'utf8')).includes('Ghost Step'), 'meta.json holds no sheet');
		assert.deepEqual(await emitAck(ana, 'sendChat', { op: crypto.randomUUID(), text: 'hello' }), { ok: true });
		ana.emit('requestDiceRoll', { expression: '1d6' });
		await until(() => received(ana, 'diceRollResult').length, 'the roll');
		await t.api.hub.flush();
		const after = await filesOf(room);
		assert.equal(after[sheets], before[sheets], 'the sheets file is not written again');
		assert.ok(Object.keys(after).some((n) => n.startsWith('chat.') && !(n in before)), 'the chat has a new file');
		assert.ok(Object.keys(after).some((n) => n.startsWith('diceRolls.') && !(n in before)), 'the rolls have a new file');
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } })).status, 200);
		await t.api.hub.flush();
		const changed = await filesOf(room);
		const next = Object.keys(changed).filter((n) => n.startsWith('targets.'));
		assert.equal(next.length, 1, 'one sheets file');
		assert.notEqual(next[0], sheets, 'the sheet change wrote the sheets');
		const parts = Object.keys(changed).filter((n) => /^[a-zA-Z]+\.\d+\.json$/.test(n)).map((n) => n.split('.')[0]);
		assert.deepEqual(parts, [...new Set(parts)], 'one file a part, the one before it removed');
		await t.restart();
		assert.equal((await t.view()).targets[0].values.ap, 3, 'the sheet reads back');
		await t.close();
	});

	test('the last seat leaving writes the table’s small fields and no part', async () => {
		const dir = await tmpDir();
		const t = await world({ dir });
		assert.equal((await t.register('hero')).status, 200);
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		assert.deepEqual(await emitAck(ana, 'sendChat', { op: crypto.randomUUID(), text: 'hello' }), { ok: true });
		await t.api.hub.flush();
		const room = await tableDir(dir);
		const before = await filesOf(room);
		await new Promise((r) => setTimeout(r, 20)); // a later write has a later time
		ana.disconnect();
		await until(async () => (await filesOf(room))['meta.json'] !== before['meta.json'], 'the leaving to be stored');
		await t.api.hub.flush();
		const after = await filesOf(room);
		for (const [name, at] of Object.entries(before)) if (name !== 'meta.json') assert.equal(after[name], at, `${name} is not written again`);
		await t.close();
	});

	test('the sweep and the room list read a stored table’s small fields alone: no load, no record', async () => {
		const real = createFileStorage(await tmpDir());
		const reads = [];
		const storage = { ...real, load: (id) => (reads.push('load'), real.load(id)), loadRecord: (...a) => (reads.push('record'), real.loadRecord(...a)) };
		const t = await world({ storage });
		assert.equal((await t.register('hero')).status, 200);
		await t.restart();
		reads.length = 0;
		assert.deepEqual(await t.api.hub.sweep(Date.now()), { ended: [], deleted: [] });
		const list = await t.api.call(t.api.operator, 'GET', '/rooms');
		assert.deepEqual(list.body.rooms.find((r) => r.room === 'c12')?.state, 'active');
		assert.deepEqual(reads, [], 'nothing but meta.json was read');
		await t.close();
	});

	test('export and import round-trip through the files, and a delete removes every file', async () => {
		const t = await world({ dir: await tmpDir() });
		assert.equal((await t.register('hero')).status, 200);
		assert.equal((await t.pause()).status, 200);
		const exported = await t.exported();
		await t.close();
		const dir = await tmpDir();
		const other = await startApi({ ruleSets: [testRuleSet], storage: createFileStorage(dir) });
		const site = await newSite(other);
		const imported = await other.hub.handler(new Request('http://portal.test/api/rooms/c12/export', { method: 'PUT', headers: { authorization: `Bearer ${site.key}`, 'content-type': 'application/json' }, body: exported.bytes }), { base: '/api' });
		assert.equal(imported.status, 200);
		await other.hub.flush();
		await other.close();
		const again = await startApi({ ruleSets: [testRuleSet], storage: createFileStorage(dir) });
		const view = (await again.call(again.operator, 'GET', '/rooms/c12')).body;
		assert.deepEqual([view.targets.length, view.targets[0].values.ap], [1, 4], 'the imported sheet is read back from its file');
		const room = await tableDir(dir);
		assert.ok(Object.keys(await filesOf(room)).some((n) => n.startsWith('targets.')));
		assert.equal((await again.call(site.key, 'DELETE', '/rooms/c12')).status, 200);
		await again.hub.flush();
		await assert.rejects(fs.stat(room), { code: 'ENOENT' }, 'the folder and every file in it are gone');
		await again.close();
	});
});

/**
 * Watch the data folder's writes: each `sync` (of a file or a folder, by its path under `dir`) and each `rename`, in order. The hub's
 * modules import `node:fs/promises` by name, which `syncBuiltinESMExports` brings in line with the object changed here.
 * @param {string} dir
 */
function watchDisk(dir) {
	/** @type {string[][]} */
	const log = [];
	const fsp = createRequire(import.meta.url)('node:fs').promises;
	const { open, rename } = fsp;
	fsp.open = async (/** @type {any} */ file, /** @type {any[]} */ ...rest) => {
		const handle = await open(file, ...rest);
		const sync = handle.sync.bind(handle);
		handle.sync = async () => {
			log.push(['sync', path.relative(dir, String(file))]);
			return sync();
		};
		return handle;
	};
	fsp.rename = async (/** @type {any} */ from, /** @type {any} */ to) => {
		log.push(['rename', path.relative(dir, String(from)), path.relative(dir, String(to))]);
		return rename(from, to);
	};
	syncBuiltinESMExports();
	return {
		log,
		restore() {
			Object.assign(fsp, { open, rename });
			syncBuiltinESMExports();
		}
	};
}

/** A folder's name has no dot here: a table's id, or the data folder itself (''). @param {string} name */
const isFolder = (name) => !path.basename(name).includes('.');

describe('what is synced to the disk', () => {
	test('a file is synced before a name points at it; only the writes a site or a host relies on sync their folder', async () => {
		const dir = await tmpDir();
		const disk = watchDisk(dir);
		/** @type {any} */
		let t;
		try {
			t = await world({ dir });
			assert.equal((await t.register('hero')).status, 200);
			const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
			const host = await t.sit('host', 1, 'p-host');
			await t.api.hub.flush();
			const written = async (/** @type {() => Promise<unknown>} */ act) => {
				disk.log.length = 0;
				await act();
				await t.api.hub.flush();
				return [...disk.log];
			};
			/** Every rename's file was synced before it, and every part `meta.json` names now was synced before its rename. @param {string[][]} log @param {string} part */
			const safe = (log, part) => {
				const named = log.findIndex(([what, , to]) => what === 'rename' && to.endsWith('meta.json'));
				assert.ok(named >= 0, `${part}: meta.json is replaced`);
				for (const [i, [what, from]] of log.entries()) {
					if (what === 'rename') assert.ok(log.slice(0, i).some(([w, f]) => w === 'sync' && f === from), `${part}: ${from} is synced before its rename`);
				}
				assert.ok(log.slice(0, named).some(([w, f]) => w === 'sync' && path.basename(f).startsWith(`${part}.`)), `${part}: the new part is synced before meta.json names it`);
			};
			const folders = (/** @type {string[][]} */ log) => log.filter(([w, f]) => w === 'sync' && isFolder(f)).length;
			const chat = await written(async () => assert.deepEqual(await emitAck(ana, 'sendChat', { op: crypto.randomUUID(), text: 'hello' }), { ok: true }));
			safe(chat, 'chat');
			assert.equal(folders(chat), 0, 'a chat line syncs no folder');
			const fog = await written(async () => assert.deepEqual(await emitAck(host, 'fogAdd', { op: 'cover' }), { ok: true }));
			safe(fog, 'fog');
			assert.equal(folders(fog), 0, 'a fog stroke syncs no folder');
			const command = await written(async () => assert.equal((await post(host, addElement(strokeElem('s1')))).ok, true));
			assert.deepEqual(command.filter(([w]) => w === 'sync'), [], 'a board command syncs nothing');
			const roll = await written(async () => {
				ana.emit('requestDiceRoll', { expression: '1d6' });
				await until(() => received(ana, 'diceRollResult').length, 'the roll');
			});
			assert.ok(folders(roll) > 0, 'a roll the record holds');
			assert.ok(folders(await written(async () => assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } })).status, 200))) > 0, 'a site call');
			assert.ok(folders(await written(async () => assert.equal((await t.pause()).status, 200))) > 0, 'a Pause');
		} finally {
			disk.restore();
			await t?.close();
		}
	});

	test('a new part a power loss cut short, which meta.json does not name, does not stop the table loading', async () => {
		const dir = await tmpDir();
		const storage = createFileStorage(dir);
		const id = 'AAAAAAAAAAAAAAAA';
		await storage.saveMeta(id, { name: 'T', chat: [{ id: 1, text: 'kept' }] }, true);
		const { parts } = JSON.parse(await fs.readFile(path.join(dir, id, 'meta.json'), 'utf8'));
		// What a write that did not reach its rename leaves: the next part's file, empty.
		await fs.writeFile(path.join(dir, id, `chat.${parts.chat + 1}.json`), '');
		const loaded = await createFileStorage(dir).load(id);
		assert.deepEqual(loaded?.meta.chat, [{ id: 1, text: 'kept' }]);
	});
});

describe('what a stop leaves behind is removed later', () => {
	test('a deleted table whose folder was not removed loses it at the next start', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let removals = 0;
		let failing = true;
		const storage = { ...real, remove: async (id) => (removals++, failing ? Promise.reject(new Error('disk gone')) : real.remove(id)) };
		const t = await world({ storage });
		const room = await tableDir(dir);
		void t.api.call(t.site.key, 'DELETE', '/rooms/c12');
		await until(() => removals > 0, 'the removal to be tried');
		failing = false;
		assert.ok(await fs.stat(room), 'the folder is still there');
		await t.restart();
		await t.api.hub.ready;
		await assert.rejects(fs.stat(room), { code: 'ENOENT' });
		await t.close();
	});

	test('the record a close discarded, left by a removal that failed, goes when the table is next loaded', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let failing = true;
		const storage = { ...real, removeRecord: async (...a) => (failing ? Promise.reject(new Error('disk gone')) : real.removeRecord(...a)) };
		const t = await world({ storage });
		assert.equal((await t.register('hero')).status, 200);
		const record = path.join(await tableDir(dir), 'records', `${t.table.sitting}.ndjson`);
		assert.ok(await fs.stat(record));
		assert.equal((await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' })).status, 200);
		failing = false;
		await t.restart();
		assert.ok(await fs.stat(record), 'still there after the failed removal');
		assert.equal((await t.view()).state, 'closed');
		await until(async () => !(await fs.stat(record).catch(() => null)), 'the record to be removed');
		await t.close();
	});
	test('an acknowledged record, left by a removal that failed, goes when the table is next loaded', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let failing = true;
		const storage = { ...real, removeRecord: async (...a) => (failing ? Promise.reject(new Error('disk gone')) : real.removeRecord(...a)) };
		const t = await world({ storage });
		assert.equal((await t.register('hero')).status, 200);
		const record = path.join(await tableDir(dir), 'records', `${t.table.sitting}.ndjson`);
		assert.equal((await t.end()).status, 200);
		const { header } = await t.read();
		const ack = { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest };
		assert.equal((await t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${t.table.sitting}/ack`, ack)).body.state, 'acknowledged');
		failing = false;
		await t.restart();
		assert.ok(await fs.stat(record), 'still there after the failed removal');
		assert.equal((await t.read()).header.state, 'acknowledged');
		await until(async () => !(await fs.stat(record).catch(() => null)), 'the record to be removed');
		await t.close();
	});
});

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
