// Every room this Portal can export, its import takes: the import limit is the sum of what each part of an export can be at
// the limits the hub holds a table to (`importLimit`, roomExport.js), and a table driven to those limits goes round.
import { test, describe } from 'node:test';
import { constants } from 'node:buffer';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable, putFile, png, getRaw, opId, sitWith, ticketFor } from '../apiFixtures.js';
import { addElement, strokeElem, emitAck } from '../fixtures.js';
import { sender } from '../storeFixtures.js';
import { EXPORT_BOUNDS, MAX_FOG_JSON, MAX_GENERATIONS, MAX_SEAT_IDS, importLimit } from '../../../src/lib/server/roomExport.js';
import { MAX_TABLE_COPY_BYTES, MAX_TARGETS } from '../../../src/lib/server/targets.js';
import { MAX_ITEMS, MAX_ITEM_IDS, MAX_ITEM_JSON } from '../../../src/lib/server/items.js';
import { MAX_FILES, MAX_FILE_BYTES, MAX_TABLE_FILE_BYTES } from '../../../src/lib/server/files.js';
import { MAX_RECORD_BYTES, MAX_RECORD_OPS } from '../../../src/lib/server/records.js';
import { MAX_SCENE_NOTES, MAX_SCENES } from '../../../src/lib/server/scenes.js';

const bytes = (/** @type {unknown} */ v) => Buffer.byteLength(JSON.stringify(v)) + 1; // and the comma after it
/** A string of `n` characters that JSON writes as six bytes each: the most a character can be. */
const worst = (n) => '\u0001'.repeat(n);
const seats = Array.from({ length: 64 }, (_, i) => `s${i}`.padEnd(64, 'x'));

describe('each part of an export is at most its bound', () => {
	test('a participation without its copy and basics, at its limits', () => {
		const t = {
			id: 'p'.repeat(128), seat: seats[0], incarnation: Number.MAX_SAFE_INTEGER, person: worst(128), state: 'present',
			audience: seats, inc: Object.fromEntries(seats.map((s) => [s, Number.MAX_SAFE_INTEGER])),
			values: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`v${i}`.padEnd(32, 'x'), -1.234567890123456e-300])),
			rev: Number.MAX_SAFE_INTEGER, audienceVersion: Number.MAX_SAFE_INTEGER, predecessor: 'q'.repeat(128), followedBy: 'r'.repeat(128),
			sheet: null, basics: {}
		};
		assert.ok(bytes(t) <= EXPORT_BOUNDS.targetRest, `${bytes(t)}`);
	});

	test('an item at its limits, and the id of a deleted one', () => {
		const data = '\u20ac'.repeat(MAX_ITEM_JSON - 2); // a string of 9998 characters: 10 000 of JSON, three bytes each
		const item = {
			id: worst(128), type: worst(64), audience: seats, inc: Object.fromEntries(seats.map((s) => [s, Number.MAX_SAFE_INTEGER])),
			audiences: Array.from({ length: 67 }, () => worst(128)), files: Array.from({ length: 16 }, () => 'f'.repeat(128)), version: Number.MAX_SAFE_INTEGER, data
		};
		assert.ok(bytes(item) <= EXPORT_BOUNDS.item, `${bytes(item)}`);
		assert.ok(bytes(worst(128)) <= EXPORT_BOUNDS.goneItem);
	});

	test('a file\u2019s entry, a seat, a generation, a token', () => {
		assert.ok(bytes({ id: 'f'.repeat(128), type: 'image/jpeg', sha256: `sha256:${'0'.repeat(64)}`, data: '' }) + 4 <= EXPORT_BOUNDS.fileEntry);
		assert.ok(bytes({ id: seats[0], incarnation: Number.MAX_SAFE_INTEGER, name: worst(60), host: false }) <= EXPORT_BOUNDS.seat);
		assert.ok(bytes([seats[0], Number.MAX_SAFE_INTEGER]) <= EXPORT_BOUNDS.seatId);
		assert.ok(bytes({ id: `g-${'0'.repeat(64)}`, firstN: MAX_RECORD_OPS, lastN: MAX_RECORD_OPS }) <= EXPORT_BOUNDS.generation);
		assert.ok(bytes(seats[0]) + bytes(worst(128)) <= EXPORT_BOUNDS.token);
	});

	test('a line of the record is written at most twice over, with its quotes', () => {
		const line = JSON.stringify({ text: '"\\'.repeat(1000) + '\u20ac'.repeat(100) });
		assert.ok(bytes(line) <= 2 * Buffer.byteLength(line) + 3);
	});

	test('the import limit is at least the sum of every part at its limit, and grows with the board', () => {
		const b = EXPORT_BOUNDS;
		const board = 1_000_000;
		const sum =
			(MAX_TABLE_FILE_BYTES * 4) / 3 + MAX_FILES * b.fileEntry +
			MAX_TABLE_COPY_BYTES + MAX_TARGETS * b.targetRest +
			MAX_ITEMS * b.item + MAX_ITEM_IDS * b.goneItem +
			2 * MAX_RECORD_BYTES + 3 * MAX_RECORD_OPS + MAX_GENERATIONS * b.generation +
			2 * 2.25 * board + 65 * b.token + MAX_SCENES * 65 * (b.token + b.seatId) + // the board on the table, and the scenes set aside: one board together
			MAX_SCENES * bytes(worst(MAX_SCENE_NOTES)) + // the notes of every scene, at their longest
			MAX_FOG_JSON + 65 * b.seat + MAX_SEAT_IDS * b.seatId + b.fixed;
		assert.ok(importLimit(board) >= sum);
		assert.equal(importLimit(2 * board) - importLimit(board), 2 * 2.25 * board);
	});
});

describe('a table at its limits goes round', () => {
	const big = (mark, size) => Buffer.concat([png(mark), Buffer.alloc(size - png(mark).length)]);
	// A sheet of just under its 100 000 bytes. The budget is 20 MB, which 200 participations alone just reach: a gift list of about
	// 1 MB is put first, so the budget refuses a copy before the count of participations does.
	const sheet = (i) => ({ type: 'test/sheet', revision: 1, files: [], data: { note: `${i}`.padEnd(99_900, 'x') } });
	const gifts = Array.from({ length: 100 }, (_, i) => ({ id: `g${i}`, name: `Gift ${i}`, data: { note: 'g'.repeat(9_800) } }));

	test('files at 50 MB, copies at their budget with a chain of returns: it exports, imports on another Portal and resumes with the same digest; one more copy is refused and changes nothing', { timeout: 120_000 }, async () => {
		const api = await startApi({ maxLogBytes: 1_000_000 });
		const site = await newSite(api);
		const table = await openTable(api, site, 'c12');
		await table.seat('ana');
		for (let i = 0; i < MAX_TABLE_FILE_BYTES / MAX_FILE_BYTES; i++) assert.equal((await putFile(api, table, `f${i}`, big(i, MAX_FILE_BYTES))).status, 200);

		assert.equal((await table.send('PUT', `/sittings/${table.sitting}/gifts`, { gifts })).status, 200);
		const put = (id, body) => table.send('PUT', `/targets/${id}`, { seat: 'ana', incarnation: 1, person: 'p-ana', ...body });
		// A chain: a character leaves and returns three times, each return holding its predecessor's copy again.
		assert.equal((await put('chain-0', { sheet: sheet(0), values: { hp: 3 } })).status, 200);
		for (let i = 1; i <= 3; i++) {
			assert.equal((await table.send('DELETE', `/targets/chain-${i - 1}`)).status, 200);
			assert.equal((await put(`chain-${i}`, { predecessor: `chain-${i - 1}` })).status, 200);
		}
		let n = 0;
		let refused;
		while (!refused) {
			const r = await put(`t${n}`, { sheet: sheet(n), values: { hp: 3 } });
			if (r.status === 413) refused = r;
			else assert.equal(r.status, 200, JSON.stringify(r.body));
			n += 1;
		}
		assert.match(refused.body.error, /sheets, basics and gift list/);
		const view = (await api.call(site.key, 'GET', '/rooms/c12')).body;
		assert.equal(view.targets.length, 4 + n - 1, 'the refused one is not there');
		assert.equal((await table.send('PUT', '/targets/chain-4', { seat: 'ana', incarnation: 1, person: 'p-ana', predecessor: 'chain-3' })).status, 409, 'chain-3 is still present');
		await table.send('DELETE', '/targets/chain-3');
		assert.equal((await table.send('PUT', '/targets/chain-4', { seat: 'ana', incarnation: 1, person: 'p-ana', predecessor: 'chain-3' })).status, 413, 'a return counts its copy again');

		const paused = await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' });
		assert.equal(paused.status, 200, 'a Pause at capacity');
		const exported = await getRaw(api, site.key, `/rooms/c12/export?sitting=${table.sitting}`);
		assert.equal(exported.status, 200);
		assert.ok(exported.bytes.length > (MAX_TABLE_FILE_BYTES * 4) / 3, `${exported.bytes.length} bytes: the files as base64 and more`);
		assert.ok(exported.bytes.length <= importLimit(1_000_000));

		const other = await startApi({ maxLogBytes: 1_000_000 });
		const otherSite = await newSite(other);
		const response = await other.hub.handler(
			new Request(`http://portal.test/api/rooms/c12/export`, { method: 'PUT', headers: { authorization: `Bearer ${otherSite.key}`, 'content-type': 'application/json' }, body: exported.bytes }),
			{ base: '/api' }
		);
		assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
		const there = (await other.call(otherSite.key, 'GET', `/rooms/c12/sittings/${table.sitting}/record`)).body;
		const here = (await api.call(site.key, 'GET', `/rooms/c12/sittings/${table.sitting}/record`)).body;
		assert.equal(there.digest, here.digest);
		assert.equal(there.count, here.count);
		const resumed = await other.call(otherSite.key, 'PATCH', `/rooms/c12/sittings/${table.sitting}`, { op: opId(), generation: table.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		await other.close();
		await api.close();
	});
});

describe('a board at its bound goes round', () => {
	// The default bound of the board (`maxLogBytes`) is what the import limit is computed from, so a table with the board full
	// at that bound exports to something the other Portal's import takes, and resumes there with the same digest.
	test('the board filled to the default bound: it exports, imports on a second Portal, has the same digest and resumes', { timeout: 120_000 }, async () => {
		const options = {};
		const api = await startApi(options, { maxHttpBufferSize: 10e6 });
		const site = await newSite(api);
		const table = await openTable(api, site, 'c12');
		await table.seat('ana');
		const host = (await sitWith(api, ticketFor(table, 'host', 1, 'p-host'))).socket;
		const send = sender(host).send;
		let accepted = 0;
		let refused;
		for (let i = 0; !refused; i++) {
			const ack = await send(addElement({ ...strokeElem(`s${i}`), loadSaveData: { pad: 'x'.repeat(900_000) } }));
			if (ack.ok) accepted += 1;
			else refused = ack;
		}
		assert.match(refused.error, /size limit/);
		assert.ok(accepted >= 16, `${accepted} commands of 900 000 bytes: the board holds about 16 MiB`);
		assert.deepEqual(await emitAck(host, 'fogAdd', { op: 'paint', width: 4, points: [[1, 2]] }), { ok: true });

		assert.equal((await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' })).status, 200);
		const exported = await getRaw(api, site.key, `/rooms/c12/export?sitting=${table.sitting}`);
		assert.equal(exported.status, 200);
		assert.ok(exported.bytes.length > 16_000_000, `${exported.bytes.length} bytes: the board is in it`);
		assert.ok(exported.bytes.length <= importLimit(16 * 1024 * 1024), 'within what an import takes');
		assert.ok(importLimit(16 * 1024 * 1024) < constants.MAX_STRING_LENGTH / 2, 'a string a Portal can read whole, with room for the copies of it');

		const other = await startApi(options, { maxHttpBufferSize: 10e6 });
		const otherSite = await newSite(other);
		const response = await other.hub.handler(
			new Request('http://portal.test/api/rooms/c12/export', { method: 'PUT', headers: { authorization: `Bearer ${otherSite.key}`, 'content-type': 'application/json' }, body: exported.bytes }),
			{ base: '/api' }
		);
		assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
		const there = (await other.call(otherSite.key, 'GET', `/rooms/c12/sittings/${table.sitting}/record`)).body;
		const here = (await api.call(site.key, 'GET', `/rooms/c12/sittings/${table.sitting}/record`)).body;
		assert.equal(there.digest, here.digest);
		assert.equal(there.export.digest, here.export.digest);
		const resumed = await other.call(otherSite.key, 'PATCH', `/rooms/c12/sittings/${table.sitting}`, { op: opId(), generation: table.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		await other.close();
		await api.close();
	});
});
