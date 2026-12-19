import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world, digest, opId, getRaw, putFile, png } from './recordFixtures.js';
import { startApi } from '../apiFixtures.js';
import { testRuleSet } from '../testRuleSet.js';
import { received } from '../fixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';

const REF = { abilityId: 'ab-207', revision: 3, actionId: 'act-1' };
const give = (t, id, body = {}, key = t.site.key) => t.table.send('POST', `/items/${id}/give`, { target: 'hero', ...body }, key);
/** A picture of exactly `size` bytes. */
const big = (mark, size) => Buffer.concat([png(mark), Buffer.alloc(size - png(mark).length)]);

describe('item.give', () => {
	test('a gift is an operation of the sitting: the receiving participation is its target, the item its data, whoever gave it its actor', async () => {
		const t = await world();
		await t.register('hero');
		await t.table.send('PUT', '/items/radio-2', { type: 'handout', audience: ['ana'], data: { title: 'MK_RADIO' } });
		await t.table.send('PATCH', '/items/radio-2', { audience: 'everyone', version: 1 });
		const op = opId();
		const first = await give(t, 'radio-2', { op }, t.asHost());
		assert.deepEqual(first, { status: 200, body: { ok: true, id: 'radio-2', target: 'hero' } });
		assert.deepEqual(await give(t, 'radio-2', { op }, t.asHost()), first, 'a retry answers the first');
		assert.equal((await give(t, 'radio-2')).status, 200, 'the site may; a second gift under a new id is a second gift');
		await t.table.send('DELETE', '/items/radio-2');
		await t.pause();
		const { ops } = await t.read();
		assert.deepEqual(ops.map((o) => o.type).filter((x) => x !== 'seat.put'), ['target.put', 'item.put', 'item.audience', 'item.give', 'item.give', 'item.removed'], 'item changes and gifts are in the record');
		const [gift, again] = ops.filter((o) => o.type === 'item.give');
		assert.deepEqual(Object.keys(gift), ['n', 'seq', 'op', 'generation', 'at', 'actor', 'type', 'target', 'data']);
		assert.deepEqual([gift.op, gift.actor, gift.target, gift.data], [op, { seat: 'host', incarnation: 1, person: 'p-host' }, 'hero', { item: 'radio-2' }]);
		assert.deepEqual(again.actor, { caller: 'site' });
		assert.ok(!(await t.read()).text.includes('MK_RADIO'), 'no item data in the record');
		await t.close();
	});

	test('an unknown or deleted item, an unknown or departed participation and a player are refused, and nothing is recorded', async () => {
		const t = await world();
		await t.register('hero');
		await t.register('gone', { person: undefined });
		await t.table.send('PUT', '/items/radio-2', { type: 'handout', audience: 'host', data: {} });
		await t.table.send('PUT', '/items/old', { type: 'handout', audience: 'host', data: {} });
		await t.table.send('DELETE', '/items/old');
		await t.table.send('DELETE', '/targets/gone');
		assert.equal((await give(t, 'nope')).status, 404);
		assert.equal((await give(t, 'old')).status, 409, 'a deleted item');
		assert.equal((await give(t, 'radio-2', { target: 'nobody' })).status, 404);
		assert.equal((await give(t, 'radio-2', { target: 'gone' })).status, 409, 'a participation that has left');
		assert.equal((await give(t, 'radio-2', {}, t.asAna())).status, 403, 'a player may not give');
		assert.equal((await give(t, 'radio-2', { generation: 'g-old' })).status, 409, 'an older generation');
		await t.pause();
		assert.equal((await t.read()).ops.filter((o) => o.type === 'item.give').length, 0);
		await t.close();
	});
});

describe('an operation id is remembered for the whole sitting', () => {
	test('a retry of a recorded action, correction or gift after more than 500 later operations is answered as before and applied once', async () => {
		const t = await world();
		await t.register('hero');
		await t.table.send('PUT', '/items/radio-2', { type: 'handout', audience: 'host', data: {} });
		const gift = { op: opId() };
		const acted = { op: opId() };
		const giftAnswer = await give(t, 'radio-2', gift);
		const actAnswer = await t.act('hero', 'test/use', { ref: REF, ...acted });
		assert.equal(actAnswer.status, 200, JSON.stringify(actAnswer));
		for (let i = 0; i < 600; i++) assert.equal((await t.table.send('PUT', '/seats/ana', { name: `Ana ${i}` })).status, 200);
		assert.deepEqual(await give(t, 'radio-2', gift), giftAnswer, 'the gift, 600 operations later');
		assert.deepEqual(await t.act('hero', 'test/use', { ref: REF, ...acted }), actAnswer, 'the action, 600 operations later');
		assert.equal((await t.act('hero', 'test/use', { ref: REF, ...acted, action: undefined, input: { other: 1 } })).status, 409, 'its id is for its content');
		const view = (await t.view()).targets[0];
		assert.deepEqual([view.rev, view.values.ap], [2, 2], 'debited once');
		await t.pause();
		const { ops } = await t.read();
		assert.deepEqual([ops.filter((o) => o.type === 'item.give').length, ops.filter((o) => o.type === 'action').length, ops.length], [1, 1, 606]);
		await t.close();
	});

	test('a recorded operation of an imported sitting is not applied again: its answer is not kept, so the retry is refused', async () => {
		const t = await world();
		await t.register('hero');
		await t.table.send('PUT', '/items/radio-2', { type: 'handout', audience: 'host', data: {} });
		const gift = { op: opId() };
		assert.equal((await give(t, 'radio-2', gift)).status, 200);
		await t.pause();
		const other = await startApi({ ruleSets: [testRuleSet] });
		const doc = JSON.parse((await t.exported()).text);
		assert.equal((await other.call(other.operator, 'PUT', `/rooms/${t.room}/export`, doc)).status, 200);
		const resumed = await other.call(other.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		const retry = await other.call(other.operator, 'POST', `/rooms/${t.room}/items/radio-2/give`, { ...gift, sitting: t.table.sitting, generation: resumed.body.generation, target: 'hero' });
		assert.equal(retry.status, 409, JSON.stringify(retry));
		await other.call(other.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: resumed.body.generation, state: 'ended' });
		const raw = await getRaw(other, other.operator, `/rooms/${t.room}/sittings/${t.table.sitting}/record/operations`);
		assert.equal(raw.text.split('\n').filter((l) => l.includes('item.give')).length, 1);
		await other.close();
		await t.close();
	});

	test('sharing turned on and off: a retry of the earlier "on" under its own id answers as before and does not widen the audience again', async () => {
		const t = await world();
		await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: {} });
		const on = { op: opId(), audience: 'everyone', version: 1 };
		const first = await t.table.send('PATCH', '/items/note', on);
		assert.equal(first.status, 200);
		const off = await t.table.send('PATCH', '/items/note', { audience: 'host', version: 2 });
		assert.equal(off.status, 200);
		assert.deepEqual(await t.table.send('PATCH', '/items/note', on), first, 'the original answer');
		assert.equal((await t.view()).items[0].audience, 'host', 'still hidden');
		await t.pause();
		assert.equal((await t.read()).ops.filter((o) => o.type === 'item.audience').length, 2, 'recorded twice, not three times');
		await t.close();
	});
});

describe('an ended sitting on a closed table', () => {
	test('is still exported, as the bytes its header names; the sitting a close discarded is not', async () => {
		const t = await world();
		await t.register('hero');
		assert.equal((await t.act('hero', 'test/use', { ref: REF })).status, 200);
		await t.end();
		const { header } = await t.read();
		const before = await t.exported();
		assert.equal(digest(before.bytes), header.export.digest);
		assert.equal((await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' })).status, 200);
		const after = await t.exported();
		assert.equal(after.status, 200, after.text);
		assert.deepEqual(after.bytes, before.bytes, 'byte for byte');
		assert.equal(digest(after.bytes), header.export.digest);
		assert.equal((await t.read()).header.state, 'ended', 'its record is still readable until acknowledged');
		await t.close();

		const u = await world();
		await u.register('hero');
		await u.pause();
		await u.api.call(u.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		assert.equal((await u.exported()).status, 409, 'the discarded sitting');
		await u.close();
	});

	test('a closed table’s view is its state and its receipt: no items, participations or seats', async () => {
		const t = await world();
		await t.register('hero', { values: { hp: 1357913, ap: 1, credits: 1 } });
		await t.table.send('PUT', '/items/secret', { type: 'handout', audience: 'host', data: { title: 'MK_DISCARDED' } });
		await t.pause();
		const closed = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		for (const key of [t.site.key, t.api.operator]) {
			const view = await t.api.call(key, 'GET', '/rooms/c12');
			assert.equal(view.status, 200);
			assert.deepEqual(view.body, { ok: true, room: 'c12', name: 'A table', state: 'closed', receipt: closed.body });
		}
		await t.close();
	});
});

describe('public dice rolls', () => {
	const roll = async (t, socket, data) => {
		const seen = received(socket, 'diceRollResult').length;
		socket.emit('requestDiceRoll', data);
		await until(() => received(socket, 'diceRollResult').length > seen, 'the roll');
	};

	test('a public roll is in the record, a private one never is', async () => {
		const t = await world();
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(ana, 'sessionJoined').length, 'ana to join');
		await roll(t, ana, { expression: '2d6' });
		await roll(t, ana, { expression: '1d20', to: ['bo'] });
		await t.pause();
		const { ops, header } = await t.read();
		const rolls = ops.filter((o) => o.type === 'dice.roll');
		assert.equal(rolls.length, 1, 'only the public roll');
		assert.deepEqual([rolls[0].actor, rolls[0].data.expression, /^2d6@\d,\d$/.test(rolls[0].data.result)], [{ seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana' }, '2d6', true]);
		assert.ok(!(await t.read()).text.includes('1d20'), 'the private roll is nowhere in it');
		assert.equal(header.count, ops.length);
		assert.deepEqual(ops.map((o) => o.n), ops.map((_, i) => i + 1));
		await t.close();
	});

	test('a roll that waited behind the End is refused: the ended sitting’s record does not change', async () => {
		const dir = await tmpDir();
		const base = createFileStorage(dir);
		const gate = { open: null };
		const storage = new Proxy(base, { get: (o, k) => (k === 'saveMeta' ? async (...a) => { await gate.open; return o.saveMeta(...a); } : o[k]?.bind?.(o) ?? o[k]) });
		const t = await world({ storage });
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(ana, 'sessionJoined').length, 'ana to join');
		let release;
		gate.open = new Promise((r) => (release = r));
		const ending = t.end();
		await new Promise((r) => setTimeout(r, 50));
		ana.emit('requestDiceRoll', { expression: '1d6' });
		await new Promise((r) => setTimeout(r, 50));
		release();
		assert.equal((await ending).status, 200);
		await t.api.hub.flush();
		const { header, ops } = await t.read();
		assert.deepEqual([header.count, ops.some((o) => o.type === 'dice.roll')], [ops.length, false]);
		await t.close();
		await removeTmpDirs();
	});
});

describe('files in an export and at a table', () => {
	test('each file entry of an export carries the sha256 the put answered, and an import checks it', async () => {
		const t = await world();
		const put = await putFile(t.api, t.table, 'extra', png(7));
		await t.register('hero');
		await t.pause();
		const text = (await t.exported()).text;
		const doc = JSON.parse(text);
		const extra = doc.files.find((f) => f.id === 'extra');
		assert.deepEqual(Object.keys(extra), ['id', 'type', 'sha256', 'data']);
		assert.equal(extra.sha256, put.body.sha256);
		assert.equal(extra.sha256, digest(png(7)));
		const other = await startApi({ ruleSets: [testRuleSet] });
		const bad = { ...doc, files: doc.files.map((f) => (f.id === 'extra' ? { ...f, sha256: digest(png(8)) } : f)) };
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', bad)).status, 400, 'a sha256 that is not the bytes’');
		const missing = { ...doc, files: doc.files.map(({ sha256: _s, ...f }) => f) };
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', missing)).status, 400, 'no sha256');
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', doc)).status, 200);
		await other.close();
		await t.close();
	});

	test('a table holds 100 files and 20 MB: past either the put is refused with 413, and a table of 19 MB of pictures still exports and imports', async () => {
		const t = await world();
		for (let i = 0; i < 19; i++) assert.equal((await putFile(t.api, t.table, `m${i}`, big(i, 1_000_000))).status, 200, `picture ${i}`);
		const over = await putFile(t.api, t.table, 'over', big(99, 1_000_000));
		assert.equal(over.status, 413, JSON.stringify(over.body));
		assert.equal((await putFile(t.api, t.table, 'small', png(5))).status, 200, 'what still fits');
		await t.pause();
		const exported = await t.exported();
		assert.equal(exported.status, 200);
		const other = await startApi({ ruleSets: [testRuleSet] });
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', JSON.parse(exported.text))).status, 200, 'the import limit admits it');
		const crowded = JSON.parse(exported.text);
		crowded.files.push({ id: 'one-more', type: 'image/png', sha256: digest(big(98, 1_000_000)), data: big(98, 1_000_000).toString('base64') });
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x2/export', crowded)).status, 400, 'an import over 20 MB');
		await other.close();
		await t.close();
	});
});
