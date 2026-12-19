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
import { MAX_RECORD_BYTES, MAX_RECORD_OPS, REDUCTION_LINE_MAX, append, hidesItem, narrowsTarget, newRecord, reserveOf, takes } from '../../../src/lib/server/records.js';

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
		// A small operation fits where a large one did not, until the budget itself is used.
		const small = await until(t.update);
		assert.ok(small.accepted > 0);
		assert.equal(small.refused.body.code, CODES.recordFull, 'a small ordinary operation too: the reserve is kept');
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
		const t = await fullTable();
		for (let i = 0; i < MAX_RECORD_OPS - RESERVE.ops - SETUP - 1; i++) assert.equal((await t.update()).status, 200);
		const register = await t.register('hero2', { audience: 'everyone' });
		assert.deepEqual([register.status, register.body.code], [409, CODES.recordFull], 'a participation needs a departure and a narrowing kept');
		assert.equal((await t.table.send('PUT', '/seats/cy', { name: 'Cy' })).body.code, CODES.recordFull, 'a seat needs its removal kept');
		const item = await t.table.send('PUT', '/items/other', { type: 'handout', audience: 'everyone', data: {} });
		assert.equal(item.body.code, CODES.recordFull, 'an item needs a Hide and a removal kept');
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
		const big = (mark) => Buffer.concat([png(mark), Buffer.alloc(1_000_000 - png(mark).length)]);
		for (let i = 0; i < 19; i++) assert.equal((await putFile(b.api, b.table, `big${i}`, big(i))).status, 200);
		const over = await putFile(b.api, b.table, 'one-more', big(99)); // the table's two small pictures count too
		assert.deepEqual([over.status, over.body.code], [413, CODES.filesFull]);
		await b.close();
	});

	test('copy_budget_full', { timeout: 120_000 }, async () => {
		const t = await fullTable();
		const sheet = (i) => ({ type: 'test/sheet', revision: 1, files: [], data: { note: `${i}`.padEnd(99_900, '\u20ac') } });
		const { refused } = await until(() => t.table.send('PUT', `/targets/c${Math.random().toString(36).slice(2)}`, { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', sheet: sheet(1), values: { hp: 1 } }));
		assert.deepEqual([refused.status, refused.body.code], [413, CODES.copyBudgetFull]);
		await t.close();
	});
});

describe('the reserve is pure arithmetic over fixed worst-case lines', () => {
	/** A line as long as a line of that type can be: every free field at its limit, each character six bytes. */
	const worstLine = (type, target, data) =>
		append(newRecord('g'.repeat(128)), {
			seq: Number.MAX_SAFE_INTEGER, op: '\u0001'.repeat(64), actor: { seat: 's'.repeat(64), incarnation: Number.MAX_SAFE_INTEGER, person: '\u0001'.repeat(128) }, type, ...(target ? { target: 't'.repeat(128) } : {}), data
		}).line;
	const seat = 's'.repeat(64);

	test('no reduction line the hub can write is longer than the maximum the reserve assumes', () => {
		const lines = {
			'target.audience': worstLine('target.audience', true, { audience: [seat], audienceVersion: Number.MAX_SAFE_INTEGER }),
			'target.left': worstLine('target.left', true, {}),
			'seat.delete': worstLine('seat.delete', false, { seat, incarnation: Number.MAX_SAFE_INTEGER }),
			'item.audience': worstLine('item.audience', false, { item: '\u0001'.repeat(128), audience: 'host', version: Number.MAX_SAFE_INTEGER }),
			'item.removed': worstLine('item.removed', false, { item: '\u0001'.repeat(128) })
		};
		for (const [type, line] of Object.entries(lines)) assert.ok(Buffer.byteLength(line) <= REDUCTION_LINE_MAX[type], `${type}: ${Buffer.byteLength(line)} <= ${REDUCTION_LINE_MAX[type]}`);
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

	test('what is a reduction: an audience that ends at the owner and the host, or the host alone, and did not start there', () => {
		const at = (audience) => ({ seat: 'ana', audience });
		assert.equal(narrowsTarget(at('everyone'), at(['ana'])), true);
		assert.equal(narrowsTarget(at(['ana', 'bo']), at(['ana'])), true);
		assert.equal(narrowsTarget(at(['ana', 'bo']), at('host')), true);
		assert.equal(narrowsTarget(at(['bo']), at(['ana'])), true, 'the owner and the host: final');
		assert.equal(narrowsTarget(at(['ana']), at('host')), false, 'already final: one reduction a participation');
		assert.equal(narrowsTarget(at(['ana']), at(['ana'])), false, 'no change');
		assert.equal(narrowsTarget(at('everyone'), at(['ana', 'bo'])), false, 'narrower, but not final: ordinary');
		assert.equal(narrowsTarget(at(['ana']), at('everyone')), false, 'a widening');
		assert.equal(narrowsTarget(at('host'), at(['ana'])), false, 'a widening');
		assert.equal(hidesItem({ audience: 'everyone' }, { audience: 'host' }), true);
		assert.equal(hidesItem({ audience: ['ana'] }, { audience: 'host' }), true);
		assert.equal(hidesItem({ audience: 'host' }, { audience: 'host' }), false);
		assert.equal(hidesItem({ audience: 'everyone' }, { audience: ['ana'] }), false);
	});
});
