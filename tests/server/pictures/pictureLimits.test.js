// A picture is at most MAX_FILE_BYTES (5 MB), a table's files at most MAX_TABLE_FILE_BYTES (50 MB), by HTTP and by the socket.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable, getRaw, putFile, png, sitWith, ticketFor } from '../apiFixtures.js';
import { addElement, emitAck, fenceOf, imageElem } from '../fixtures.js';
import { sender } from '../storeFixtures.js';
import { testRuleSet } from '../testRuleSet.js';
import { MAX_FILE_BYTES, MAX_FILES, MAX_PLAYERS_FILES, MAX_PLAYERS_FILE_BYTES, MAX_TABLE_FILE_BYTES, PICTURE_REFUSAL, isPicture } from '../../../src/lib/server/files.js';

/** A picture of exactly `size` bytes. */
const big = (mark, size) => Buffer.concat([png(mark), Buffer.alloc(size - png(mark).length)]);

async function world() {
	// As the site's server sets it (server.js): the default of Socket.IO, 1 MB, cannot carry a picture of 5 MB.
	const api = await startApi({ ruleSets: [testRuleSet] }, { maxHttpBufferSize: 10e6 });
	const site = await newSite(api);
	const table = await openTable(api, site, 'c12');
	await table.seat('ana');
	const sit = async (seat, person) => (await sitWith(api, ticketFor(table, seat, 1, person))).socket;
	return { api, site, table, host: await sit('host', 'p-host'), ana: await sit('ana', 'p-ana'), close: () => api.close() };
}

describe('the limits follow from the constants', () => {
	test('5 MB a file, 100 files and 50 MB a table; the players hold half', () => {
		assert.deepEqual([MAX_FILE_BYTES, MAX_FILES, MAX_TABLE_FILE_BYTES], [5_000_000, 100, 50_000_000]);
		assert.deepEqual([MAX_PLAYERS_FILES, MAX_PLAYERS_FILE_BYTES], [50, 25_000_000]);
		assert.equal(isPicture('image/png', big(1, MAX_FILE_BYTES)), true);
		assert.equal(isPicture('image/png', big(1, MAX_FILE_BYTES + 1)), false);
		assert.match(PICTURE_REFUSAL, /at most 5 MB/);
	});
});

describe('a picture of 5 MB', () => {
	test('is accepted by HTTP, and 5 MB and a byte is refused', async () => {
		const t = await world();
		assert.equal((await putFile(t.api, t.table, 'five', big(1, MAX_FILE_BYTES))).status, 200);
		const over = await putFile(t.api, t.table, 'over', big(2, MAX_FILE_BYTES + 1));
		assert.equal(over.status, 413);
		await t.close();
	});

	test('is accepted by the socket, and 5 MB and a byte is refused with the limit said', async () => {
		const t = await world();
		const put = (who, file, bytes) => emitAck(who, 'filePut', { file, type: 'image/png', bytes });
		assert.equal((await put(t.host, 'five', big(1, MAX_FILE_BYTES))).ok, true);
		const over = await put(t.host, 'over', big(2, MAX_FILE_BYTES + 1));
		assert.equal(over.ok, false);
		assert.match(over.error, /at most 5 MB/);
		await t.close();
	});

	test('a player may put one by the socket too, and the table is full at 50 MB: one more byte is refused with the total said', async () => {
		const t = await world();
		assert.equal((await emitAck(t.ana, 'filePut', { file: 'tok', type: 'image/png', bytes: big(3, MAX_FILE_BYTES) })).ok, true);
		for (let i = 0; i < MAX_TABLE_FILE_BYTES / MAX_FILE_BYTES - 1; i++) assert.equal((await putFile(t.api, t.table, `m${i}`, big(10 + i, MAX_FILE_BYTES))).status, 200);
		const full = await putFile(t.api, t.table, 'one-more', png(99));
		assert.equal(full.status, 413);
		assert.match(full.body.error, /50 MB in all/);
		await t.close();
	});

	test('at a full table the host\u2019s next picture frees their own that nothing names any more: never one in use, one just put, or the site\u2019s', async (ctx) => {
		const t = await world();
		const put = (file, mark, size = MAX_FILE_BYTES) => emitAck(t.host, 'filePut', { file, type: 'image/png', bytes: big(mark, size) });
		const now = Date.now;
		const long = ctx.mock.method(Date, 'now', () => now() - 11 * 60_000);
		for (const [i, file] of ['map', 'letter', 'old-1', 'old-2'].entries()) assert.equal((await put(file, 10 + i)).ok, true);
		for (let i = 0; i < 5; i++) assert.equal((await putFile(t.api, t.table, `site-${i}`, big(20 + i, MAX_FILE_BYTES))).status, 200);
		assert.equal((await sender(t.host).send(addElement({ ...imageElem('m'), data: { ...imageElem('m').data, src: 'file:map' } }))).ok, true);
		assert.equal((await emitAck(t.host, 'itemPut', { ...fenceOf(t.host), op: 'letter', item: { id: 'i', type: 'note', audience: 'host', data: { title: 'A letter', picture: 'letter' }, files: ['letter'] } })).ok, true);
		assert.equal((await put('new-1', 30)).ok, true);

		// Put a moment ago, a picture may still be on its way to the board
		const early = await put('new-2', 31);
		assert.match(early.error, /50 MB in all/);

		long.mock.restore();
		assert.equal((await put('new-2', 31)).ok, true);
		// The oldest went, and no more than the new one needed
		const left = [];
		for (const file of ['map', 'letter', 'old-1', 'old-2', 'site-0', 'new-1', 'new-2']) if ((await getRaw(t.api, t.site.key, `/rooms/c12/files/${file}`)).status === 200) left.push(file);
		assert.deepEqual(left, ['map', 'letter', 'old-2', 'site-0', 'new-1', 'new-2']);
		await t.close();
	});
});
