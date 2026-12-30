// The board's files and the protected files are disjoint (design section 7): a file an item or a participation names is never on the
// board, from the host or anyone, and what the board names no item or participation may name. A reveal is an item's Show.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable, putFile, png, sitWith, ticketFor } from '../apiFixtures.js';
import { received, emitAck, imageElem, addElement, erase, inverse, union, strokeElem, settle } from '../fixtures.js';
import { compact, sender, tmpDir, removeTmpDirs } from '../storeFixtures.js';
import { readExport } from '../../../src/lib/server/roomExport.js';
import { mayReadFile } from '../../../src/lib/server/files.js';
import { pictureRefusal } from '../../../src/lib/server/pictures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { testRuleSet } from '../testRuleSet.js';
import { world as recordWorld, importOn } from '../records/recordFixtures.js';

after(removeTmpDirs);

const picture = (id, src) => ({ ...imageElem(id), data: { ...imageElem(id).data, src } });
const onBoard = (id, file) => addElement(picture(id, `file:${file}`));

/** A table with the host, ana and bo connected; ana's owner-only hero (thumbnail and full portrait) and the host-only handout (its picture). */
async function world(options = {}) {
	const api = await startApi({ ruleSets: [testRuleSet], ...options });
	const site = await newSite(api);
	const table = await openTable(api, site, 'c12');
	await table.seat('ana');
	await table.seat('bo');
	const sit = async (seat, person) => (await sitWith(api, ticketFor(table, seat, 1, person))).socket;
	const t = { api, site, table, host: await sit('host', 'p-host'), ana: await sit('ana', 'p-ana'), bo: await sit('bo', 'p-bo') };
	t.read = (socket, id) => emitAck(socket, 'fileGet', { file: id });
	t.put = (id, n = 1) => putFile(api, table, id, png(n));
	t.hero = () =>
		table.send('PUT', '/targets/hero', {
			seat: 'ana', incarnation: 1, person: 'p-ana', audience: ['ana'],
			basics: { name: 'Rook', portrait: 'file:thumb' },
			sheet: { type: 'x/sheet', revision: 1, files: ['full'], data: {} }
		});
	t.handout = () => table.send('PUT', '/items/h1', { type: 'handout', audience: 'host', files: ['handout-pic'], data: { title: 'Secret' } });
	t.close = () => api.close();
	return t;
}

describe('the board never names a file an item or a participation names', () => {
	test('the reported case: the host cannot publish a sheet\u2019s portrait or a host-only handout\u2019s picture; Bo reads neither', async () => {
		const t = await world();
		for (const f of ['thumb', 'full', 'handout-pic']) await t.put(f);
		assert.equal((await t.hero()).status, 200);
		assert.equal((await t.handout()).status, 200);
		const host = sender(t.host);
		for (const f of ['thumb', 'full', 'handout-pic']) {
			const ack = await host.send(onBoard(`h-${f}`, f));
			assert.equal(ack.ok, false, f);
			assert.match(ack.error, /belongs to an item or a participation/);
			assert.equal((await t.read(t.bo, f)).ok, f === 'thumb' ? true : false, `${f}: Bo reads only the roster thumbnail (basics), never what the board would have given`);
		}
		assert.equal((await t.read(t.bo, 'full')).ok, false);
		assert.equal((await t.read(t.bo, 'handout-pic')).ok, false);
		// A player is refused the same, with the one message of a file that is not there.
		const bo = sender(t.bo, 'b');
		const a = await bo.send(onBoard('b1', 'full'));
		const b = await bo.send(onBoard('b2', 'nope'));
		assert.match(a.error, /not a file of this table/);
		assert.equal(a.error.replace(/: \w+\./, ''), b.error.replace(/: \w+\./, ''));
		await t.close();
	});

	test('a snapshot that names a protected file is refused, however deep; a clean one is kept', async () => {
		const t = await world({ compactAfterCommands: 1 });
		for (const f of ['thumb', 'full', 'handout-pic', 'map']) await t.put(f);
		await t.hero();
		await t.handout();
		const host = sender(t.host);
		for (const id of ['a', 'b']) assert.equal((await host.send(addElement(strokeElem(id)))).ok, true);
		await until(() => received(t.host, 'snapshotWanted').length, 'a snapshot to be wanted');
		await assert.rejects(compact(t.host, host, 2, [picture('x', 'file:full')]), /belongs to an item or a participation/);
		const nested = { ...strokeElem('n'), data: { inner: [picture('y', 'file:handout-pic')] } };
		await assert.rejects(compact(t.host, host, 2, [nested]), /belongs to an item or a participation/);
		await compact(t.host, host, 2, [picture('z', 'file:map')]);
		await t.close();
	});

	test('the host\u2019s command that names a protected file anywhere is refused: nested in an element, in an erase, under a union or an inverse', async () => {
		const t = await world();
		for (const f of ['thumb', 'full', 'handout-pic']) await t.put(f);
		assert.equal((await t.hero()).status, 200);
		assert.equal((await t.handout()).status, 200);
		const host = sender(t.host);
		const nested = { ...strokeElem('n'), data: { inner: [picture('y', 'file:full')] } };
		for (const command of [
			addElement(nested),
			erase(picture('ghost', 'file:handout-pic')),
			union(addElement(strokeElem('s')), erase(picture('ghost2', 'file:full'))),
			inverse(inverse(erase(picture('ghost3', 'file:full'))))
		]) {
			const ack = await host.send(command);
			assert.equal(ack.ok, false, JSON.stringify(command));
			assert.match(ack.error, /belongs to an item or a participation/);
		}
		await t.close();
	});

	test('a snapshot is checked when it is installed: a file an item names after the part was sent is refused at the end', async () => {
		const t = await world({ compactAfterCommands: 1 });
		await t.put('later');
		const host = sender(t.host);
		for (const id of ['a', 'b']) assert.equal((await host.send(addElement(strokeElem(id)))).ok, true);
		await until(() => received(t.host, 'snapshotWanted').length, 'a snapshot to be wanted');
		assert.equal((await emitAck(t.host, 'snapshotBegin', { uptoId: 2, clientId: 'c1', seq: host.seq, count: 1 })).ok, true);
		assert.equal((await emitAck(t.host, 'snapshotPart', { elements: [picture('z', 'file:later')] })).ok, true);
		assert.equal((await t.table.send('PUT', '/items/h1', { type: 'handout', audience: 'host', files: ['later'], data: {} })).status, 200);
		const end = await emitAck(t.host, 'snapshotEnd');
		assert.equal(end.ok, false);
		assert.match(end.error, /belongs to an item or a participation/);
		await t.close();
	});

	test('a snapshot\u2019s end waits for an item write that is being stored, then is refused', async () => {
		const real = createFileStorage(await tmpDir());
		const gate = { held: null, release: () => {} };
		const storage = { ...real, saveMeta: async (id, meta) => (gate.held && (await gate.held), real.saveMeta(id, meta)) };
		const t = await world({ compactAfterCommands: 1, storage });
		await t.put('later');
		const host = sender(t.host);
		for (const id of ['a', 'b']) assert.equal((await host.send(addElement(strokeElem(id)))).ok, true);
		await until(() => received(t.host, 'snapshotWanted').length, 'a snapshot to be wanted');
		assert.equal((await emitAck(t.host, 'snapshotBegin', { uptoId: 2, clientId: 'c1', seq: host.seq, count: 1 })).ok, true);
		assert.equal((await emitAck(t.host, 'snapshotPart', { elements: [picture('z', 'file:later')] })).ok, true);
		gate.held = new Promise((r) => (gate.release = () => ((gate.held = null), r())));
		const item = t.table.send('PUT', '/items/h1', { type: 'handout', audience: 'host', files: ['later'], data: {} });
		await settle(50);
		const end = emitAck(t.host, 'snapshotEnd');
		await settle(50);
		gate.release();
		assert.equal((await item).status, 200);
		const ended = await end;
		assert.equal(ended.ok, false, 'the snapshot would have put the handout\u2019s picture on the board');
		assert.match(ended.error, /belongs to an item or a participation/);
		await t.api.hub.flush();
		await t.close();
	});

	test('two snapshots waiting for the table\u2019s turn: the older one is refused once the newer is saved', async () => {
		const real = createFileStorage(await tmpDir());
		const gate = { held: null, release: () => {} };
		const storage = { ...real, saveMeta: async (id, meta) => (gate.held && (await gate.held), real.saveMeta(id, meta)) };
		const t = await world({ compactAfterCommands: 1, storage });
		const host = sender(t.host);
		for (const id of ['a', 'b', 'c']) assert.equal((await host.send(addElement(strokeElem(id)))).ok, true);
		await until(() => received(t.host, 'snapshotWanted').length, 'a snapshot to be wanted');
		gate.held = new Promise((r) => (gate.release = () => ((gate.held = null), r())));
		const item = t.table.send('PUT', '/items/h1', { type: 'note', audience: 'host', data: {} });
		await settle(50);
		const upload = async (uptoId, clientId, seq, ids) => {
			assert.equal((await emitAck(t.host, 'snapshotBegin', { uptoId, clientId, seq, count: ids.length })).ok, true);
			assert.equal((await emitAck(t.host, 'snapshotPart', { elements: ids.map(strokeElem) })).ok, true);
			return { end: emitAck(t.host, 'snapshotEnd') };
		};
		// One socket's messages arrive in order: the newer one's end is with the hub before the older one begins
		const newer = await upload(3, 'c1', host.seq, ['a', 'b', 'c']);
		const older = await upload(2, 'other', 0, ['a', 'b']);
		await settle(20);
		gate.release();
		assert.equal((await item).status, 200);
		assert.equal((await newer.end).ok, true);
		const late = await older.end;
		assert.equal(late.ok, false, 'an older snapshot would put back what the newer one dropped');
		await t.api.hub.flush();
		await t.close();
	});

	test('a public map and a player token still work; an item Show reveals the handout\u2019s picture to its audience and a Hide takes it away', async () => {
		const t = await world();
		for (const f of ['map', 'handout-pic']) await t.put(f);
		assert.equal((await sender(t.host).send(onBoard('map', 'map'))).ok, true);
		assert.equal((await t.read(t.bo, 'map')).ok, true, 'the public map is the board\u2019s');
		assert.equal((await emitAck(t.ana, 'filePut', { file: 'tok', type: 'image/png', bytes: png(5) })).ok, true);
		assert.equal((await sender(t.ana, 'a').send(onBoard('token', 'tok'))).ok, true);
		assert.equal((await t.read(t.bo, 'tok')).ok, true);
		assert.equal((await t.handout()).status, 200);
		assert.equal((await t.read(t.bo, 'handout-pic')).ok, false);
		assert.equal((await t.table.send('PATCH', '/items/h1', { audience: ['bo'], version: 1 })).status, 200);
		assert.equal((await t.read(t.bo, 'handout-pic')).ok, true, 'Show');
		assert.equal((await t.read(t.ana, 'handout-pic')).ok, false, 'only its audience');
		assert.equal((await t.table.send('PATCH', '/items/h1', { audience: 'host', version: 2 })).status, 200);
		assert.equal((await t.read(t.bo, 'handout-pic')).ok, false, 'Hide');
		await t.close();
	});
});

describe('a sheet\u2019s picture after its sitting', () => {
	test('a new sitting retires the last sitting\u2019s sheet pictures: they are gone, and a file put again under the id is board material', async () => {
		const t = await world();
		for (const f of ['thumb', 'full']) await t.put(f);
		assert.equal((await t.hero()).status, 200);
		assert.equal((await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'ended' })).status, 200);
		const next = await t.table.send('POST', '/sittings', {});
		assert.equal(next.status, 200);
		Object.assign(t.table, { sitting: next.body.sitting, generation: next.body.generation });
		const host = sender((await sitWith(t.api, ticketFor(t.table, 'host', 1, 'p-host'))).socket);
		for (const f of ['thumb', 'full']) {
			assert.equal((await host.send(onBoard(`n-${f}`, f))).ok, false, `${f} is not a file of this table`);
			assert.equal((await t.table.send('DELETE', `/files/${f}`)).status, 404, f);
		}
		await t.put('thumb', 3);
		assert.equal((await host.send(onBoard('again', 'thumb'))).ok, true, 'a new file of that id belongs to nobody');
		await t.close();
	});
});

describe('an item or a participation never names a file the board names', () => {
	test('a seat\u2019s picture an item names first is the item\u2019s: its player cannot place it; a file freed and put again is new', async () => {
		const t = await world();
		assert.equal((await emitAck(t.ana, 'filePut', { file: 'tok', type: 'image/png', bytes: png(5) })).ok, true);
		assert.equal((await t.table.send('PUT', '/items/h1', { type: 'handout', audience: 'host', files: ['tok'], data: {} })).status, 200);
		const placed = await sender(t.ana, 'a').send(onBoard('token', 'tok'));
		assert.match(placed.error, /not a file of this table/);
		const host = sender(t.host);
		assert.equal((await host.send(onBoard('h', 'tok'))).ok, false);
		assert.equal((await t.read(t.bo, 'tok')).ok, false);
		// Deleted, the item frees it; deleted, the file can be put again under its id, and the board may then name it.
		assert.equal((await t.table.send('DELETE', '/items/h1')).status, 200);
		assert.equal((await t.table.send('DELETE', '/files/tok')).status, 200);
		await t.put('tok', 2);
		assert.equal((await host.send(onBoard('h2', 'tok'))).ok, true);
		assert.equal((await t.table.send('PUT', '/items/h2', { type: 'handout', audience: 'host', files: ['tok'], data: {} })).status, 409);
		await t.close();
	});
	test('an item: put and update are refused with 409, also when the board named it once and erased it', async () => {
		const t = await world();
		for (const f of ['map', 'other']) await t.put(f);
		const host = sender(t.host);
		assert.equal((await host.send(onBoard('map', 'map'))).ok, true);
		const put = await t.table.send('PUT', '/items/h1', { type: 'handout', audience: 'host', files: ['map'], data: {} });
		assert.equal(put.status, 409);
		assert.match(put.body.error, /board names that file/);
		assert.equal((await t.table.send('PUT', '/items/h2', { type: 'handout', audience: 'host', files: ['other'], data: {} })).status, 200);
		assert.equal((await t.table.send('PATCH', '/items/h2', { version: 1, files: ['map'], data: {} })).status, 409);
		// Erased, the log still names it: still refused until a compaction frees it.
		assert.equal((await host.send(erase(picture('map', 'file:map')))).ok, true);
		const stale = await t.table.send('PUT', '/items/h3', { type: 'handout', audience: 'host', files: ['map'], data: {} });
		assert.equal(stale.status, 409);
		assert.match(stale.body.error, /next saved/);
		assert.equal((await t.read(t.bo, 'map')).ok, true, 'still the board\u2019s, and nothing protects it');
		await t.close();
	});

	test('a participation: a new one naming a file the board names, in its copy or its basics, is refused with 409', async () => {
		const t = await world();
		for (const f of ['map', 'full', 'thumb']) await t.put(f);
		assert.equal((await sender(t.host).send(onBoard('map', 'map'))).ok, true);
		const put = (id, body) => t.table.send('PUT', `/targets/${id}`, { seat: 'ana', incarnation: 1, person: 'p-ana', ...body });
		assert.equal((await put('a', { sheet: { type: 'x/sheet', revision: 1, files: ['map'], data: {} } })).status, 409);
		assert.equal((await put('b', { basics: { name: 'R', portrait: 'file:map' } })).status, 409);
		assert.equal((await put('c', { basics: { name: 'R', portrait: 'file:thumb' }, sheet: { type: 'x/sheet', revision: 1, files: ['full'], data: {} } })).status, 200);
		await t.close();
	});
});

describe('a room export keeps the two apart', () => {
	test('an export whose board names a file an item or a participation names is refused; a clean one round-trips', async () => {
		const t = await recordWorld();
		assert.equal((await t.register()).status, 200);
		assert.equal((await t.table.send('PUT', '/items/h1', { type: 'handout', audience: 'host', files: ['rook'], data: {} })).status, 200);
		assert.equal((await t.pause()).status, 200);
		const exported = await t.exported();
		const doc = JSON.parse(exported.text);
		const clean = importOn(exported);
		const bad = (board) => readExport({ ...doc, board: { ...doc.board, ...board } });
		const element = picture('e', 'file:rook-small');
		const viaElement = bad({ elements: [element] });
		assert.match(viaElement.error, /board names a file/);
		const command = { id: doc.board.uptoId + 1, playerId: 'host', clientId: 'c', seq: 1, data: addElement(picture('e', 'file:rook')) };
		assert.match(bad({ commands: [command] }).error, /board names a file/);
		const deep = (data) => bad({ commands: [{ ...command, data }] }).error;
		assert.match(deep(union(addElement(strokeElem('s')), inverse(erase(picture('e', 'file:rook'))))), /board names a file/);
		assert.match(deep(erase(picture('e', 'file:rook'))), /board names a file/, 'an erase in the history names it too');
		assert.match(bad({ elements: [{ ...strokeElem('n'), data: { inner: [picture('y', 'file:rook')] } }] }).error, /board names a file/);
		const ok = await clean;
		assert.equal(ok.status, 200, JSON.stringify(ok.body));
		await ok.other.close();
		await t.close();
	});

	test('an ended room\u2019s export, with an item\u2019s picture, imports', async () => {
		const t = await recordWorld();
		assert.equal((await t.register()).status, 200);
		assert.equal((await t.table.send('PUT', '/items/h1', { type: 'handout', audience: 'host', files: ['rook'], data: {} })).status, 200);
		assert.equal((await t.end()).status, 200);
		const exported = await t.exported();
		assert.equal(exported.status, 200);
		const ok = await importOn(exported);
		assert.equal(ok.status, 200, JSON.stringify(ok.body));
		await ok.other.close();
		await t.close();
	});
});

describe('the decisions are small and pure', () => {
	test('mayReadFile: a protected file is read only by its audiences, whatever the board names; board material by every seat', () => {
		const items = [{ id: 'h', type: 't', audience: 'host', files: ['p'], version: 1 }];
		const bo = { id: 'bo', host: false, incarnation: 1 };
		const table = { items, targets: [], board: new Set(['p', 'm']) };
		assert.equal(mayReadFile(bo, 'p', table), false, 'a stale board reference does not publish it');
		assert.equal(mayReadFile({ id: 'host', host: true, incarnation: 1 }, 'p', table), true);
		assert.equal(mayReadFile(bo, 'm', table), true);
		assert.equal(mayReadFile(bo, 'm', { ...table, targets: [{ id: 't', basics: {}, sheet: { files: ['m'] }, state: 'left', audience: ['ana'] }] }), false, 'a copy that has left still protects its files');
		const gone = { id: 't', basics: { pic: 'file:m' }, sheet: { files: ['m'] }, state: 'left', audience: 'everyone' };
		assert.deepEqual([mayReadFile(bo, 'm', { ...table, targets: [gone] }), mayReadFile({ id: 'host', host: true, incarnation: 1 }, 'm', { ...table, targets: [gone] })], [false, false], 'a departed participation grants nothing, to the host seat either');
		assert.equal(mayReadFile(bo, 'm', { ...table, targets: [gone, { ...gone, id: 'u', state: 'present' }] }), true, 'a present one naming the file does');
	});

	test('pictureRefusal: a protected file the board does not name yet is refused to every sender; an erase of one a stored table already overlaps is not', () => {
		const files = new Map([['p', {}], ['m', {}]]);
		const taken = new Set(['p']);
		const add = addElement(picture('e', 'file:p'));
		assert.match(pictureRefusal(add, files, taken, new Set()), /belongs to an item/);
		assert.match(pictureRefusal(add, files, taken, new Set(), () => true), /not a file of this table/);
		assert.equal(pictureRefusal(addElement(picture('e', 'file:m')), files, taken, new Set()), null);
		assert.match(pictureRefusal(addElement(picture('e', 'file:m')), files, taken, new Set(), () => false), /not a file of this table/);
		assert.equal(pictureRefusal(erase(picture('e', 'file:p')), files, taken, new Set(['p'])), null, 'a legacy overlap can be erased');
		assert.match(pictureRefusal(erase(picture('e', 'file:p')), files, taken, new Set()), /belongs to an item/);
	});
});

async function until(check, what) {
	for (let i = 0; i < 400; i++) {
		if (await check()) return;
		await settle(10);
	}
	throw new Error(`timed out waiting for ${what}`);
}
