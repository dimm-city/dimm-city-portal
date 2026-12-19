// A paused room is imported, and a sitting resumed, only with room in its record for the reductions still outstanding (not for
// the whole reserve an ordinary operation leaves free): the participations still to depart or narrow, the seats and the items.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { world, opId, importOn } from './recordFixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { startApi } from '../apiFixtures.js';
import { testRuleSet } from '../testRuleSet.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { CODES } from '../../../src/lib/server/codes.js';
import { MAX_RECORD_OPS, outstandingOf, reserveOf } from '../../../src/lib/server/records.js';

after(removeTmpDirs);

describe('the reductions still outstanding', () => {
	test('outstandingOf counts only what is left to reduce, by the live rule of a final audience', () => {
		const at = (audience, inc) => ({ state: 'present', seat: 'ana', incarnation: 1, audience, ...(inc ? { inc } : {}) });
		const held = { targets: [at(['ana'], { ana: 1 }), at('everyone'), at('host'), at(['ana'], { ana: 2 }), { ...at('everyone'), state: 'left' }], seats: 2, items: [{ audience: 'host' }, { audience: 'everyone' }] };
		// departures 4; narrowings: everyone and the stale owner (2); seats 2; items: 2 removals + 1 Hide
		assert.equal(outstandingOf(held).ops, 4 + 2 + 2 + 2 + 1);
		assert.ok(outstandingOf(held).ops < reserveOf({ participations: 4, seats: 2, items: 2 }).ops);
	});
});

describe('import', () => {
	test('a real Pause with 4 994 lines, one private participation, two seats and two hidden items has six lines left and needs five: it imports, resumes, takes all five removals and ends', { timeout: 120_000 }, async () => {
		const t = await world();
		assert.equal((await t.register('hero', { audience: 'everyone' })).status, 200);
		for (const id of ['a', 'b']) assert.equal((await t.table.send('PUT', `/items/${id}`, { type: 'handout', audience: 'everyone', data: {} })).status, 200);
		for (let v = 1; v <= 4986; v++) assert.equal((await t.table.send('PATCH', '/items/a', { version: v, data: {} })).status, 200);
		assert.equal((await t.table.send('PATCH', '/targets/hero', { audience: ['ana'], expect: 1 })).status, 200);
		assert.equal((await t.table.send('PATCH', '/items/a', { audience: 'host', version: 4987 })).status, 200);
		assert.equal((await t.table.send('PATCH', '/items/b', { audience: 'host', version: 1 })).status, 200);
		assert.equal((await t.pause()).body.count, 4994);
		assert.ok(reserveOf({ participations: 1, seats: 2, items: 2 }).ops > MAX_RECORD_OPS - 4994, 'the whole reserve would refuse it');
		const imp = await importOn(await t.exported());
		assert.equal(imp.status, 200, JSON.stringify(imp.body));
		const resumed = await imp.other.call(imp.site.key, 'PATCH', `/rooms/c12/sittings/${t.table.sitting}`, { op: opId(), generation: t.table.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		const send = (method, path) => imp.other.call(imp.site.key, method, `/rooms/c12${path}`, { op: opId(), sitting: t.table.sitting, generation: resumed.body.generation });
		for (const [method, path] of [['DELETE', '/targets/hero'], ['DELETE', '/seats/ana'], ['DELETE', '/seats/bo'], ['DELETE', '/items/a'], ['DELETE', '/items/b']]) {
			const r = await send(method, path);
			assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.body)}`);
		}
		const ended = await imp.other.call(imp.site.key, 'PATCH', `/rooms/c12/sittings/${t.table.sitting}`, { op: opId(), generation: resumed.body.generation, state: 'ended' });
		assert.deepEqual([ended.status, ended.body.count], [200, 4999]);
		await imp.other.close();
		await t.close();
	});

	test('a paused import that lacks the room is refused 409 reserve_missing before any room exists; an ended one always imports', async () => {
		const t = await world();
		assert.equal((await t.register('hero', { audience: 'everyone' })).status, 200);
		assert.equal((await t.pause()).status, 200);
		const doc = JSON.parse((await t.exported()).text);
		const generation = doc.record.generations.at(-1).id;
		const padded = (count) => {
			const lines = [...doc.record.lines];
			for (let n = lines.length + 1; n <= count; n++) lines.push(JSON.stringify({ n, seq: n, op: `pad-${n}`, generation, at: '2026-01-01T00:00:00.000Z', actor: { caller: 'site' }, type: 'item.update', data: { item: 'x', version: n } }));
			return { bytes: Buffer.from(JSON.stringify({ ...doc, record: { ...doc.record, lines } })) };
		};
		// hero (everyone): narrowing and departure, and the seats ana and bo: four.
		const lacking = await importOn(padded(MAX_RECORD_OPS - 3));
		assert.deepEqual([lacking.status, lacking.body.code], [409, CODES.reserveMissing]);
		assert.equal((await lacking.other.call(lacking.site.key, 'GET', '/rooms/c12')).status, 404, 'no room exists');
		assert.deepEqual((await lacking.other.call(lacking.site.key, 'GET', '/rooms')).body.rooms ?? [], []);
		await lacking.other.close();
		const enough = await importOn(padded(MAX_RECORD_OPS - 4));
		assert.equal(enough.status, 200, JSON.stringify(enough.body));
		await enough.other.close();
		assert.equal((await t.end()).status, 200);
		const ended = JSON.parse((await t.exported()).text);
		assert.equal(ended.state, 'ended');
		const again = await importOn({ bytes: Buffer.from(JSON.stringify(ended)) });
		assert.equal(again.status, 200, 'an ended export needs no reserve');
		await again.other.close();
		await t.close();
	});
});

describe('Resume of a stored table written before the reserve existed', () => {
	test('is refused 409 reserve_missing, the sitting stays paused, and End works', async () => {
		const dir = await tmpDir();
		const t = await world({ dir });
		assert.equal((await t.register('hero', { audience: 'everyone' })).status, 200);
		assert.equal((await t.pause()).status, 200);
		await t.api.hub.flush();
		await t.api.close();
		// The stored record grows to the cap's edge, as one a Portal without the reserve filled would have.
		const room = readdirSync(dir).find((d) => existsSync(path.join(dir, d, 'meta.json')) && JSON.parse(readFileSync(path.join(dir, d, 'meta.json'), 'utf8')).api);
		const metaFile = path.join(dir, room, 'meta.json');
		const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
		const [sitting, rec] = meta.records[0];
		const generation = rec.generations.at(-1).id;
		const pad = [];
		for (let n = rec.count + 1; n <= MAX_RECORD_OPS - 1; n++) pad.push(JSON.stringify({ n, seq: n, op: `pad-${n}`, generation, at: '2026-01-01T00:00:00.000Z', actor: { caller: 'site' }, type: 'item.update', data: { item: 'x', version: n } }));
		appendFileSync(path.join(dir, room, 'records', `${sitting}.ndjson`), pad.map((l) => '\n' + l).join(''));
		rec.count = MAX_RECORD_OPS - 1;
		writeFileSync(metaFile, JSON.stringify(meta));
		const api = await startApi({ ruleSets: [testRuleSet], storage: createFileStorage(dir) });
		Object.assign(t, api, { api });
		t.table.api = api;
		const refused = await t.resume();
		assert.deepEqual([refused.status, refused.body.code], [409, CODES.reserveMissing], JSON.stringify(refused.body));
		assert.equal((await t.view()).state, 'paused');
		const ended = await t.end();
		assert.equal(ended.status, 200, JSON.stringify(ended.body));
		await t.close();
	});
});
