// A full record never leaves access open (design section 5a, "The reserve"): ordinary operations stop at the record's
// ordinary budget, the cap minus a reserve for each present participation, seat and item, and past it only reductions are
// recorded. Also each refusal a site must tell apart carries its `code` (`codes.js`).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { world, putFile, png, opId } from './recordFixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { startApi, newSite } from '../apiFixtures.js';
import { testRuleSet } from '../testRuleSet.js';
import { CODES } from '../../../src/lib/server/codes.js';
import { FIELD_MAX, MAX_RECORD_BYTES, MAX_RECORD_OPS, REDUCTION_LINE_MAX, append, hidesItem, narrowsTarget, newRecord, reserveOf, takes } from '../../../src/lib/server/records.js';
import { MAX_FILE_BYTES, MAX_TABLE_FILE_BYTES } from '../../../src/lib/server/files.js';
import { readExport } from '../../../src/lib/server/roomExport.js';
import { decideItem } from '../../../src/lib/server/items.js';
import { decideTarget } from '../../../src/lib/server/targets.js';
import { createSeatTicket, verifySeatTicket, ticketSecret } from '../../../src/lib/server/token.js';
import { emitAck, fenceOf, addElement, strokeElem, received } from '../fixtures.js';
import { until as waitFor } from '../storeFixtures.js';

after(removeTmpDirs);

const NO_COST = { abilityId: 'ab-207', revision: 3, actionId: 'act-2' };
/** The table the site team reproduced: `hero` shared with everyone, the item `note` shown to everyone, seats ana and bo. */
const HELD = { participations: 1, seats: 2, items: 1 };
const RESERVE = reserveOf(HELD);
/** Operations the record holds before the test starts: two seats, the registration and the item. */
const SETUP = 4;

async function fullTable(options = {}) {
	const t = await world(options);
	assert.equal((await t.register('hero', { audience: 'everyone' })).status, 200);
	assert.equal((await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'everyone', data: {} })).status, 200);
	t.version = 1;
	/** An ordinary operation: a new version of the item's data. */
	t.update = async () => {
		const r = await t.table.send('PATCH', '/items/note', { version: t.version, data: { n: t.version } });
		if (r.status === 200) t.version = r.body.version;
		return r;
	};
	/** A large ordinary operation: an adjustment whose note is as long as an input may be (about 4 500 bytes of line). */
	t.big = () => t.act('hero', 'test/adjust-spend', { ref: NO_COST, input: { debit: {}, reason: 'x'.repeat(3900) } });
	return t;
}

/** Repeat `op` until it is refused; resolves with the refusal and how many were accepted. */
async function until(op) {
	for (let accepted = 0; ; accepted++) {
		const r = await op();
		if (r.status !== 200) return { refused: r, accepted };
	}
}

/** What the site team asked for: past the ordinary budget, these three and no more are what is recorded. */
async function reductions(t) {
	const narrow = opId();
	const first = await t.table.send('PATCH', '/targets/hero', { op: narrow, audience: ['ana'], expect: 1 });
	assert.deepEqual(first.body, { ok: true, target: 'hero', audienceVersion: 2 }, 'narrowed to the owner and the host');
	const retry = await t.table.send('PATCH', '/targets/hero', { op: narrow, audience: ['ana'], expect: 1 });
	assert.deepEqual(retry, first, 'a retry of an accepted reduction answers the first answer');
	assert.equal((await t.table.send('PATCH', '/targets/hero', { audience: 'everyone', expect: 2 })).body.code, CODES.recordFull, 'a widening is ordinary');
	assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200, 'a departure');
	assert.equal((await t.table.send('DELETE', '/seats/bo')).status, 200, 'a seat removed');
	return narrow;
}

const typesOf = (ops) => ops.map((o) => o.type);

describe('a full record never leaves access open', () => {
	test('at the operations budget: ordinary operations are refused with record_full; narrowing, a departure, a seat removal and hiding and removing an item are accepted and recorded', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		const { refused, accepted } = await until(t.update);
		assert.equal(accepted, MAX_RECORD_OPS - RESERVE.ops - SETUP, 'the ordinary budget is the cap less the reserve');
		assert.deepEqual([refused.status, refused.body.code], [409, CODES.recordFull]);
		assert.match(refused.body.error, /record is full/);
		assert.equal((await t.table.send('PUT', '/seats/cy', { name: 'Cy' })).body.code, CODES.recordFull, 'a new seat is ordinary');
		assert.equal((await t.table.send('PATCH', '/items/note', { audience: ['ana'], version: t.version })).body.code, CODES.recordFull, 'a narrowing that is not to the owner alone is ordinary');

		const narrow = await reductions(t);
		assert.equal((await t.table.send('PATCH', '/items/note', { audience: 'host', version: 1 })).status, 200, 'a Hide');
		assert.equal((await t.table.send('PATCH', '/items/note', { audience: 'everyone', version: t.version + 1 })).body.code, CODES.recordFull, 'a Show is ordinary');
		assert.equal((await t.table.send('DELETE', '/items/note')).status, 200, 'an item removed');

		const paused = await t.pause();
		assert.equal(paused.status, 200, 'a Pause at capacity');
		const { header, ops } = await t.read();
		assert.ok(header.count <= MAX_RECORD_OPS && header.count >= MAX_RECORD_OPS - RESERVE.ops);
		assert.deepEqual(typesOf(ops).slice(-5), ['target.audience', 'target.left', 'seat.delete', 'item.audience', 'item.removed']);
		assert.equal(ops.filter((o) => o.op === narrow).length, 1, 'the retry was not recorded again');
		assert.equal(ops.filter((o) => o.type === 'target.audience').length, 1);
		await t.close();
	});

	test('at the byte budget: large operations are refused with record_full, the same reductions are accepted, and the record stays within 8 000 000 bytes', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		const { refused } = await until(t.big);
		assert.deepEqual([refused.status, refused.body.code], [409, CODES.recordFull]);
		// The refusal made the record reductions-only: a small ordinary operation is refused too, whatever bytes are left.
		assert.equal((await t.update()).body.code, CODES.recordFull);
		await reductions(t);
		assert.equal((await t.table.send('PATCH', '/items/note', { audience: 'host', version: 1 })).status, 200);
		assert.equal((await t.table.send('DELETE', '/items/note')).status, 200);
		await t.pause();
		const { ops, text } = await t.read();
		assert.ok(Buffer.byteLength(text) - ops.length <= MAX_RECORD_BYTES, 'the cap is the hard ceiling');
		assert.ok(Buffer.byteLength(text) - ops.length > MAX_RECORD_BYTES - reserveOf(HELD).bytes - 6000, 'the ordinary budget was used up to the reserve');
		assert.ok(ops.length < MAX_RECORD_OPS - RESERVE.ops, 'by bytes, not by operations');
		assert.deepEqual(typesOf(ops).slice(-5), ['target.audience', 'target.left', 'seat.delete', 'item.audience', 'item.removed']);
		await t.close();
	});

	test('a registration, a seat or an item that would not leave its own reserve is refused with record_full, while an ordinary operation that adds none still fits', { timeout: 120_000 }, async () => {
		const nearly = async () => {
			const t = await fullTable();
			for (let i = 0; i < MAX_RECORD_OPS - RESERVE.ops - SETUP - 1; i++) assert.equal((await t.update()).status, 200);
			return t;
		};
		const adds = {
			participation: (t) => t.register('hero2', { audience: 'everyone' }),
			seat: (t) => t.table.send('PUT', '/seats/cy', { name: 'Cy' }),
			item: (t) => t.table.send('PUT', '/items/other', { type: 'handout', audience: 'everyone', data: {} })
		};
		for (const [what, add] of Object.entries(adds)) {
			const t = await nearly();
			const refused = await add(t);
			assert.deepEqual([what, refused.status, refused.body.code], [what, 409, CODES.recordFull], 'it needs its own reserve kept');
			assert.equal((await t.update()).body.code, CODES.recordFull, 'and the record takes reductions only from then on');
			await t.close();
		}
		const t = await nearly();
		assert.equal((await t.update()).status, 200, 'the last ordinary slot is still there');
		assert.equal((await t.update()).body.code, CODES.recordFull);
		await t.pause();
		assert.equal((await t.read()).header.count, MAX_RECORD_OPS - RESERVE.ops);
		await t.close();
	});

	test('after a restart the reserve still holds: ordinary operations are refused, the reductions are accepted', { timeout: 120_000 }, async () => {
		const dir = await tmpDir();
		const t = await fullTable({ dir });
		await until(t.update);
		await t.restart();
		assert.equal((await t.update()).body.code, CODES.recordFull);
		assert.equal((await t.register('hero2', { audience: 'everyone' })).body.code, CODES.recordFull);
		await reductions(t);
		await t.close();
	});

	test('after an export and an import on another Portal the reserve still holds, and a Resume there accepts the reductions', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		await until(t.update);
		assert.equal((await t.pause()).status, 200);
		const exported = await t.exported();
		assert.equal(exported.status, 200);
		const other = await startApi({ ruleSets: [testRuleSet] });
		const site = await newSite(other);
		const imported = await other.hub.handler(new Request('http://portal.test/api/rooms/c12/export', { method: 'PUT', headers: { authorization: `Bearer ${site.key}`, 'content-type': 'application/json' }, body: exported.bytes }), { base: '/api' });
		assert.equal(imported.status, 200, JSON.stringify(await imported.clone().json()));
		const sitting = t.table.sitting;
		const resumed = await other.call(site.key, 'PATCH', `/rooms/c12/sittings/${sitting}`, { op: opId(), generation: t.table.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		const send = (method, path, body) => other.call(site.key, method, `/rooms/c12${path}`, { op: opId(), sitting, generation: resumed.body.generation, ...body });
		const ordinary = await send('PATCH', '/items/note', { version: t.version, data: { again: true } });
		assert.deepEqual([ordinary.status, ordinary.body.code], [409, CODES.recordFull]);
		assert.equal((await send('PATCH', '/targets/hero', { audience: ['ana'], expect: 1 })).status, 200);
		assert.equal((await send('DELETE', '/targets/hero', {})).status, 200);
		assert.equal((await send('DELETE', '/seats/bo', {})).status, 200);
		await other.close();
		await t.close();
	});

	test('Pause, Resume, End and a close work at capacity', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		await until(t.update);
		assert.equal((await t.pause()).status, 200, 'Pause');
		assert.equal((await t.resume()).status, 200, 'Resume');
		assert.equal((await t.update()).body.code, CODES.recordFull, 'still full in the new generation');
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200, 'a departure in it');
		assert.equal((await t.end()).status, 200, 'End');
		const ended = await t.read();
		assert.equal(ended.header.state, 'ended');
		await t.close();

		const c = await fullTable();
		await until(c.update);
		const closed = await c.api.call(c.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		assert.equal(closed.status, 200, JSON.stringify(closed.body));
		assert.equal(closed.body.state, 'closed');
		await c.close();
	});
});

describe('the codes of the refusals a site must tell apart', () => {
	test('record_full: the ordinary budget; and sitting_paused, sitting_ended, stale_generation, room_closed', async () => {
		const t = await fullTable();
		const old = t.table.generation;
		await t.pause();
		const paused = await t.update();
		assert.deepEqual([paused.status, paused.body.code], [409, CODES.sittingPaused]);
		await t.resume();
		const stale = await t.table.send('PATCH', '/items/note', { version: 1, data: {}, generation: old });
		assert.deepEqual([stale.status, stale.body.code], [409, CODES.staleGeneration]);
		const elsewhere = await t.table.send('PATCH', '/items/note', { version: 1, data: {}, sitting: 'no-such-sitting' });
		assert.deepEqual([elsewhere.status, elsewhere.body.code], [409, CODES.staleGeneration], 'another sitting than the current one');
		await t.end();
		const ended = await t.update();
		assert.deepEqual([ended.status, ended.body.code], [409, CODES.sittingEnded]);
		assert.equal((await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' })).status, 200);
		const closed = await t.update();
		assert.deepEqual([closed.status, closed.body.code], [409, CODES.roomClosed]);
		const view = await t.api.call(t.site.key, 'PUT', '/rooms/c12', { name: 'x' });
		assert.equal(view.body.code, CODES.roomClosed, 'a change of a closed table');
		await t.close();
	});

	test('stale_audience_version', async () => {
		const t = await fullTable();
		const stale = await t.table.send('PATCH', '/targets/hero', { audience: ['ana'], expect: 7 });
		assert.deepEqual([stale.status, stale.body.code, stale.body.audienceVersion], [409, CODES.staleAudienceVersion, 1]);
		await t.close();
	});

	test('files_full: by count and by bytes', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		const { refused } = await until(() => putFile(t.api, t.table, `f${Math.random().toString(36).slice(2)}`, png(1)));
		assert.deepEqual([refused.status, refused.body.code], [413, CODES.filesFull]);
		await t.close();
		const b = await fullTable();
		const big = (mark) => Buffer.concat([png(mark), Buffer.alloc(MAX_FILE_BYTES - png(mark).length)]);
		for (let i = 0; i < MAX_TABLE_FILE_BYTES / MAX_FILE_BYTES - 1; i++) assert.equal((await putFile(b.api, b.table, `big${i}`, big(i))).status, 200);
		const over = await putFile(b.api, b.table, 'one-more', big(99)); // the table's two small pictures count too
		assert.deepEqual([over.status, over.body.code], [413, CODES.filesFull]);
		await b.close();
	});

	test('copy_budget_full', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		// The budget is 20 MB of UTF-8 and a sheet at most 100 000 bytes, so 200 participations alone just reach it: a gift list
		// of about 1 MB first, then sheets of 99 900 bytes until the budget refuses one (before the 200 participations are reached).
		const gifts = Array.from({ length: 100 }, (_, i) => ({ id: `g${i}`, name: `Gift ${i}`, data: { note: 'g'.repeat(9_800) } }));
		assert.equal((await t.table.send('PUT', `/sittings/${t.table.sitting}/gifts`, { gifts })).status, 200);
		const sheet = (i) => ({ type: 'test/sheet', revision: 1, files: [], data: { note: `${i}`.padEnd(99_900, 'x') } });
		const { refused } = await until(() => t.table.send('PUT', `/targets/c${Math.random().toString(36).slice(2)}`, { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', sheet: sheet(1), values: { hp: 1 } }));
		assert.deepEqual([refused.status, refused.body.code], [413, CODES.copyBudgetFull]);
		await t.close();
	});
});

describe('the reserve is pure arithmetic over fixed worst-case lines', () => {
	/** A line as long as a line of that type can be: every free field at its limit, each character of a free text six bytes. */
	const worstLine = (type, target, data) =>
		append({ ...newRecord('g'), count: MAX_RECORD_OPS - 1 }, {
			seq: Number.MAX_SAFE_INTEGER, op: '\u0001'.repeat(FIELD_MAX.op), generation: 'g'.repeat(FIELD_MAX.generation), at: new Date(0).toISOString(), actor: { seat: 's'.repeat(FIELD_MAX.seat), incarnation: Number.MAX_SAFE_INTEGER, person: '\ud800'.repeat(FIELD_MAX.person) }, type, ...(target ? { target: 't'.repeat(FIELD_MAX.target) } : {}), data
		}).line;

	test('no reduction line the hub can write is longer than the maximum the reserve assumes, an imported seat id of 128 included', () => {
		const seat = 's'.repeat(128); // what an import takes (`roomExport.js`): the hub's own seats are 64
		const item = '"'.repeat(64) + '\\'.repeat(64); // escaped as two bytes each; a control character as six
		const lines = {
			'target.audience': worstLine('target.audience', true, { audience: [seat], audienceVersion: Number.MAX_SAFE_INTEGER }),
			'target.left': worstLine('target.left', true, {}),
			'seat.delete': worstLine('seat.delete', false, { seat, incarnation: Number.MAX_SAFE_INTEGER }),
			'item.audience': worstLine('item.audience', false, { item: '\u001f'.repeat(128), audience: 'host', version: Number.MAX_SAFE_INTEGER }),
			'item.removed': worstLine('item.removed', false, { item: '\u0000'.repeat(128) })
		};
		for (const [type, line] of Object.entries(lines)) assert.ok(Buffer.byteLength(line) <= REDUCTION_LINE_MAX[type], `${type}: ${Buffer.byteLength(line)} <= ${REDUCTION_LINE_MAX[type]}`);
		assert.ok(Buffer.byteLength(worstLine('item.removed', false, { item })) <= REDUCTION_LINE_MAX['item.removed']);
	});

	test('the field limits the reserve assumes are the validators’ own: one more is refused everywhere', async () => {
		const count = () => 1;
		const players = new Map([['host', { id: 'host', host: true, incarnation: 1 }], ['ana', { id: 'ana', host: false, incarnation: 1 }]]);
		const session = { items: new Map(), itemsGone: new Set(), players, files: new Map(), targets: new Map() };
		const item = (id) => decideItem(session, 'put', { item: { id, type: 'handout', audience: 'host' } }, count);
		assert.ok(!('error' in item('\u0001'.repeat(FIELD_MAX.item))));
		assert.equal(item('\u0001'.repeat(FIELD_MAX.item + 1)).status, 400, 'an item id');
		const target = (id) => decideTarget(session, 'put', { target: id, seat: 'ana', incarnation: 1 }, count);
		assert.ok(!('error' in target('t'.repeat(FIELD_MAX.target))));
		assert.equal(target('t'.repeat(FIELD_MAX.target + 1)).status, 400, 'a participation id');
		assert.equal(target('\u00e9').status, 400, 'a participation id is ASCII');
		const key = 'k'.repeat(43);
		const claims = (person) => ({ site: 's', portal: 'p', room: 'r', sitting: 's', generation: 'g', seat: 'ana', incarnation: 1, person, name: 'Ana' });
		assert.ok(verifySeatTicket(createSeatTicket(claims('\u0001'.repeat(FIELD_MAX.person)), key), ticketSecret(key)));
		assert.throws(() => createSeatTicket(claims('p'.repeat(FIELD_MAX.person + 1)), key), 'a person');

		const t = await world();
		assert.equal((await t.table.send('PUT', '/items/a', { op: '\u0001'.repeat(FIELD_MAX.op), type: 'handout', audience: 'host', data: {} })).status, 200);
		assert.equal((await t.table.send('PUT', '/items/b', { op: 'o'.repeat(FIELD_MAX.op + 1), type: 'handout', audience: 'host', data: {} })).status, 400, 'an operation id');
		assert.equal((await t.table.send('PUT', `/seats/${'s'.repeat(65)}`, { name: 'S' })).status, 400, 'a seat id the hub puts');
		await t.pause();
		const doc = JSON.parse((await t.exported()).text);
		const withSeat = (id) => readExport({ ...doc, seats: [...doc.seats, { id, incarnation: 1, name: 'S', host: false }] });
		assert.ok(!('error' in withSeat('s'.repeat(FIELD_MAX.seat))), 'an imported seat id of 128');
		assert.match(/** @type {any} */ (withSeat('s'.repeat(FIELD_MAX.seat + 1))).error, /a seat/);
		assert.match(/** @type {any} */ (readExport({ ...doc, generation: 'g'.repeat(FIELD_MAX.generation + 1) })).error, /generation/);
		await t.close();
	});

	test('the reserve is two lines for each participation, one for each seat, two for each item, and a reduction longer than its maximum is not taken', () => {
		const r = reserveOf({ participations: 3, seats: 2, items: 4 });
		assert.equal(r.ops, 2 * 3 + 2 + 2 * 4);
		assert.equal(r.bytes, 3 * (REDUCTION_LINE_MAX['target.audience'] + REDUCTION_LINE_MAX['target.left']) + 2 * REDUCTION_LINE_MAX['seat.delete'] + 4 * (REDUCTION_LINE_MAX['item.audience'] + REDUCTION_LINE_MAX['item.removed']));
		const rec = { ...newRecord('g'), count: MAX_RECORD_OPS - 1, bytes: 10 };
		assert.equal(takes(rec, '{}', { participations: 0, seats: 0, items: 0 }, null), true);
		assert.equal(takes(rec, '{}', { participations: 1, seats: 0, items: 0 }, null), false, 'an ordinary line must leave the reserve');
		assert.equal(takes(rec, '{}', { participations: 1, seats: 0, items: 0 }, 'target.left'), true, 'a reduction needs the cap only');
		assert.equal(takes({ ...rec, count: MAX_RECORD_OPS }, '{}', { participations: 0, seats: 0, items: 0 }, 'target.left'), false, 'the cap is the ceiling');
		assert.equal(takes(rec, 'x'.repeat(REDUCTION_LINE_MAX['target.left'] + 1), { participations: 0, seats: 0, items: 0 }, 'target.left'), false, 'a reduction line is held to its maximum');
	});

	test('what is a final narrowing: to the owner (its seat at its incarnation) when the owner was in it, or to the host alone, from an audience that was not final', () => {
		/** Ana's participation, played from ana at incarnation 1; a list audience at the incarnations given (1 by default). */
		const at = (audience, inc = {}) => ({ seat: 'ana', incarnation: 1, audience, ...(Array.isArray(audience) ? { inc: Object.fromEntries(audience.map((s) => [s, inc[s] ?? 1])) } : {}) });
		assert.equal(narrowsTarget(at('everyone'), at(['ana'])), true);
		assert.equal(narrowsTarget(at(['ana', 'bo']), at(['ana'])), true);
		assert.equal(narrowsTarget(at(['ana', 'bo']), at('host')), true);
		assert.equal(narrowsTarget(at(['bo']), at('host')), true);
		assert.equal(narrowsTarget(at(['bo']), at(['ana'])), false, 'it would let the owner in: ordinary');
		assert.equal(narrowsTarget(at(['ana', 'bo'], { ana: 2 }), at(['ana'])), false, 'the owner was not in it: ana at another incarnation is not the owner');
		assert.equal(narrowsTarget(at('everyone'), at(['ana'], { ana: 2 })), false, 'ana at another incarnation is not the owner: not final');
		assert.equal(narrowsTarget(at(['ana'], { ana: 2 }), at('host')), true, 'the seat at another incarnation was not final');
		assert.equal(narrowsTarget(at(['ana']), at('host')), false, 'already final: one reduction a participation');
		assert.equal(narrowsTarget(at(['ana']), at(['ana'])), false, 'no change');
		assert.equal(narrowsTarget(at('host'), at('host')), false, 'no change');
		assert.equal(narrowsTarget(at('everyone'), at(['ana', 'bo'])), false, 'narrower, but not final: ordinary');
		assert.equal(narrowsTarget(at(['ana']), at('everyone')), false, 'a widening');
		assert.equal(narrowsTarget(at('host'), at(['ana'])), false, 'a widening');
		assert.equal(hidesItem({ audience: 'everyone' }, { audience: 'host' }), true);
		assert.equal(hidesItem({ audience: ['ana'] }, { audience: 'host' }), true);
		assert.equal(hidesItem({ audience: 'host' }, { audience: 'host' }), false);
		assert.equal(hidesItem({ audience: 'everyone' }, { audience: ['ana'] }), false);
	});
});

describe('past the budget a reduction never lets anyone in', () => {
	test('a participation shared with bo alone is not "narrowed" to its owner past the budget: that is ordinary; to the host alone it is the reduction', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		assert.equal((await t.register('other', { audience: ['bo'] })).status, 200);
		await until(t.update);
		const widen = await t.table.send('PATCH', '/targets/other', { audience: ['ana'], expect: 1 });
		assert.deepEqual([widen.status, widen.body.code], [409, CODES.recordFull], 'ana would be let in');
		assert.equal((await t.table.send('PATCH', '/targets/other', { audience: 'host', expect: 1 })).status, 200);
		const again = await t.table.send('PATCH', '/targets/other', { audience: 'host', expect: 2 });
		assert.deepEqual(again.body, { ok: true, target: 'other', audienceVersion: 2 }, 'final already: no second reduction, answered as done, unchanged');
		await t.close();
	});

	test('a participation whose seat came back as a new incarnation, its audience that seat, still has its final narrowing past the budget', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		const back = await t.table.send('PUT', '/seats/ana', { name: 'Ana' });
		assert.equal(back.body.incarnation, t.ana.incarnation + 1);
		// The new holder of ana is not hero's owner: this audience is not final, and lets someone other than the owner in.
		assert.equal((await t.table.send('PATCH', '/targets/hero', { audience: ['ana'], expect: 1 })).status, 200);
		await until(t.update);
		const hidden = await t.table.send('PATCH', '/targets/hero', { audience: 'host', expect: 2 });
		assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
		await t.close();
	});
});

describe('a record with the least reserve the import takes (the reductions the table still needs, and no more)', () => {
	test('imported: ordinary operations are refused, every reduction is taken up to the caps, End is accepted; one line more and the import is refused', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		assert.equal((await t.pause()).status, 200);
		const doc = JSON.parse((await t.exported()).text);
		const generation = doc.record.generations.at(-1).id;
		const padTo = (count) => {
			const lines = [...doc.record.lines];
			for (let n = lines.length + 1; n <= count; n++) lines.push(JSON.stringify({ n, seq: n, op: `pad-${n}`, generation, at: '2026-01-01T00:00:00.000Z', actor: { caller: 'site' }, type: 'item.update', data: { item: 'note', version: n } }));
			return { ...doc, record: { ...doc.record, lines } };
		};
		// hero (shared with everyone), seats ana and bo, the item note: a narrowing and a departure, two removals, a Hide and a removal.
		const need = reserveOf({ participations: 1, seats: 2, items: 1 }).ops;
		const other = await startApi({ ruleSets: [testRuleSet] });
		const site = await newSite(other);
		const refused = await other.call(site.key, 'PUT', '/rooms/c12/export', padTo(MAX_RECORD_OPS - need + 1));
		assert.deepEqual([refused.status, refused.body.code], [409, CODES.reserveMissing]);
		assert.equal((await other.call(site.key, 'GET', '/rooms/c12')).status, 404, 'no room was made');
		assert.equal((await other.call(site.key, 'PUT', '/rooms/c12/export', padTo(MAX_RECORD_OPS - need))).status, 200);
		const sitting = t.table.sitting;
		const resumed = await other.call(site.key, 'PATCH', `/rooms/c12/sittings/${sitting}`, { op: opId(), generation: t.table.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		const send = (method, path, body = {}) => other.call(site.key, method, `/rooms/c12${path}`, { op: opId(), sitting, generation: resumed.body.generation, ...body });
		assert.equal((await send('PATCH', '/items/note', { version: 1, data: {} })).body.code, CODES.recordFull, 'ordinary');
		assert.equal((await send('PATCH', '/targets/hero', { audience: 'host', expect: 1 })).status, 200, 'a narrowing');
		assert.equal((await send('DELETE', '/targets/hero')).status, 200);
		assert.equal((await send('DELETE', '/seats/ana')).status, 200);
		assert.equal((await send('DELETE', '/seats/bo')).status, 200);
		assert.equal((await send('PATCH', '/items/note', { audience: 'host', version: 1 })).status, 200, 'a Hide');
		assert.equal((await send('DELETE', '/items/note')).status, 200);
		const ended = await other.call(site.key, 'PATCH', `/rooms/c12/sittings/${sitting}`, { op: opId(), generation: resumed.body.generation, state: 'ended' });
		assert.equal(ended.status, 200);
		assert.equal(ended.body.count, MAX_RECORD_OPS, 'the record is exactly full, and End records nothing');
		// An ended export needs no reserve: it is never resumed.
		const endedDoc = await other.call(site.key, 'GET', '/rooms/c12/export');
		assert.equal(endedDoc.status, 200);
		await other.close();
		await t.close();
	});
});

describe('the codes of the refusals, on the socket and for another sitting', () => {
	test('a command naming another sitting than the table’s ended one is stale_generation; naming the ended one, sitting_ended', async () => {
		const t = await fullTable();
		await t.end();
		const elsewhere = await t.table.send('PATCH', '/items/note', { version: 1, data: {}, sitting: 'no-such-sitting' });
		assert.deepEqual([elsewhere.status, elsewhere.body.error, elsewhere.body.code], [409, 'That sitting has ended.', CODES.staleGeneration]);
		const ended = await t.table.send('PATCH', '/items/note', { version: 1, data: {} });
		assert.deepEqual([ended.status, ended.body.error, ended.body.code], [409, 'That sitting has ended.', CODES.sittingEnded]);
		await t.close();
	});

	test('a socket gets the same codes: a public roll past the budget record_full, a board command sitting_paused and stale_generation', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		const host = await t.sit('host', 1, 'p-host');
		await waitFor(() => received(host, 'sessionJoined').length, 'the host to join');
		await until(t.update);
		host.emit('requestDiceRoll', { expression: '1d6' });
		await waitFor(() => received(host, 'error').length, 'the refusal');
		assert.deepEqual(received(host, 'error')[0][0], { message: 'This sitting\u2019s record is full: end the sitting.', code: CODES.recordFull });
		const draw = (seq, fence = {}) => emitAck(host, 'postCommand', { data: addElement(strokeElem(`e${seq}`)), clientId: 'c1', seq, ...fenceOf(host), ...fence });
		assert.deepEqual(await draw(1, { generation: 'over' }), { ok: false, error: 'That generation is over: the table was resumed.', code: CODES.staleGeneration });
		assert.deepEqual(await draw(2, { sitting: 'no-such-sitting' }), { ok: false, error: 'That sitting has ended.', code: CODES.staleGeneration });
		assert.equal((await t.pause()).status, 200);
		assert.deepEqual(await draw(3), { ok: false, error: 'The sitting is paused.', code: CODES.sittingPaused });
		await t.close();
	});
});
