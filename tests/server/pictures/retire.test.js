// A sitting's sheet files leave the table with it: a fresh Start retires every file only the ended sitting's participations named
// (copy and basics) and no item names. An item's file stays, protected by the item, across a transfer too.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { world, importOn, digest, opId, png, putFile, getRaw } from '../records/recordFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { retiredFiles } from '../../../src/lib/server/files.js';
import { emitAck, addElement, imageElem } from '../fixtures.js';
import { sender, tmpDir, removeTmpDirs, until } from '../storeFixtures.js';

after(removeTmpDirs);

const onBoard = (id, file) => addElement({ ...imageElem(id), data: { ...imageElem(id).data, src: `file:${file}` } });

/** End the sitting, acknowledge it when asked, and start the next; the table's fence follows. */
async function endAndStart(t, { ack = true } = {}) {
	assert.equal((await t.end()).status, 200);
	const { header } = await t.read();
	if (ack) {
		const sent = await t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${t.table.sitting}/ack`, { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest });
		assert.equal(sent.status, 200);
	}
	const next = await t.table.send('POST', '/sittings', {});
	assert.equal(next.status, 200);
	Object.assign(t.table, { sitting: next.body.sitting, generation: next.body.generation });
	return { header, next: next.body };
}
const fileStatus = async (t, id) => (await getRaw(t, t.site.key, `/rooms/c12/files/${id}`)).status;
const handout = (t, files) => t.table.send('PUT', '/items/handout', { type: 'handout', audience: 'host', files, data: {} });

/** A storage that remembers the bytes' names it was given and can be told to fail a metadata write. */
function watched(dir) {
	const real = createFileStorage(dir);
	const w = { real, failMeta: false, saved: [], dropped: [] };
	w.storage = {
		...real,
		saveMeta: async (id, meta) => (w.failMeta ? Promise.reject(new Error('disk full')) : real.saveMeta(id, meta)),
		saveFile: async (id, name, bytes) => (w.saved.push([id, name]), real.saveFile(id, name, bytes)),
		removeFile: async (id, name) => (w.dropped.push([id, name]), real.removeFile(id, name))
	};
	return w;
}

describe('retiredFiles', () => {
	test('only files the old participations named, that no item names, and that the table holds: one a stored board overlaps too', () => {
		const items = [{ id: 'i', files: ['shared'] }];
		const targets = [{ basics: { portrait: 'file:thumb' }, sheet: { files: ['full', 'shared', 'board', 'absent'] } }, { basics: {}, sheet: null }];
		const files = new Map(['thumb', 'full', 'shared', 'board', 'other'].map((f) => [f, {}]));
		assert.deepEqual(retiredFiles(items, targets, files).sort(), ['board', 'full', 'thumb']);
	});
});

describe('a fresh Start retires the ended sitting\u2019s sheet files', () => {
	test('they are gone: unread, their id free, board material when put again; an item\u2019s file stays', async () => {
		const t = await world();
		assert.equal((await t.register('hero')).status, 200);
		assert.equal((await handout(t, ['rook'])).status, 200);
		await endAndStart(t);
		assert.equal(await fileStatus(t, 'rook-small'), 404);
		assert.equal(await fileStatus(t, 'rook'), 200, 'the item still names it');
		assert.equal((await putFile(t, t.table, 'rook-small', png(7))).status, 200, 'its id is free again');
		await t.close();
	});

	test('a transfer after the second Start carries no old sheet file, and the item\u2019s file arrives protected', async () => {
		const t = await world();
		assert.equal((await t.register('hero')).status, 200);
		assert.equal((await handout(t, ['rook'])).status, 200);
		await endAndStart(t);
		assert.equal((await t.pause()).status, 200);
		const exported = await t.exported();
		const doc = JSON.parse(exported.text);
		assert.deepEqual(doc.files.map((f) => f.id), ['rook']);
		const imp = await importOn(exported);
		assert.equal(imp.status, 200);
		const resumed = await imp.other.call(imp.site.key, 'PATCH', `/rooms/c12/sittings/${doc.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(resumed.status, 200);
		const fence = { sitting: doc.sitting, generation: resumed.body.generation };
		const gone = await imp.other.call(imp.site.key, 'DELETE', '/rooms/c12/files/rook', { op: opId(), ...fence });
		assert.equal(gone.status, 409, 'still named by the item, so still protected');
		assert.equal((await imp.other.call(imp.site.key, 'DELETE', '/rooms/c12/files/rook-small', { op: opId(), ...fence })).status, 404, 'the old sheet file is not there');
		await imp.other.close();
		await t.close();
	});

	test('an item that shares a sheet\u2019s file keeps it: audience-only, never on the board', async () => {
		const t = await world();
		assert.equal((await t.register('hero')).status, 200);
		assert.equal((await handout(t, ['rook'])).status, 200);
		await endAndStart(t);
		const host = sender(await t.sit('host', 1, 'p-host'));
		const bo = await t.sit('bo', t.bo.incarnation, 'p-bo');
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const refused = await host.send(onBoard('x', 'rook'));
		assert.equal(refused.ok, false);
		assert.match(refused.error, /belongs to an item or a participation/);
		assert.equal((await emitAck(bo, 'fileGet', { file: 'rook' })).ok, false);
		assert.equal((await emitAck(ana, 'fileGet', { file: 'rook' })).ok, false, 'the old copy\u2019s audience reads nothing now');
		assert.equal((await emitAck(await t.sit('host', 1, 'p-host'), 'fileGet', { file: 'rook' })).ok, true);
		await t.close();
	});

	test('a restart from file storage after the retiring Start: files and bytes gone, the table loads', async () => {
		const w = watched(await tmpDir());
		const t = await world({ storage: w.storage });
		assert.equal((await t.register('hero')).status, 200);
		assert.equal((await handout(t, ['rook'])).status, 200);
		await endAndStart(t);
		await t.api.hub.flush();
		const [room] = w.saved[0];
		await until(async () => (await w.real.loadFile(room, 'rook-small')) === null);
		assert.ok(await w.real.loadFile(room, 'rook'), 'the item\u2019s bytes stay');
		await t.restart();
		assert.equal((await t.view()).state, 'active');
		assert.equal(await fileStatus(t, 'rook-small'), 404);
		assert.equal(await fileStatus(t, 'rook'), 200);
		await t.close();
	});

	test('a sheet file a board stored before the disjointness rule also names is retired too: it never becomes everyone\u2019s', async () => {
		const dir = await tmpDir();
		const t = await world({ dir });
		assert.equal((await t.register('hero')).status, 200);
		await t.api.hub.flush();
		// The overlap only a table stored before the rule can hold: the host's board names a picture of the copy.
		const [stored] = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
		await createFileStorage(dir).appendCommand(stored, { id: 1, playerId: 'host', clientId: 'old', seq: 1, data: onBoard('legacy', 'rook') });
		await t.restart();
		const bo = await t.sit('bo', t.bo.incarnation, 'p-bo');
		assert.equal((await emitAck(bo, 'fileGet', { file: 'rook' })).ok, false, 'the copy protects it while its sitting lasts');
		await endAndStart(t);
		const later = await t.sit('bo', t.bo.incarnation, 'p-bo');
		assert.equal((await emitAck(later, 'fileGet', { file: 'rook' })).ok, false, 'the picture is not read by a seat outside its copy');
		assert.equal(await fileStatus(t, 'rook'), 404, 'it left with its sitting');
		await t.close();
	});

	test('a table exported between End and Start, imported, then started: the sheet files are retired there', async () => {
		const t = await world();
		assert.equal((await t.register('hero')).status, 200);
		assert.equal((await handout(t, ['rook'])).status, 200);
		assert.equal((await t.end()).status, 200);
		const exported = await t.exported();
		const imp = await importOn(exported);
		assert.equal(imp.status, 200);
		const started = await imp.other.call(imp.site.key, 'POST', '/rooms/c12/sittings', { op: opId() });
		assert.equal(started.status, 200, JSON.stringify(started.body));
		const fence = { sitting: started.body.sitting, generation: started.body.generation };
		assert.equal((await imp.other.call(imp.site.key, 'DELETE', '/rooms/c12/files/rook-small', { op: opId(), ...fence })).status, 404, 'the sheet file left');
		assert.equal((await imp.other.call(imp.site.key, 'DELETE', '/rooms/c12/files/rook', { op: opId(), ...fence })).status, 409, 'the item\u2019s stays');
		await imp.other.close();
		await t.close();
	});

	test('bytes left by a crash between the store and the delete are harmless', async () => {
		const w = watched(await tmpDir());
		const t = await world({ storage: w.storage });
		assert.equal((await t.register('hero')).status, 200);
		await endAndStart(t);
		await t.api.hub.flush();
		const [room] = w.saved[0];
		await w.real.saveFile(room, 'rook-small', png(3)); // the orphan the crash would leave
		await t.restart();
		assert.equal(await fileStatus(t, 'rook-small'), 404, 'not read');
		assert.equal((await putFile(t, t.table, 'rook-small', png(9))).status, 200, 'the id is reusable');
		await t.close();
	});

	test('a Start whose store fails leaves every file in place, and its retry retires them', async () => {
		const w = watched(await tmpDir());
		const t = await world({ storage: w.storage });
		assert.equal((await t.register('hero')).status, 200);
		assert.equal((await t.end()).status, 200);
		w.failMeta = true;
		const failed = await t.table.send('POST', '/sittings', {});
		assert.equal(failed.status, 503);
		assert.equal(await fileStatus(t, 'rook-small'), 200);
		assert.deepEqual(w.dropped, [], 'no bytes were deleted');
		w.failMeta = false;
		const next = await t.table.send('POST', '/sittings', {});
		assert.equal(next.status, 200);
		assert.equal(await fileStatus(t, 'rook-small'), 404);
		await t.api.hub.flush();
		assert.deepEqual(w.dropped.map(([, n]) => n).sort(), ['rook', 'rook-small']);
		await t.close();
	});
});

describe('the ended sitting is recoverable without those files', () => {
	test('an End awaiting acknowledgement, then a Start: header, operations and digest still read, the ack still works, no old export', async () => {
		const t = await world();
		assert.equal((await t.register('hero')).status, 200);
		await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: {} });
		const ended = (await endAndStart(t, { ack: false })).header;
		const old = ended.sitting;
		const after = await t.read(old);
		assert.equal(after.header.state, 'ended');
		assert.equal(digest(Buffer.from(after.text)), after.header.digest, 'the operations are the bytes the digest names');
		assert.equal((await getRaw(t, t.site.key, `/rooms/c12/export?sitting=${old}`)).status, 409, 'only the sitting frozen now is exported');
		assert.equal(await fileStatus(t, 'rook'), 404, 'the sheet\u2019s files are gone, so no player reads them');
		assert.equal(await fileStatus(t, 'rook-small'), 404);
		const ack = await t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${old}/ack`, { op: opId(), generation: ended.generation, finalSeq: ended.finalSeq, digest: ended.digest });
		assert.deepEqual(ack.body, { state: 'acknowledged' });
		await t.close();
	});
});

describe('the quota', () => {
	test('five sittings of ten characters with two new files each: the sixth Start frees them, and uploads and deletes work', async () => {
		const t = await world();
		// The fixture's own two files are named by nothing: delete them so each sitting holds exactly its twenty.
		for (const f of ['rook', 'rook-small']) assert.equal((await t.table.send('DELETE', `/files/${f}`)).status, 200);
		for (let sitting = 1; sitting <= 5; sitting++) {
			for (let c = 0; c < 10; c++) {
				const [thumb, full] = [`s${sitting}c${c}t`, `s${sitting}c${c}f`];
				assert.equal((await putFile(t, t.table, thumb, png(c + 1))).status, 200);
				assert.equal((await putFile(t, t.table, full, png(c + 2))).status, 200);
				const made = await t.register(`s${sitting}c${c}`, { basics: { name: 'R', portrait: `file:${thumb}` }, sheet: { type: 'test/sheet', revision: 1, files: [full], data: {} } });
				assert.equal(made.status, 200, JSON.stringify(made.body));
			}
			await endAndStart(t);
		}
		assert.equal((await putFile(t, t.table, 'fresh', png(5))).status, 200, 'the sixth sitting has room');
		assert.equal((await t.table.send('DELETE', '/files/fresh')).status, 200);
		await t.close();
	});
});

describe('a removal and a later put of the same file id', () => {
	test('a slow removal does not take the bytes a put right after it stored', async (ctx) => {
		const real = createFileStorage(await tmpDir());
		const storage = { ...real, removeFile: async (id, name) => (await new Promise((r) => setTimeout(r, 150)), real.removeFile(id, name)) };
		const t = await world({ storage });
		ctx.after(() => t.close());
		assert.equal((await putFile(t.api, t.table, 'tok', png(1))).status, 200);
		assert.equal((await t.table.send('DELETE', '/files/tok')).status, 200);
		assert.equal((await putFile(t.api, t.table, 'tok', png(2))).status, 200);
		await new Promise((r) => setTimeout(r, 400));
		assert.equal(await fileStatus(t, 'tok'), 200, 'the new bytes are still there');
	});
});
