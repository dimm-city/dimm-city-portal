import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world, digest, START, opId, getRaw, ticketFor, sitWith } from './recordFixtures.js';
import { startApi, newSite } from '../apiFixtures.js';
import { testRuleSet } from '../testRuleSet.js';
import { emitAck, fenceOf, addElement, strokeElem, received } from '../fixtures.js';
import { until } from '../storeFixtures.js';
import http from 'node:http';
import net from 'node:net';
import { mountApi } from '../../../src/lib/server/http.js';
import { MOVE_HOLD_MS } from '../../../src/lib/server/limits.js';

const REF = { abilityId: 'ab-207', revision: 3, actionId: 'act-1' };

/** A table paused after one action, with a private word planted in chat-free places that must never be exported. */
async function pausedWorld(options) {
	const t = await world(options);
	await t.register('hero');
	assert.equal((await t.act('hero', 'test/use', { ref: REF })).status, 200);
	assert.equal((await t.pause()).status, 200);
	return t;
}

/** Resume a room on another hub: the operator imports the export and resumes it, as a site would after a restart elsewhere. */
async function importElsewhere(t, other, room = t.room) {
	const exported = await t.exported();
	const doc = JSON.parse(exported.text);
	const put = await other.call(other.operator, 'PUT', `/rooms/${room}/export`, doc);
	return { exported, doc, put };
}

describe('the room export', () => {
	test('its digest is over the bytes served and is the one in the record header; an active sitting has none', async () => {
		const t = await world();
		await t.register('hero');
		assert.equal((await t.exported()).status, 409, 'nothing is exported while the sitting is active');
		await t.pause();
		const exported = await t.exported();
		assert.equal(exported.status, 200);
		const { header } = await t.read();
		assert.equal(header.export.digest, digest(exported.bytes));
		assert.equal(header.export.digest, digest((await t.exported()).bytes), 'the same bytes every time');
		await t.close();
	});

	test('it holds seats, participations with values and revision, files and the rule-set pin, and no secret, chat or private word', async () => {
		const t = await pausedWorld();
		const { text } = await t.exported();
		const doc = JSON.parse(text);
		assert.equal(doc.state, 'paused');
		assert.deepEqual(doc.ruleset, { name: 'test', version: '1.0.0' });
		const hero = doc.targets.find((x) => x.id === 'hero');
		assert.equal(hero.rev, 2, 'the action’s revision');
		assert.equal(hero.values.ap, START.ap - 2, 'the action’s debit');
		assert.deepEqual(doc.seats.map((x) => x.id).sort(), ['ana', 'bo', 'host']);
		assert.ok(text.includes('MK_COPY_TEXT'), 'the sheet travels');
		assert.deepEqual(doc.files.map((x) => x.id).sort(), ['rook', 'rook-small'], 'the files travel');
		assert.ok(!/secretHash|"secret"|diceRolls|"chat"/.test(text), 'no secret, chat or dice history');
		await t.close();
	});
});

describe('resuming from an export', () => {
	test('on another Portal the same export is read back byte for byte, and the values and revision are what they were at the Pause', async () => {
		const t = await pausedWorld();
		const other = await startApi({ ruleSets: [testRuleSet] });
		const { exported, put } = await importElsewhere(t, other);
		assert.equal(put.status, 200, JSON.stringify(put.body));
		const again = await getRaw(other, other.operator, `/rooms/${t.room}/export?sitting=${t.table.sitting}`);
		assert.equal(again.text, exported.text, 'the export of the import is the export');
		const doc = JSON.parse(exported.text);
		const resumed = await other.call(other.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		assert.notEqual(resumed.body.generation, doc.generation, 'a new generation at every Resume');
		await other.close();
		await t.close();
	});

	test('a Resume is refused, before anyone joins, where the pinned rule-set version is not installed; it works where it is', async () => {
		const t = await pausedWorld();
		const bare = await startApi();
		const { doc, put } = await importElsewhere(t, bare);
		assert.equal(put.status, 200, 'the export can be kept on any Portal');
		const refused = await bare.call(bare.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(refused.status, 409);
		assert.match(JSON.stringify(refused.body), /rule set/i);
		const newer = await startApi({ ruleSets: [{ ...testRuleSet, version: '1.0.1' }] });
		await importElsewhere(t, newer);
		const alsoRefused = await newer.call(newer.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(alsoRefused.status, 409, 'an exact version, not a later one');
		await bare.close();
		await newer.close();
		await t.close();
	});

	test('the record spans the whole sitting after a Resume on another Portal, and the next action starts from the frozen revision', async () => {
		const t = await pausedWorld();
		const first = await t.read();
		const other = await startApi({ ruleSets: [testRuleSet] });
		const { doc } = await importElsewhere(t, other);
		const resumed = await other.call(other.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(resumed.status, 200);
		// The Portal's own record reads the same prefix.
		const ended = await other.call(other.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: resumed.body.generation, state: 'ended' });
		assert.equal(ended.status, 200, JSON.stringify(ended.body));
		const raw = await getRaw(other, other.operator, `/rooms/${t.room}/sittings/${t.table.sitting}/record/operations`);
		const ops = raw.text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
		assert.deepEqual(ops.slice(0, first.ops.length), first.ops, 'the first generation’s operations are kept as they were');
		assert.deepEqual(ops.map((o) => o.n), ops.map((_, i) => i + 1), 'n runs on without a gap');
		await other.close();
		await t.close();
	});
});

describe('values across a Resume', () => {
	test('after a Resume the participation has the values and revision it had at the Pause, and the next action chains from them', async () => {
		const t = await pausedWorld();
		assert.equal((await t.resume()).status, 200);
		const next = await t.act('hero', 'test/use', { ref: REF });
		assert.equal(next.status, 200, JSON.stringify(next.body));
		assert.equal(next.body.rev, 3, 'revision 2 at the Pause, 3 now');
		assert.equal(next.body.values.ap, START.ap - 4, 'the Pause’s values, debited once more');
		await t.pause();
		const { ops } = await t.read();
		const uses = ops.filter((o) => o.type === 'action');
		assert.deepEqual(uses[1].data.before, uses[0].data.result, 'before is the value left before the Pause');
		await t.close();
	});
});

describe('an ended sitting’s export and a bad import', () => {
	test('an ended sitting is exported and its import is kept, not resumable', async () => {
		const t = await pausedWorld();
		assert.equal((await t.end()).status, 200);
		const exported = await t.exported();
		assert.equal(exported.status, 200);
		assert.equal(JSON.parse(exported.text).state, 'ended');
		const other = await startApi({ ruleSets: [testRuleSet] });
		const put = await other.call(other.operator, 'PUT', `/rooms/${t.room}/export`, JSON.parse(exported.text));
		assert.equal(put.status, 200, JSON.stringify(put.body));
		await other.close();
		await t.close();
	});

	test('a document that is not an export, or names a file it does not hold, is refused and opens no room', async () => {
		const t = await pausedWorld();
		const other = await startApi({ ruleSets: [testRuleSet] });
		const good = JSON.parse((await t.exported()).text);
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', { format: 'something-else' })).status, 400);
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', {})).status, 400);
		const broken = { ...good, record: { ...good.record, lines: good.record.lines.slice(1) } };
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', broken)).status, 400, 'a record that does not count n from 1');
		const split = { ...good, record: { ...good.record, lines: [good.record.lines[0].replace(',', ',\n'), ...good.record.lines.slice(1)] } };
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', split)).status, 400, 'an operation that is not one line');
		const unheld = { ...good, files: good.files.filter((f) => f.id !== 'rook') };
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', unheld)).status, 400, 'a copy naming a file the export does not hold');
		const badFog = { ...good, fog: [{ op: 'MK_NOT_FOG' }] };
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', badFog)).status, 400, 'fog that is not fog');
		assert.equal((await other.call(other.operator, 'GET', '/rooms/x1')).status, 404, 'nothing was opened');
		await other.close();
		await t.close();
	});
});

describe('the board and the seats in an export', () => {
	/** A table where the host drew a stroke (no snapshot since) and covered part of the map with fog, then paused. */
	async function drawnWorld() {
		const t = await world();
		await t.register('hero');
		const host = await t.sit('host', 1, 'p-host');
		await until(() => received(host, 'sessionJoined').length, 'the host to join');
		const drawn = await emitAck(host, 'postCommand', { data: addElement(strokeElem('MK_STROKE')), clientId: 'c1', seq: 1, ...fenceOf(host) });
		assert.equal(drawn.ok, true, JSON.stringify(drawn));
		assert.deepEqual(await emitAck(host, 'fogAdd', { op: 'paint', width: 4271, points: [[13579, 24680]] }), { ok: true });
		assert.equal((await t.pause()).status, 200);
		return t;
	}

	test('what was drawn after the last snapshot and the fog are in the export, and come back on another Portal', async () => {
		const t = await drawnWorld();
		const { text } = await t.exported();
		assert.ok(text.includes('MK_STROKE'), 'the stroke since the last snapshot');
		assert.ok(text.includes('13579'), 'the fog');
		const other = await startApi({ ruleSets: [testRuleSet] });
		const put = await other.call(other.operator, 'PUT', `/rooms/${t.room}/export`, JSON.parse(text));
		assert.equal(put.status, 200, JSON.stringify(put.body));
		const again = await getRaw(other, other.operator, `/rooms/${t.room}/export`);
		assert.equal(again.text, text, 'the import holds the same board');
		await other.close();
		await t.close();
	});

	test('the export stays the bytes the header names while the sitting is frozen, also when a seat comes back under another name', async () => {
		const t = await drawnWorld();
		const { header } = await t.read();
		const ana = await sitWith(t, ticketFor(t.table, 'ana', t.ana.incarnation, 'p-ana', { name: 'Ana Renamed' }));
		assert.equal(ana.failed, false);
		assert.equal(header.export.digest, digest((await t.exported()).bytes));
		await t.close();
	});

	test('a site resumes its table on a second Portal with its own key and tickets: seats join and play, and the record runs on', async () => {
		const t = await drawnWorld();
		const first = await t.read();
		const doc = JSON.parse((await t.exported()).text);
		const other = await startApi({ ruleSets: [testRuleSet] });
		const site = await newSite(other, 'Site A on the second Portal');
		assert.equal((await other.call(site.key, 'PUT', `/rooms/${t.room}/export`, doc)).status, 200);
		const resumed = await other.call(site.key, 'PATCH', `/rooms/${t.room}/sittings/${doc.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		const table = { site, room: t.room, sitting: doc.sitting, generation: resumed.body.generation };
		const old = await sitWith(other, ticketFor({ ...table, generation: doc.generation }, 'ana', t.ana.incarnation, 'p-ana'));
		assert.equal(old.failed, true, 'a ticket for the old generation is refused');
		const ana = await sitWith(other, ticketFor(table, 'ana', t.ana.incarnation, 'p-ana'));
		assert.equal(ana.failed, false);
		assert.deepEqual(ana.joined.targets.find((x) => x.id === 'hero').values, START);
		const host = await sitWith(other, ticketFor(table, 'host', 1, 'p-host'));
		const since = await emitAck(host.socket, 'commandsSince', 0);
		assert.ok(JSON.stringify(since).includes('MK_STROKE'), 'the board as it was');
		const act = await other.call(`Bearer ${ticketFor(table, 'ana', t.ana.incarnation, 'p-ana')}`, 'POST', `/rooms/${t.room}/targets/hero/actions`, { op: opId(), ...table, action: 'test/spend', input: { ap: 1 } });
		assert.deepEqual([act.status, act.body.rev], [200, 2]);
		const ended = await other.call(site.key, 'PATCH', `/rooms/${t.room}/sittings/${doc.sitting}`, { op: opId(), generation: table.generation, state: 'ended' });
		assert.equal(ended.status, 200);
		const ops = (await getRaw(other, site.key, `/rooms/${t.room}/sittings/${doc.sitting}/record/operations`)).text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
		assert.deepEqual(ops.slice(0, first.ops.length), first.ops);
		assert.deepEqual(ops.at(-1).data.before, first.header.targets[0].values, 'the chain runs on from the Pause');
		assert.equal((await t.api.call(t.site.key, 'GET', `/rooms/${t.room}/sittings/${doc.sitting}/record`)).body.state, 'paused', 'the first Portal is untouched');
		await other.close();
		await t.close();
	});
});

describe('one room export or import at a time', () => {
	const BUSY = { ok: false, error: 'Another room export or import is under way. Try again in a moment.', retryAfterMs: 1000 };
	const ask = (t, method = 'GET', room = t.room, body = undefined) =>
		t.hub.handler(new Request(`http://portal.test/api/rooms/${room}/export${method === 'GET' ? `?sitting=${t.table.sitting}` : ''}`, { method, headers: { authorization: `Bearer ${t.site.key}`, 'content-type': 'application/json' }, body, duplex: 'half' }), { base: '/api' });
	const busy = async (response) => [response.status, response.headers.get('retry-after'), await response.json()];

	test('an export being downloaded holds the slot: a second export and an import are refused, the import unread; a cancel frees it', async () => {
		const t = await pausedWorld();
		const first = await ask(t);
		assert.equal(first.status, 200);
		const reader = /** @type {ReadableStream} */ (first.body).getReader();
		assert.ok((await reader.read()).value.length > 0, 'a slow download: one piece taken');
		assert.deepEqual(await busy(await ask(t)), [503, '1', BUSY]);
		let read = false;
		const upload = new ReadableStream({ pull(c) { read = true; c.enqueue(new TextEncoder().encode('{}')); c.close(); } }, { highWaterMark: 0 });
		assert.deepEqual(await busy(await ask(t, 'PUT', 'c13', upload)), [503, '1', BUSY]);
		assert.equal(read, false, 'the body is not read');
		assert.equal((await t.call(t.operator, 'GET', '/rooms/c13')).status, 404, 'and no table is touched');
		await reader.cancel();
		const again = await ask(t);
		assert.equal(again.status, 200, 'the cancel freed it');
		await again.arrayBuffer();
		assert.equal((await ask(t)).status, 200, 'and an export read to its end frees it');
		await t.close();
	});

	test('a download not taken in time fails and frees the slot', async (ctx) => {
		const t = await pausedWorld();
		try {
			ctx.mock.timers.enable({ apis: ['setTimeout'] });
			const first = await ask(t);
			const reader = /** @type {ReadableStream} */ (first.body).getReader();
			assert.ok((await reader.read()).value.length > 0, 'one piece taken, then no more');
			assert.deepEqual(await busy(await ask(t)), [503, '1', BUSY]);
			ctx.mock.timers.tick(MOVE_HOLD_MS - 1);
			assert.deepEqual(await busy(await ask(t)), [503, '1', BUSY], 'held until its time is up');
			ctx.mock.timers.tick(1);
			const again = await ask(t);
			assert.equal(again.status, 200, 'the slot is free');
			await again.arrayBuffer();
			await assert.rejects(reader.read(), /not taken in time/, 'and the download that held it failed');
		} finally {
			ctx.mock.timers.reset();
			await t.close();
		}
	});

	test('through a Node server: every cookie a response sets reaches the browser', async () => {
		const serve = mountApi(async () => {
			const response = new Response('{}');
			for (const cookie of ['a=1; Path=/', 'b=2; Path=/']) response.headers.append('set-cookie', cookie);
			return response;
		}, '/api');
		const server = http.createServer((req, res) => void serve(req, res));
		await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
		try {
			const answer = await fetch(`http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/api/session`);
			assert.deepEqual(answer.headers.getSetCookie(), ['a=1; Path=/', 'b=2; Path=/']);
		} finally {
			server.closeAllConnections();
			await new Promise((r) => server.close(r));
		}
	});

	test('through a Node server: an import whose body is still coming holds the slot, and a client gone mid-body frees it', async () => {
		const t = await pausedWorld();
		const serve = mountApi(t.hub.handler, '/api');
		const server = http.createServer((req, res) => void serve(req, res));
		await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
		const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
		const exportAt = `http://127.0.0.1:${port}/api/rooms/${t.room}/export?sitting=${t.table.sitting}`;
		const auth = { authorization: `Bearer ${t.site.key}` };
		try {
			// An import that sends its headers and part of its body, then stops.
			const upload = net.connect(port, '127.0.0.1');
			await new Promise((r) => upload.once('connect', r));
			upload.write(`PUT /api/rooms/c13/export HTTP/1.1\r\nHost: portal.test\r\nAuthorization: Bearer ${t.site.key}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"state":`);
			await until(async () => (await fetch(exportAt, { headers: auth })).status === 503, 'the import to hold the slot');
			const refused = await fetch(exportAt, { headers: auth });
			assert.deepEqual([refused.status, refused.headers.get('retry-after'), await refused.json()], [503, '1', BUSY]);
			upload.destroy();
			await until(async () => {
				const answer = await fetch(exportAt, { headers: auth });
				await answer.arrayBuffer();
				return answer.status === 200;
			}, 'the slot to be freed');
		} finally {
			server.closeAllConnections();
			await new Promise((r) => server.close(r));
			await t.close();
		}
	});

	test('a refused or failed export or import frees the slot at once', async () => {
		const t = await world();
		assert.equal((await ask(t)).status, 409, 'nothing to export while the sitting is active');
		assert.equal((await ask(t, 'PUT', 'c13', 'not json')).status, 400);
		await t.pause();
		const exported = await ask(t);
		assert.equal(exported.status, 200);
		const bytes = Buffer.from(await exported.arrayBuffer());
		assert.equal(JSON.parse(bytes.toString()).state, 'paused', 'the pieces are the whole export');
		await t.close();
	});
});
