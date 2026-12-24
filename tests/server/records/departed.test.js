// A seat taken away leaves the participations and items that named it exactly as they were (the hub never rewrites them): a
// participation keeps its evidence and its (seat, incarnation), an item's audience still names the seat at the incarnation
// it had. An export holds that, an import takes it back, and a new holder of the seat id (a later incarnation) sees nothing of it.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { world, opId, ticketFor, importOn, putFile, png, getRaw } from './recordFixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { MAX_WAITING_PER_SEAT } from '../../../src/lib/server/limits.js';

after(removeTmpDirs);

/** What a seat of the imported table is sent: its ticket is the imported table's site's. */
async function seen(imp, t, seat, incarnation, generation) {
	const table = { site: imp.site, room: 'c12', sitting: t.table.sitting, generation };
	const view = await imp.other.call(`Bearer ${ticketFor(table, seat, incarnation, `p-${seat}`)}`, 'GET', '/rooms/c12');
	assert.equal(view.status, 200, JSON.stringify(view.body));
	return view.body;
}

async function resume(imp, t) {
	const r = await imp.other.call(imp.site.key, 'PATCH', `/rooms/c12/sittings/${t.table.sitting}`, { op: opId(), generation: t.table.generation, state: 'active' });
	assert.equal(r.status, 200, JSON.stringify(r.body));
	return r.body.generation;
}

describe('a table whose seat was taken away exports and imports', () => {
	test('a participation that left, its seat removed: Pause, export, import, Resume and play on; the seat id reused is a stranger to it', async () => {
		const t = await world();
		assert.equal((await t.register('hero', { audience: ['ana'] })).status, 200);
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200);
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		assert.equal((await t.pause()).status, 200);
		const exported = await t.exported();
		const imp = await importOn(exported);
		assert.equal(imp.status, 200, JSON.stringify(imp.body));
		const again = await imp.other.call(imp.site.key, 'GET', '/rooms/c12/export');
		assert.equal(again.status, 200);
		const generation = await resume(imp, t);
		const send = (method, path, body) => imp.other.call(imp.site.key, method, `/rooms/c12${path}`, { op: opId(), sitting: t.table.sitting, generation, ...body });
		const back = await send('PUT', '/seats/ana', { name: 'Ana again' });
		assert.deepEqual([back.status, back.body.incarnation], [200, 2], 'the seat id comes back as a later incarnation');
		assert.equal((await send('PUT', '/items/n', { type: 'handout', audience: 'everyone', data: {} })).status, 200, 'play goes on');
		assert.equal((await send('DELETE', '/seats/ana', {})).status, 200);
		await imp.other.close();
		await t.close();
	});

	test('End straight from Pause, imported under a fresh room id', async () => {
		const t = await world();
		assert.equal((await t.register('hero', { audience: ['ana'] })).status, 200);
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200);
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		assert.equal((await t.pause()).status, 200);
		assert.equal((await t.end()).status, 200);
		const exported = await t.exported();
		assert.equal(exported.status, 200);
		const imp = await importOn(exported, 'c99');
		assert.equal(imp.status, 200, JSON.stringify(imp.body));
		await imp.other.close();
		await t.close();
	});

	test('a participation still present whose seat is gone keeps its evidence and its binding; a new holder of the seat id reads none of it', async () => {
		const t = await world();
		assert.equal((await t.register('hero', { audience: ['ana', 'bo'] })).status, 200);
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		assert.equal((await t.pause()).status, 200);
		const exported = await t.exported();
		const imp = await importOn(exported);
		assert.equal(imp.status, 200, JSON.stringify(imp.body));
		const generation = await resume(imp, t);
		const doc = (await imp.other.call(imp.site.key, 'GET', '/rooms/c12')).body;
		assert.deepEqual(doc.targets.map((x) => [x.id, x.state]), [['hero', 'present']]);
		const back = await imp.other.call(imp.site.key, 'PUT', '/rooms/c12/seats/ana', { op: opId(), sitting: t.table.sitting, generation, name: 'Ana again' });
		assert.equal(back.body.incarnation, 2);
		const stranger = await seen(imp, t, 'ana', 2, generation);
		const bo = await seen(imp, t, 'bo', t.bo.incarnation, generation);
		const hero = (view) => view.targets.find((x) => x.id === 'hero');
		assert.equal(hero(bo)?.values?.hp, 9, 'bo, who is in the audience, reads the copy and values');
		assert.equal(hero(stranger)?.values, undefined, 'the new holder of ana reads the basics only');
		await imp.other.close();
		await t.close();
	});

	test('an item keeps the audience it had: the members who remain see it, a new holder of the removed seat does not', async () => {
		const t = await world();
		assert.equal((await t.table.send('PUT', '/items/handout', { type: 'handout', audience: ['ana', 'bo'], data: { n: 1 } })).status, 200);
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		assert.equal((await t.pause()).status, 200);
		const exported = await t.exported();
		const imp = await importOn(exported);
		assert.equal(imp.status, 200, JSON.stringify(imp.body));
		const generation = await resume(imp, t);
		const back = await imp.other.call(imp.site.key, 'PUT', '/rooms/c12/seats/ana', { op: opId(), sitting: t.table.sitting, generation, name: 'Ana again' });
		assert.equal(back.body.incarnation, 2);
		assert.deepEqual((await seen(imp, t, 'bo', t.bo.incarnation, generation)).items.map((i) => i.id), ['handout']);
		assert.deepEqual((await seen(imp, t, 'ana', 2, generation)).items, [], 'a later incarnation of ana is not in the audience');
		await imp.other.close();
		await t.close();
	});

	test('an import that names a seat the table never had, or one a new holder would be let into, is refused', async () => {
		const t = await world();
		assert.equal((await t.table.send('PUT', '/items/handout', { type: 'handout', audience: ['ana', 'bo'], data: {} })).status, 200);
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		assert.equal((await t.pause()).status, 200);
		const doc = JSON.parse((await t.exported()).text);
		const refused = async (change) => {
			const copy = structuredClone(doc);
			change(copy);
			const imp = await importOn({ bytes: Buffer.from(JSON.stringify(copy)) });
			await imp.other.close();
			return imp.status;
		};
		assert.equal(await refused((d) => (d.items[0].audience = ['ana', 'zed'])), 400, 'a seat the table never had');
		assert.equal(await refused((d) => delete d.items[0].inc.ana), 400, 'no incarnation for the seat that is gone');
		assert.equal(await refused((d) => (d.items[0].inc.ana = 2)), 400, 'an incarnation the seat id has not had');
		assert.equal(await refused((d) => (d.epochs = d.epochs.filter(([id]) => id !== 'ana'))), 400, 'a seat id with no history');
		assert.equal(await refused(() => {}), 200, 'the export as it is');
		await t.close();
	});
});

describe('a seat is checked again in its turn', () => {
	test('a player’s writes that waited behind the removal of their seat are refused, and none is applied', async () => {
		const real = createFileStorage(await tmpDir());
		/** @type {Promise<void>|null} */
		let held = null;
		let release = () => {};
		let entered = false;
		const storage = { ...real, saveMeta: async (...a) => { if (held) { entered = true; await held; } return real.saveMeta(...a); } };
		const t = await world({ storage, limits: false });
		const asAna = t.asAna();
		held = new Promise((r) => (release = () => ((held = null), r())));
		const removed = t.table.send('DELETE', '/seats/ana');
		await until(() => entered, 'the removal to be storing');
		// Ana's picture puts are queued behind it: one more than MAX_WAITING_PER_SEAT, so the last is refused as the queue full,
		// which says the others are all waiting.
		const statuses = [];
		const puts = Array.from({ length: MAX_WAITING_PER_SEAT + 1 }, (_, i) => putFile(t.api, t.table, `ana-${i}`, png(100 + i), asAna).then((a) => (statuses.push(a.status), a)));
		await until(() => statuses.includes(429), 'one put to be refused as the queue full');
		release();
		assert.equal((await removed).status, 200);
		await Promise.all(puts);
		assert.deepEqual(statuses.sort(), [...Array(MAX_WAITING_PER_SEAT).fill(401), 429]);
		for (let i = 0; i < MAX_WAITING_PER_SEAT; i++) assert.equal((await getRaw(t.api, t.site.key, `/rooms/c12/files/ana-${i}`)).status, 404, 'no file of hers was kept');
		await t.close();
	});
});
