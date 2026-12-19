// Pictures are files (design section 7, step 7): the board, an item and a participation name a file by id; no picture travels
// as a data URL, a new write that embeds one is refused, and a table saved before still shows the pictures it holds.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startApi, newSite, openTable, putFile, png, sitWith, ticketFor } from '../apiFixtures.js';
import { startHub, createSession, emitAck, received, imageElem, addElement, erase, inverse, strokeElem, post, settle } from '../fixtures.js';
import { compact, removeTmpDirs, sender, tmpDir } from '../storeFixtures.js';
import { testRuleSet } from '../testRuleSet.js';

const DATA = 'data:image/png;base64,iVBORw0KGgo=';
const picture = (id, src) => ({ ...imageElem(id), data: { ...imageElem(id).data, src } });

/** An API table with the host, ana and bo seated and connected. */
async function world(options = {}) {
	const api = await startApi({ ruleSets: [testRuleSet], ...options });
	const site = await newSite(api);
	const table = await openTable(api, site, 'c12');
	await table.seat('ana');
	await table.seat('bo');
	const sit = async (seat, person) => (await sitWith(api, ticketFor(table, seat, 1, person))).socket;
	const t = { api, site, table, host: await sit('host', 'p-host'), ana: await sit('ana', 'p-ana'), bo: await sit('bo', 'p-bo') };
	const read = (socket, id) => emitAck(socket, 'fileGet', { file: id });
	return { ...t, read, put: (id, bytes = png(1)) => putFile(api, table, id, bytes), close: () => api.close() };
}

describe('the board names a picture by its file', () => {
	test('a picture added to the board is file:<id> of a file at the table; a data URL or a file the table lacks is refused, for the host and for a player', async () => {
		const t = await world();
		const host = sender(t.host);
		const ana = sender(t.ana, 'a');
		const refused = async (who, command, match) => {
			const ack = await who.send(command);
			assert.equal(ack.ok, false, JSON.stringify(command).slice(0, 120));
			assert.match(ack.error, match);
		};
		await refused(host, addElement(picture('map', DATA)), /data URL is not accepted/);
		await refused(host, addElement(picture('map', 'file:map')), /not a file of this table/);
		await refused(host, addElement(picture('map', 'https://example.test/map.png')), /data URL is not accepted|put it as a file/);
		await refused(ana, addElement(picture('tok', DATA)), /data URL is not accepted/);
		await refused(ana, addElement(picture('tok', 'file:map')), /not a file of this table/);
		assert.equal((await t.put('map')).status, 200);
		assert.equal((await host.send(addElement(picture('map', 'file:map')))).ok, true);
		assert.equal((await ana.send(addElement(picture('tok', 'file:map')))).ok, true, 'a token is a picture too');
		// An undo of a deleted data-URL picture would put the data URL back: refused too.
		await refused(host, inverse(erase(picture('old', DATA))), /data URL is not accepted/);
		assert.equal((await host.send(erase(picture('old', DATA)))).ok, true, 'a delete only removes what is there');
		await t.close();
	});

	test('every seat reads a file the board names, and none before; it is not taken away while the board names it', async () => {
		const t = await world({ compactAfterCommands: 1 });
		await t.put('map');
		for (const who of [t.host, t.ana, t.bo]) assert.equal((await t.read(who, 'map')).ok, false, 'a file nothing names is sent to nobody');
		const host = sender(t.host);
		assert.equal((await host.send(addElement(picture('map', 'file:map')))).ok, true);
		for (const who of [t.host, t.ana, t.bo]) {
			const r = await t.read(who, 'map');
			assert.equal(r.ok, true);
			assert.equal(r.raw.type, 'image/png');
			assert.deepEqual(Buffer.from(r.raw.body), png(1));
		}
		assert.equal((await t.table.send('DELETE', '/files/map')).status, 409, 'the board names it');
		// The snapshot that no longer holds the picture frees the file.
		assert.equal((await host.send(addElement(strokeElem('s1')))).ok, true);
		await until(() => received(t.host, 'snapshotWanted').length, 'the host to be asked for a snapshot');
		await compact(t.host, host, 2, [strokeElem('s1')]);
		assert.equal((await t.table.send('DELETE', '/files/map')).status, 200);
		assert.equal((await t.read(t.ana, 'map')).ok, false);
		await t.close();
	});

	test('a snapshot names pictures as the commands do: a file of the table, or a data URL only for an element the table held before', async () => {
		const t = await world({ compactAfterCommands: 1 });
		await t.put('map');
		const host = sender(t.host);
		for (const id of ['a', 'b']) assert.equal((await host.send(addElement(strokeElem(id)))).ok, true);
		await until(() => received(t.host, 'snapshotWanted').length, 'a snapshot to be wanted');
		await assert.rejects(compact(t.host, host, 2, [picture('x', DATA)]), /data URL is not accepted/);
		await assert.rejects(compact(t.host, host, 2, [picture('y', 'file:nope')]), /not a file of this table/);
		await compact(t.host, host, 2, [picture('z', 'file:map')]);
		await t.close();
	});
});

describe('who puts a file', () => {
	test('a player puts a few pictures, for their token and a replacement or two, and takes none away', async () => {
		const t = await world();
		const put = (file, n) => emitAck(t.ana, 'filePut', { file, type: 'image/png', bytes: png(n) });
		for (const n of [1, 2, 3]) assert.equal((await put(`tok${n}`, n)).ok, true);
		const fourth = await put('tok4', 4);
		assert.equal(fourth.ok, false);
		assert.match(fourth.error, /3 pictures/);
		assert.equal((await emitAck(t.bo, 'filePut', { file: 'bo1', type: 'image/png', bytes: png(9) })).ok, true, 'each seat has its own few');
		assert.equal((await emitAck(t.host, 'filePut', { file: 'h1', type: 'image/svg+xml', bytes: Buffer.from('<svg/>') })).ok, false, 'only pictures');
		const asAna = ticketFor(t.table, 'ana', 1, 'p-ana');
		assert.equal((await t.table.send('DELETE', '/files/tok1', {}, asAna)).status, 403, 'a player takes no file away');
		await t.close();
	});

	test('what a player put is read only as the table allows: the picture of a token is the board\u2019s, an unused one is sent to nobody', async () => {
		const t = await world();
		assert.equal((await emitAck(t.ana, 'filePut', { file: 'face', type: 'image/png', bytes: png(7) })).ok, true);
		assert.equal((await t.read(t.bo, 'face')).ok, false);
		assert.equal((await post(t.ana, addElement(picture('tok', 'file:face')))).ok, true);
		assert.equal((await t.read(t.bo, 'face')).ok, true);
		await t.close();
	});
});

describe('no picture is embedded in an item or a participation', () => {
	test('an item or a participation that holds a data URL is refused, with the file named in its place accepted', async () => {
		const t = await world();
		await t.put('map');
		const embedded = { type: 'handout', audience: 'everyone', data: { title: 'Map', image: DATA } };
		const refused = await t.table.send('PUT', '/items/h1', embedded);
		assert.equal(refused.status, 400);
		assert.match(refused.body.error, /data URL is not accepted/);
		assert.equal((await t.table.send('PUT', '/items/h1', { type: 'handout', audience: 'everyone', files: ['map'], data: { title: 'Map', image: 'map' } })).status, 200);
		const updated = await t.table.send('PATCH', '/items/h1', { version: 1, data: { title: 'Map', image: DATA } });
		assert.equal(updated.status, 400);
		const put = (body) => t.table.send('PUT', '/targets/hero', { seat: 'ana', incarnation: 1, person: 'p-ana', ...body });
		assert.equal((await put({ basics: { name: 'Rook', portrait: DATA } })).status, 400);
		assert.equal((await put({ sheet: { type: 'x/sheet', revision: 1, files: [], data: { cards: [{ image: DATA }] } } })).status, 400);
		assert.equal((await put({ basics: { name: 'Rook', portrait: 'file:map' } })).status, 200);
		await t.close();
	});
});

describe('a table saved before pictures were files', () => {
	test('its data-URL pictures replay as they are, may be erased and kept in a snapshot, and no new one is added', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket, 'Old', 'Dana');
		await first.hub.flush();
		const old = { id: 1, playerId: created.player.id, clientId: 'old', seq: 1, data: addElement(picture('legacy', DATA)) };
		await first.close();
		await real.appendCommand(created.sessionId, old);

		const second = await startHub({ storage: createFileStorage(dir), compactAfterCommands: 1 });
		const socket = await second.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
		await until(() => received(socket, 'sessionJoined').length, 'the host to rejoin');
		const log = await emitAck(socket, 'commandsSince', 0);
		assert.equal(log.commands.length, 1);
		assert.equal(log.commands[0].data.data.elemData.data.src, DATA, 'read as it is');
		const host = sender(socket);
		assert.equal((await host.send(addElement(picture('fresh', DATA)))).ok, false, 'a new one is refused');
		assert.equal((await host.send(addElement(strokeElem('s1')))).ok, true);
		await until(() => received(socket, 'snapshotWanted').length, 'a snapshot to be wanted');
		await compact(socket, host, 2, [picture('legacy', DATA), strokeElem('s1')]);
		assert.equal((await host.send(erase(picture('legacy', DATA)))).ok, true);
		await second.close();
		await removeTmpDirs();
	});
});

async function until(check, what) {
	for (let i = 0; i < 400; i++) {
		if (await check()) return;
		await settle(10);
	}
	throw new Error(`timed out waiting for ${what}`);
}
