// A restriction the record could not hold is never undone by a delayed enable (design section 5a): once a sitting's record has
// refused anything as record_full it takes reductions only for the rest of the sitting, whatever room is freed after, and a
// restriction that changes nothing is answered as done only together with that guarantee.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { world, opId, importOn } from './recordFixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { CODES } from '../../../src/lib/server/codes.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';

after(removeTmpDirs);

/**
 * The reproduction: `hero` private (`off` is what "turning it off" sets) and a second target `two` shared with everyone; the hidden items
 * `note`, `spare` and `log`, and `shown`, which everyone sees. The record is filled with `log` until it refuses.
 */
async function table({ dir, storage, off = 'host' } = {}) {
	const t = await world(storage ? { storage } : { dir });
	assert.equal((await t.register('hero', { audience: off === 'host' ? 'host' : ['ana'] })).status, 200);
	assert.equal((await t.register('two', { audience: 'everyone' })).status, 200);
	for (const id of ['note', 'spare', 'log']) assert.equal((await t.table.send('PUT', `/items/${id}`, { type: 'handout', audience: 'host', data: {} })).status, 200);
	assert.equal((await t.table.send('PUT', '/items/shown', { type: 'handout', audience: 'everyone', data: {} })).status, 200);
	t.off = off === 'host' ? 'host' : ['ana'];
	let version = 1;
	for (;;) {
		const r = await t.table.send('PATCH', '/items/log', { version, data: { version } });
		if (r.status !== 200) {
			// 503 where the storage refuses to keep the mark (below): the refusal is then not answered as record_full.
			assert.ok(r.body.code === CODES.recordFull || r.status === 503, JSON.stringify(r.body));
			break;
		}
		version = r.body.version;
	}
	return t;
}

/** The two enables the site held back, each naming version 1. */
const delayed = (send) => [send('PATCH', '/targets/hero', { audience: 'everyone', expect: 1 }), send('PATCH', '/items/note', { audience: 'everyone', version: 1 })];
const refusedFull = async (answers) => {
	for (const a of await Promise.all(answers)) assert.deepEqual([a.status, a.body.code], [409, CODES.recordFull], JSON.stringify(a.body));
};

/** The restrictions that change nothing, then the room freed, as in the report. */
async function restrictAndFree(t) {
	const turnOff = opId();
	const hide = opId();
	const off = await t.table.send('PATCH', '/targets/hero', { op: turnOff, audience: t.off, expect: 1 });
	assert.deepEqual([off.status, off.body], [200, { ok: true, target: 'hero', audienceVersion: 1 }], 'done: the current version, unchanged');
	const hidden = await t.table.send('PATCH', '/items/note', { op: hide, audience: 'host', version: 1 });
	assert.deepEqual([hidden.status, hidden.body], [200, { ok: true, id: 'note', version: 1 }]);
	assert.deepEqual(await t.table.send('PATCH', '/targets/hero', { op: turnOff, audience: t.off, expect: 1 }), off, 'a retry is answered alike');
	assert.deepEqual(await t.table.send('PATCH', '/items/note', { op: hide, audience: 'host', version: 1 }), hidden);
	assert.equal((await t.table.send('DELETE', '/targets/two')).status, 200, 'room is freed');
	assert.equal((await t.table.send('DELETE', '/items/spare')).status, 200);
	return { turnOff, off, hide, hidden };
}

describe('once the record has refused something as full, a delayed enable is refused too', () => {
	for (const off of ['host', 'owner']) {
		test(`the report's sequence, hero private as ${off}: both delayed enables at version 1 are refused record_full`, { timeout: 120_000 }, async () => {
			const t = await table({ off });
			await restrictAndFree(t);
			await refusedFull(delayed(t.table.send));
			await t.pause();
			const { ops } = await t.read();
			assert.ok(!ops.some((o) => o.type === 'target.audience' || o.type === 'item.audience'), 'the restrictions that changed nothing left no line');
			await t.close();
		});
	}

	test('the same after the hub is restarted from storage between freeing the room and the enables; a retry is answered alike after it', { timeout: 120_000 }, async () => {
		const t = await table({ dir: await tmpDir() });
		const { turnOff, off, hide, hidden } = await restrictAndFree(t);
		await t.restart();
		await refusedFull(delayed(t.table.send));
		assert.deepEqual(await t.table.send('PATCH', '/targets/hero', { op: turnOff, audience: t.off, expect: 1 }), off);
		assert.deepEqual(await t.table.send('PATCH', '/items/note', { op: hide, audience: 'host', version: 1 }), hidden);
		await t.close();
	});

	test('a restriction that changes nothing is not answered as done while the mark cannot be stored', { timeout: 120_000 }, async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let refuseMark = true;
		const marked = (meta) => JSON.stringify(meta.records ?? []).includes('"reductionsOnly":true');
		const storage = { ...real, saveMeta: async (id, meta) => (refuseMark && marked(meta) ? Promise.reject(new Error('disk full')) : real.saveMeta(id, meta)) };
		const t = await table({ storage });
		const hide = opId();
		const turnOff = opId();
		assert.equal((await t.table.send('PATCH', '/items/note', { op: hide, audience: 'host', version: 1 })).status, 503, 'not done: the mark is not kept');
		assert.equal((await t.table.send('PATCH', '/targets/hero', { op: turnOff, audience: 'host', expect: 1 })).status, 503);
		refuseMark = false;
		const hidden = await t.table.send('PATCH', '/items/note', { op: hide, audience: 'host', version: 1 });
		assert.deepEqual([hidden.status, hidden.body], [200, { ok: true, id: 'note', version: 1 }], 'the same operation, once the mark is kept');
		assert.equal((await t.table.send('PATCH', '/targets/hero', { op: turnOff, audience: 'host', expect: 1 })).status, 200);
		assert.equal((await t.table.send('DELETE', '/targets/two')).status, 200, 'room is freed');
		assert.equal((await t.table.send('DELETE', '/items/spare')).status, 200);
		await refusedFull(delayed(t.table.send));
		await t.close();
	});

	test('the same after export, import on a second Portal and Resume', { timeout: 120_000 }, async () => {
		const t = await table();
		await restrictAndFree(t);
		assert.equal((await t.pause()).status, 200);
		const exported = await t.exported();
		assert.equal(JSON.parse(exported.text).record.reductionsOnly, true, 'the export carries it');
		const imp = await importOn(exported);
		assert.equal(imp.status, 200, JSON.stringify(imp.body));
		const resumed = await imp.other.call(imp.site.key, 'PATCH', `/rooms/c12/sittings/${t.table.sitting}`, { op: opId(), generation: t.table.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		const send = (method, path, body) => imp.other.call(imp.site.key, method, `/rooms/c12${path}`, { op: opId(), sitting: t.table.sitting, generation: resumed.body.generation, ...body });
		await refusedFull(delayed(send));
		assert.equal((await send('PATCH', '/items/note', { version: 1, data: {} })).body.code, CODES.recordFull, 'any ordinary operation');
		assert.equal((await send('PUT', '/seats/cy', { name: 'Cy' })).body.code, CODES.recordFull, 'no seat, so no new incarnation to share with');
		assert.equal((await send('DELETE', '/items/log', {})).status, 200, 'reductions still go');
		assert.equal((await imp.other.call(imp.site.key, 'GET', '/rooms/c12/export')).status, 409, 'a table resumed and not frozen again is not exported');
		await imp.other.close();
		await t.close();
	});

	test('a restriction that really narrows is recorded in that state, advances the version, and its retry is answered alike', { timeout: 120_000 }, async () => {
		const t = await table();
		const narrow = opId();
		const hide = opId();
		const first = await t.table.send('PATCH', '/targets/two', { op: narrow, audience: 'host', expect: 1 });
		assert.deepEqual(first.body, { ok: true, target: 'two', audienceVersion: 2 });
		const hidden = await t.table.send('PATCH', '/items/shown', { op: hide, audience: 'host', version: 1 });
		assert.deepEqual(hidden.body, { ok: true, id: 'shown', version: 2 });
		assert.deepEqual(await t.table.send('PATCH', '/targets/two', { op: narrow, audience: 'host', expect: 1 }), first);
		assert.deepEqual(await t.table.send('PATCH', '/items/shown', { op: hide, audience: 'host', version: 1 }), hidden);
		await t.pause();
		const { ops } = await t.read();
		assert.equal(ops.filter((o) => o.op === narrow || o.op === hide).length, 2, 'each recorded once');
		await t.close();
	});

	test('a new sitting starts with the flag cleared', { timeout: 120_000 }, async () => {
		const t = await table();
		assert.equal((await t.table.send('PATCH', '/items/note', { version: 1, data: {} })).body.code, CODES.recordFull);
		assert.equal((await t.end()).status, 200);
		const started = await t.api.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId() });
		assert.equal(started.status, 200, JSON.stringify(started.body));
		const r = await t.api.call(t.site.key, 'PUT', '/rooms/c12/items/fresh', { op: opId(), sitting: started.body.sitting, generation: started.body.generation, type: 'handout', audience: 'everyone', data: {} });
		assert.equal(r.status, 200, JSON.stringify(r.body));
		await t.close();
	});
});
