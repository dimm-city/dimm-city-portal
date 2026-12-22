import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { world, digest, opId, getRaw } from './recordFixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';
import { received, createSession } from '../fixtures.js';
import { startApi } from '../apiFixtures.js';
import { CODES, frozenRefusal } from '../../../src/lib/server/codes.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';

after(removeTmpDirs);

/** What every record must be, whatever happened in it: the operations are the bytes the digest names, numbered from 1 with no gap. */
function assertWholeRecord({ header, text, ops, type }) {
	assert.equal(type, 'application/x-ndjson');
	assert.ok(text === '' || text.endsWith('\n'), 'every line ends in a line feed, the last included');
	assert.equal(header.digest, digest(text), 'the digest is SHA-256 over exactly the bytes served');
	assert.equal(header.count, ops.length);
	assert.deepEqual(ops.map((o) => o.n), ops.map((_, i) => i + 1), 'n runs from 1 with no gap');
	assert.ok(ops.every((o, i) => i === 0 || o.seq > ops[i - 1].seq), 'seq only goes up');
	assert.ok(ops.length === 0 || header.finalSeq >= ops.at(-1).seq);
}

describe('the record of a sitting', () => {
	test('a seat is told where the sitting stands when it joins and at each Pause, Resume and End (the embedding page\u2019s onSitting)', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const phase = (e) => ({ paused: e.paused, ended: e.ended ?? false });
		assert.deepEqual(phase(received(ana, 'sessionJoined')[0][0]), { paused: false, ended: false });
		await t.pause();
		await until(() => received(ana, 'sittingChanged').length === 1, 'the Pause to reach the seat');
		const bo = await t.sit('bo', t.bo.incarnation, 'p-bo');
		assert.deepEqual(phase(received(bo, 'sessionJoined')[0][0]), { paused: true, ended: false }, 'a seat joining during a Pause is told so');
		await t.resume();
		await until(() => received(ana, 'sittingChanged').length === 2, 'the Resume to reach the seat');
		assert.deepEqual(received(ana, 'sittingChanged').map(([e]) => phase(e)), [{ paused: true, ended: false }, { paused: false, ended: false }]);
		const again = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await t.end();
		await until(() => received(again, 'sittingChanged').length === 1, 'the End to reach the seat');
		assert.deepEqual(phase(received(again, 'sittingChanged')[0][0]), { paused: false, ended: true });
	});

	test('a two-generation sitting: each generation lists its first and last n, and the digest is over the bytes served', async () => {
		const t = await world();
		const first = t.table.generation;
		assert.equal((await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: { title: 'A note' } })).status, 200);
		const paused = await t.pause();
		assert.equal(paused.status, 200, JSON.stringify(paused));
		assert.equal(paused.body.generation, first, 'a Pause names the generation it froze');
		const resumed = await t.resume();
		assert.notEqual(resumed.body.generation, first, 'a Resume is a new generation');
		assert.equal((await t.register()).status, 200);
		const pausedAgain = await t.pause();
		const record = await t.read();
		assertWholeRecord(record);
		const { header, ops } = record;
		// n1 and n2 are the seats, n3 the item (generation one); n4 the participation (generation two).
		assert.deepEqual(ops.map((o) => [o.n, o.type, o.generation]), [[1, 'seat.put', first], [2, 'seat.put', first], [3, 'item.put', first], [4, 'target.put', resumed.body.generation]]);
		assert.deepEqual(header.generations, [{ id: first, firstN: 1, lastN: 3 }, { id: resumed.body.generation, firstN: 4, lastN: 4 }]);
		assert.deepEqual([header.state, header.generation, header.count], ['paused', resumed.body.generation, 4]);
		assert.deepEqual(header.ruleset, { name: 'test', version: '1.0.0' });
		// The Pause's own answer is the header's first fields, and a retry of the same operation answers the same.
		const { ok: _ok, paused: _paused, ...answer } = pausedAgain.body;
		assert.deepEqual(answer, Object.fromEntries(Object.keys(answer).map((k) => [k, header[k]])));
		const retry = await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { op: pausedAgain.body.op, state: 'paused' });
		assert.deepEqual(retry.body, pausedAgain.body);
		await t.close();
	});

	test('seq is the room-wide number and skips what the record does not hold; finalSeq is the last one given out', async () => {
		const t = await world();
		// Two files and two seats were put before this: the files are not in the record, but they took numbers.
		assert.equal((await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: {} })).status, 200);
		await t.table.send('POST', '/seats/ana/invite');
		await t.table.send('PUT', '/items/note2', { type: 'handout', audience: 'host', data: {} });
		await t.pause();
		const { header, ops } = await t.read();
		assert.equal(ops[0].seq, 3, 'the two files took 1 and 2');
		const skipped = ops.slice(1).map((o, i) => o.seq - ops[i].seq);
		assert.deepEqual(skipped, [1, 1, 2], 'the invite took a number and is not in the record');
		assert.equal(header.finalSeq, ops.at(-1).seq);
		await t.close();
	});

	test('a generation in which nothing was recorded is listed with null first and last', async () => {
		const t = await world();
		const g1 = t.table.generation;
		await t.pause();
		const g2 = (await t.resume()).body.generation;
		await t.pause();
		const g3 = (await t.resume()).body.generation;
		await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: {} });
		await t.pause();
		const record = await t.read();
		assertWholeRecord(record);
		assert.deepEqual(record.header.generations, [{ id: g1, firstN: 1, lastN: 2 }, { id: g2, firstN: null, lastN: null }, { id: g3, firstN: 3, lastN: 3 }]);
		await t.close();
	});

	test('the record holds seat, item and participation changes and never an item’s data, a seat’s secret or a file', async () => {
		const t = await world();
		await t.table.send('PUT', '/items/note-1', { type: 'handout', audience: ['bo'], data: { title: 'MK_ITEM_DATA' } });
		await t.table.send('POST', '/seats/bo/invite');
		await t.register('hero', { values: { hp: 777, ap: 4, credits: 1 } });
		await t.table.send('PATCH', '/items/note-1', { audience: 'host', version: 1 });
		await t.table.send('DELETE', '/items/note-1');
		await t.pause();
		const { text, ops } = await t.read();
		assert.deepEqual(ops.map((o) => o.type), ['seat.put', 'seat.put', 'item.put', 'target.put', 'item.audience', 'item.removed']);
		for (const mark of ['MK_ITEM_DATA', 'MK_COPY_TEXT', 'rook-small', 'secret', 'MK_']) assert.ok(!text.includes(mark), mark);
		assert.deepEqual(ops[0].actor, { caller: 'site' });
		assert.deepEqual(ops[3].data, { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', rev: 1, result: { hp: 777, ap: 4, credits: 1 } });
		await t.close();
	});

	test('a part of the operations is read with after and limit, and a record that is not frozen is not read', async () => {
		const t = await world();
		const live = await t.api.call(t.site.key, 'GET', `/rooms/c12/sittings/${t.table.sitting}/record`);
		assert.equal(live.status, 409, 'an active sitting has no record to read');
		await t.table.send('PUT', '/items/a', { type: 'x', audience: 'host', data: {} });
		await t.pause();
		const { text } = await t.read();
		const part = await getRaw(t.api, t.site.key, `/rooms/c12/sittings/${t.table.sitting}/record/operations?after=1&limit=2`);
		assert.equal(part.text, text.split('\n').slice(1, 3).map((l) => `${l}\n`).join(''));
		assert.equal((await t.api.call(t.site.key, 'GET', `/rooms/c12/sittings/nope/record`)).status, 404);
		await t.close();
	});

	test('an after or a limit that is not a whole number in range is refused with 400; both absent read every operation', async () => {
		const t = await world();
		await t.pause();
		const { text } = await t.read();
		const ops = (query) => t.api.call(t.site.key, 'GET', `/rooms/c12/sittings/${t.table.sitting}/record/operations${query}`);
		const refused = { ok: false, error: 'after is a whole number of 0 or more; limit is a whole number of 1 or more.' };
		for (const query of ['?after=-1', '?after=x', '?after=1.5', '?after=', '?limit=0', '?limit=-2', '?limit=abc', '?after=0&limit=1e2']) {
			assert.deepEqual([(await ops(query)).status, (await ops(query)).body], [400, refused], query);
		}
		assert.equal((await getRaw(t.api, t.site.key, `/rooms/c12/sittings/${t.table.sitting}/record/operations`)).text, text);
		assert.equal((await getRaw(t.api, t.site.key, `/rooms/c12/sittings/${t.table.sitting}/record/operations?after=0&limit=1`)).text, text.split('\n')[0] + '\n');
		await t.close();
	});

	test('the answers are the design’s to the letter: a Pause and an End answer the header’s first fields, the header has nothing else, and an acknowledgement answers its state alone', async () => {
		const t = await world();
		await t.register('hero');
		const first = ['op', 'room', 'sitting', 'generation', 'state', 'at', 'finalSeq', 'count', 'digest'];
		const paused = await t.pause();
		assert.deepEqual(Object.keys(paused.body), first, 'the Pause’s answer');
		const read = await t.read();
		assert.deepEqual(Object.keys(read.header), [...first, 'export', 'ruleset', 'generations', 'targets'], 'the header');
		assert.deepEqual(Object.keys(read.header.export), ['digest']);
		assert.deepEqual(Object.keys(read.header.generations[0]), ['id', 'firstN', 'lastN']);
		assert.deepEqual(Object.keys(read.header.targets[0]), ['target', 'seat', 'incarnation', 'person', 'state', 'lastN', 'rev', 'values']);
		for (const k of first) assert.deepEqual(read.header[k], paused.body[k], k);
		const ended = await t.end();
		assert.deepEqual(Object.keys(ended.body), first, 'the End’s answer');
		const { header } = await t.read();
		const body = { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest };
		const ack = await t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${t.table.sitting}/ack`, body);
		assert.deepEqual([ack.status, ack.body], [200, { state: 'acknowledged' }]);
		assert.deepEqual((await t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${t.table.sitting}/ack`, body)).body, { state: 'acknowledged' }, 'the same on a retry');
		assert.deepEqual(Object.keys((await t.read()).header), [...first, 'export', 'ruleset', 'generations', 'targets']);
		await t.close();
	});

	test('another site gets the answer a missing table gets, whatever it asks of the record, the export, the acknowledgement or the close', async () => {
		const t = await world();
		await t.end();
		const { header } = await t.read();
		const other = (await t.api.call(t.api.operator, 'POST', '/sites', { name: 'B' })).body.key;
		const asks = (room) => [
			['GET', `/rooms/${room}/sittings/${t.table.sitting}/record`],
			['GET', `/rooms/${room}/sittings/${t.table.sitting}/record/operations`],
			['GET', `/rooms/${room}/export`],
			['POST', `/rooms/${room}/sittings/${t.table.sitting}/ack`, { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest }],
			['PATCH', `/rooms/${room}`, { op: opId(), state: 'closed' }]
		];
		const theirs = await Promise.all(asks('c12').map(([m, path, body]) => t.api.call(other, m, path, body)));
		const missing = await Promise.all(asks('nowhere').map(([m, path, body]) => t.api.call(other, m, path, body)));
		assert.deepEqual(theirs, missing);
		assert.ok(theirs.every((r) => r.status === 404));
		assert.equal((await t.read()).header.state, 'ended', 'nothing changed');
		await t.close();
	});

	test('only the operator and the table’s own site read a record: a seat, another site and nobody get no part of it', async () => {
		const t = await world();
		await t.pause();
		const path = `/rooms/c12/sittings/${t.table.sitting}/record`;
		assert.equal((await t.api.call(t.asHost(), 'GET', path)).status, 403);
		assert.equal((await t.api.call(null, 'GET', path)).status, 401);
		const other = await t.api.call(t.api.operator, 'POST', '/sites', { name: 'B' });
		assert.equal((await t.api.call(other.body.key, 'GET', path)).status, 404);
		assert.equal((await t.api.call(t.api.operator, 'GET', path)).status, 200);
		await t.close();
	});
});

describe('a departure at a Pause and at an End', () => {
	test('a departure before a Pause is in the record; lastN is the last operation naming the participation, not its target.left', async () => {
		const t = await world();
		await t.register('hero');
		await t.act('hero', 'test/spend', { input: { ap: 1 } });
		await t.table.send('DELETE', '/targets/hero');
		await t.register('idle', { seat: 'bo', incarnation: t.bo.incarnation, person: 'p-bo' });
		await t.pause();
		const { header, ops } = await t.read();
		const left = ops.find((o) => o.type === 'target.left');
		const hero = header.targets.find((x) => x.target === 'hero');
		assert.deepEqual([hero.state, hero.leftN, hero.lastN, hero.rev, hero.values], ['left', left.n, left.n - 1, 2, { hp: 9, ap: 3, credits: 1 }]);
		assert.equal(ops[hero.lastN - 1].type, 'action');
		assert.ok(ops.slice(left.n).every((o) => o.target !== 'hero'), 'nothing after leftN names it');
		const idle = header.targets.find((x) => x.target === 'idle');
		assert.deepEqual([idle.state, idle.lastN, ops[idle.lastN - 1].type, 'leftN' in idle], ['present', ops.find((o) => o.target === 'idle').n, 'target.put', false], 'a participation nothing happened to has the n of its put');
		await t.close();
	});

	test('a departure refused at a Pause is not in the record and the participation stays present; sent again after Resume under a new operation id it is', async () => {
		const t = await world();
		await t.register('hero');
		await t.pause();
		const before = await t.read();
		const refusedOp = opId();
		const refusedFence = { ...t.table.fence };
		const refused = await t.table.send('DELETE', '/targets/hero', { op: refusedOp });
		assert.equal(refused.status, 409);
		const after = await t.read();
		assert.deepEqual([after.header.count, after.header.digest, after.header.targets[0].state], [before.header.count, before.header.digest, 'present']);
		const again = await t.resume();
		assert.equal(again.status, 200);
		assert.equal((await t.table.send('DELETE', '/targets/hero', { op: refusedOp, ...refusedFence })).status, 409, 'the refused operation keeps its refusal');
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200, 'after Resume, in the new generation');
		await t.pause();
		const last = await t.read();
		assert.equal(last.header.targets[0].state, 'left');
		assert.equal(last.ops.at(-1).generation, again.body.generation);
		await t.close();
	});

	test('a departure before an End is in the ended record, with leftN and the participation’s final values', async () => {
		const t = await world();
		await t.register('hero');
		await t.act('hero', 'test/spend', { input: { ap: 1 } });
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200);
		assert.equal((await t.end()).status, 200);
		const { header, ops } = await t.read();
		const hero = header.targets[0];
		assert.deepEqual([header.state, hero.state, hero.leftN, hero.lastN, hero.values], ['ended', 'left', ops.at(-1).n, ops.at(-1).n - 1, { hp: 9, ap: 3, credits: 1 }]);
		assert.equal(ops.at(-1).type, 'target.left');
		await t.close();
	});

	test('a departure refused at an End leaves the record showing the participation present to the end', async () => {
		const t = await world();
		await t.register('hero');
		assert.equal((await t.end()).status, 200);
		const refused = await t.table.send('DELETE', '/targets/hero');
		assert.equal(refused.status, 409);
		const { header, ops } = await t.read();
		assert.equal(header.state, 'ended');
		assert.deepEqual([header.targets[0].state, ops.some((o) => o.type === 'target.left')], ['present', false]);
		await t.close();
	});
});

describe('End from Pause, acknowledgement and a forced close', () => {
	test('End straight from a Pause: nothing new is accepted, and the record has the Pause’s operations and digest with state ended and the End’s own op', async () => {
		const t = await world();
		await t.register('hero');
		const paused = await t.pause();
		const pausedRecord = await t.read();
		const ended = await t.end();
		assert.equal(ended.status, 200, JSON.stringify(ended));
		const { header, text } = await t.read();
		assert.deepEqual([header.state, header.op, header.generation], ['ended', ended.body.op, paused.body.generation]);
		assert.notEqual(header.op, paused.body.op);
		assert.deepEqual([header.count, header.digest, header.finalSeq, text], [pausedRecord.header.count, pausedRecord.header.digest, pausedRecord.header.finalSeq, pausedRecord.text]);
		assert.equal((await t.table.send('PUT', '/items/late', { type: 'x', audience: 'host', data: {} })).status, 409);
		await t.close();
	});

	test('an acknowledgement must match the record; one lost and sent again is answered the same, and the header stays acknowledged', async () => {
		const t = await world();
		await t.register('hero');
		await t.end();
		const { header } = await t.read();
		const ack = (over = {}, op = opId()) => t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${t.table.sitting}/ack`, { op, generation: header.generation, finalSeq: header.finalSeq, digest: header.digest, ...over });
		for (const wrong of [{ generation: 'g-other' }, { finalSeq: header.finalSeq + 1 }, { digest: 'sha256:00' }]) {
			assert.equal((await ack(wrong)).status, 409, JSON.stringify(wrong));
		}
		assert.equal((await t.read()).header.state, 'ended', 'a refused acknowledgement changes nothing');
		const op = opId();
		const first = await ack({}, op);
		assert.deepEqual([first.status, first.body.state], [200, 'acknowledged']);
		// The answer was lost: the site reads the header, or sends it again; either is safe.
		const read = await t.read();
		assert.deepEqual([read.header.state, read.header.digest, read.header.count], ['acknowledged', header.digest, header.count]);
		assert.equal(read.status, 200);
		assert.deepEqual(await ack({}, op), first, 'the same acknowledgement again');
		assert.equal((await ack({}, opId())).body.state, 'acknowledged', 'and under another operation id');
		assert.equal((await getRaw(t.api, t.site.key, `/rooms/c12/sittings/${t.table.sitting}/record/operations`)).status, 410);
		await t.close();
	});

	test('a Pause is not acknowledged, and neither is a sitting that has no record', async () => {
		const t = await world();
		const paused = await t.pause();
		const { header } = await t.read();
		const path = `/rooms/c12/sittings/${t.table.sitting}/ack`;
		const body = { generation: header.generation, finalSeq: header.finalSeq, digest: header.digest };
		assert.equal((await t.api.call(t.site.key, 'POST', path, { op: opId(), ...body })).status, 409);
		assert.equal((await t.api.call(t.site.key, 'POST', '/rooms/c12/sittings/nope/ack', { op: opId(), ...body })).status, 404);
		assert.equal(paused.status, 200);
		await t.close();
	});

	test('a record stays readable until it is acknowledged, across the next sitting and a restart; an acknowledgement and a close are kept too', async () => {
		const t = await world({ dir: await tmpDir() });
		await t.register('hero');
		await t.end();
		const ended = t.table.sitting;
		const first = await t.read();
		assert.equal((await t.api.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId() })).status, 200);
		assert.equal((await t.read(ended)).text, first.text, 'the ended sitting’s record is still there after the next Start');
		const header = (await t.read(ended)).header;
		await t.restart();
		assert.deepEqual((await t.read(ended)).header, header, 'after a restart');
		assert.equal((await t.read(ended)).text, first.text);
		const body = { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest };
		assert.equal((await t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${ended}/ack`, body)).status, 200);
		await t.restart();
		assert.deepEqual([(await t.read(ended)).header.state, (await t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${ended}/ack`, body)).body.state], ['acknowledged', 'acknowledged'], 'an acknowledgement is kept and a retry after a restart is answered');
		const closed = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: 'close-1', state: 'closed' });
		await t.restart();
		assert.equal(JSON.stringify((await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: 'close-1', state: 'closed' })).body), JSON.stringify(closed.body), 'a receipt is kept');
		await t.close();
	});

	test('a close names no generation, discards the unfinished sitting and answers a receipt with no gameplay; a retried close answers it byte for byte', async () => {
		const t = await world();
		await t.register('hero');
		await t.act('hero', 'test/award', {}, t.asHost()).catch(() => {});
		const op = opId();
		const closed = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op, state: 'closed' });
		assert.equal(closed.status, 200, JSON.stringify(closed));
		const view = await t.view();
		assert.deepEqual(Object.keys(closed.body), ['op', 'room', 'sitting', 'generation', 'state', 'at', 'finalSeq', 'discarded'], 'the receipt is only this');
		assert.deepEqual([closed.body.state, closed.body.discarded, closed.body.sitting, closed.body.generation, closed.body.op, view.state], ['closed', true, t.table.sitting, t.table.generation, op, 'closed']);
		for (const mark of ['hero', 'MK_COPY_TEXT', 'values', '"hp"']) assert.ok(!JSON.stringify(closed.body).includes(mark), mark);
		const retry = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op, state: 'closed' });
		assert.equal(JSON.stringify(retry.body), JSON.stringify(closed.body));
		const other = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		assert.equal(JSON.stringify(other.body), JSON.stringify(closed.body), 'a table that is closed has one receipt');
		await t.close();
	});

	test('a close during a Pause discards every Pause: the record and the export are gone, nothing is accepted, and the receipt is all that is left', async () => {
		const t = await world();
		await t.register('hero');
		await t.pause();
		await t.resume();
		await t.act('hero', 'test/spend', { input: { ap: 1 } });
		await t.pause();
		const sitting = t.table.sitting;
		assert.equal((await t.read()).header.state, 'paused');
		const closed = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		assert.deepEqual([closed.status, closed.body.discarded], [200, true]);
		assert.equal((await t.read(sitting)).status, 404, 'the record cannot be read afterwards');
		assert.equal((await t.exported(sitting)).status, 409, 'nor the export');
		for (const [method, path, body] of [
			['PUT', '/items/x', { type: 'x', audience: 'host', data: {} }],
			['PATCH', `/sittings/${sitting}`, { state: 'active' }],
			['PUT', '/targets/new', { seat: 'ana', incarnation: t.ana.incarnation }],
			['PUT', '/seats/cy', { name: 'Cy' }]
		]) assert.equal((await t.table.send(method, path, body)).status, 409, `${method} ${path}`);
		assert.equal((await t.api.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId() })).status, 409, 'no new sitting');
		assert.equal((await t.api.call(t.site.key, 'PUT', '/rooms/c12', { name: 'again' })).status, 409);
		assert.equal((await t.view()).targets, undefined, 'the sitting’s participations are not shown');
		await t.close();
	});

	test('a close with seats connected: every socket is told the sitting is over and let go, and no ticket gets back in', async () => {
		const t = await world();
		await t.register('hero');
		const sockets = [await t.sit('host', 1, 'p-host'), await t.sit('ana', t.ana.incarnation, 'p-ana'), await t.sit('bo', t.bo.incarnation, 'p-bo')];
		await until(() => sockets.every((s) => received(s, 'sessionJoined').length), 'every seat to join');
		const closed = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		assert.equal(closed.status, 200);
		await until(() => sockets.every((s) => received(s, 'sittingChanged').some(([e]) => e.ended) && !s.connected), 'every socket to be told and let go');
		const again = await t.sit('ana', t.ana.incarnation, 'p-ana');
		assert.deepEqual([received(again, 'rejoinFailed').length, received(again, 'sessionJoined').length], [1, 0], 'a ticket of the closed sitting does not get back in');
		await t.close();
	});

	test('a close works from any state, also with no sitting under way, and does not need the generation the site lost track of', async () => {
		const t = await world();
		await t.end();
		const ended = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		assert.deepEqual([ended.status, ended.body.discarded], [200, false], 'an ended sitting stands: nothing unfinished to discard');
		const fresh = await world({}, 'c13');
		const none = await fresh.api.call(fresh.site.key, 'PUT', '/rooms/never', { name: 'never started' });
		assert.equal(none.status, 200);
		const closed = await fresh.api.call(fresh.site.key, 'PATCH', '/rooms/never', { op: opId(), state: 'closed' });
		assert.deepEqual([closed.status, closed.body.sitting, closed.body.discarded], [200, null, false]);
		assert.equal((await fresh.api.call(fresh.site.key, 'PATCH', '/rooms/never', { op: opId(), state: 'open' })).status, 400, 'a PATCH of a table is a close and nothing else');
		await Promise.all([t.close(), fresh.close()]);
	});

	test('a table closed from outside still lets the site acknowledge a sitting that ended before; and only the operator and the owner close', async () => {
		const t = await world();
		await t.register('hero');
		assert.equal((await t.api.call(t.asHost(), 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' })).status, 403);
		await t.end();
		const { header } = await t.read();
		const next = await t.api.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId() });
		assert.equal(next.status, 200);
		const closed = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		assert.equal(closed.body.discarded, true);
		const ack = await t.api.call(t.site.key, 'POST', `/rooms/c12/sittings/${header.sitting}/ack`, { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest });
		assert.deepEqual([ack.status, ack.body.state], [200, 'acknowledged']);
		await t.close();
	});

	test('a room id is never used again: a closed room keeps its id and receipt, and a deleted one answers its receipt to a retried close', async () => {
		const t = await world();
		const op = opId();
		const closed = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op, state: 'closed' });
		assert.equal((await t.api.call(t.site.key, 'DELETE', '/rooms/c12')).status, 200);
		assert.equal((await t.api.call(t.site.key, 'PUT', '/rooms/c12', { name: 'again' })).status, 410, 'opening it again is refused as gone');
		const retry = await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op, state: 'closed' });
		assert.equal(JSON.stringify(retry.body), JSON.stringify(closed.body), 'byte for byte, also after the room was deleted');
		const stranger = await t.api.call(t.api.operator, 'POST', '/sites', { name: 'B' });
		assert.equal((await t.api.call(stranger.body.key, 'PATCH', '/rooms/c12', { op, state: 'closed' })).status, 404, 'another site gets no receipt');
		await t.close();
	});
});

describe('a closed table', () => {
	test('a seat that held it by its invite secret is not let back in', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		const secret = (await t.table.send('POST', '/seats/ana/invite')).body.secret;
		const back = async () => {
			const socket = await t.connect({ sessionId: 'c12', playerId: 'ana', secret });
			await until(() => received(socket, 'sessionJoined').length || received(socket, 'rejoinFailed').length, 'an answer');
			return received(socket, 'sessionJoined').length === 1;
		};
		assert.equal(await back(), true, 'the secret seats the holder while the table is open');
		assert.equal((await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' })).status, 200);
		assert.equal(await back(), false, 'not after the close');
	});

	test('a chat line that waited behind the close is not kept', async (ctx) => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const hold = { armed: false, release: /** @type {null|(() => void)} */ (null), id: '' };
		const storage = {
			...real,
			saveMeta: async (/** @type {string} */ id, /** @type {any} */ meta) => {
				hold.id = id;
				if (hold.armed && meta.closed) {
					hold.armed = false;
					await new Promise((r) => (hold.release = () => r(undefined)));
				}
				return real.saveMeta(id, meta);
			}
		};
		const t = await world({ storage });
		ctx.after(() => t.close());
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		ana.emit('sendChat', { op: crypto.randomUUID(), text: 'before' });
		await until(() => received(ana, 'chatMessage').length === 1, 'the first line');
		hold.armed = true;
		const closing = t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' });
		await until(() => hold.release, 'the close\u2019s write has started');
		ana.emit('sendChat', { op: crypto.randomUUID(), text: 'after' });
		await ana.timeout(2000).emitWithAck('commandsSince', 0); // the line has reached the hub and waits behind the close
		hold.release?.();
		assert.equal((await closing).status, 200);
		await t.hub.flush();
		assert.deepEqual((await real.load(hold.id))?.meta.chat.map((/** @type {any} */ m) => m.text), ['before']);
	});
});

describe('the words of a refusal', () => {
	test('a socket’s refusal on an ended sitting says it has ended, and a Start on a browser’s table says it has none to start', async () => {
		// End drops the seats' sockets: what a socket sends after it is what was queued behind the End.
		assert.deepEqual(frozenRefusal(/** @type {any} */ ({ paused: false, sittingEnded: true })), { error: 'That session has ended.', code: CODES.sittingEnded });
		assert.deepEqual(frozenRefusal(/** @type {any} */ ({ paused: true })), { error: 'The session is paused.', code: CODES.sittingPaused });

		const api = await startApi();
		const created = await createSession(await api.connect());
		const start = await api.call(api.operator, 'POST', `/rooms/${created.sessionId}/sittings`, { op: opId() });
		assert.deepEqual([start.status, start.body.error], [409, 'A table opened in a browser has no sittings to start.']);
		await api.close();
	});
});
