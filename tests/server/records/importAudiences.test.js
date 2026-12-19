// An import takes the audiences and participations the hub writes, and nothing that would let a later holder of a seat id in:
// every seat a list audience names comes with the incarnation it had (`inc`), at most the one the id holds now (a seat at the
// table) or the last it held (a seat taken away, `epochs`), and a participation is bound to an incarnation its seat id has had.
// The hub reads a list member with no `inc` as any incarnation, so an import that let one through, or an incarnation the id
// has not reached yet, would hand the participation or the item to whoever is seated under that id later.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { world, opId, ticketFor, importOn } from './recordFixtures.js';
import { removeTmpDirs } from '../storeFixtures.js';

after(removeTmpDirs);

/** A paused export of c12 with hero (ana's, audience ana and bo) and an item shown to ana and bo; ana is still seated. */
async function exportedDoc() {
	const t = await world();
	assert.equal((await t.register('hero', { audience: ['ana', 'bo'] })).status, 200);
	assert.equal((await t.table.send('PUT', '/items/handout', { type: 'handout', audience: ['ana', 'bo'], data: { n: 1 } })).status, 200);
	assert.equal((await t.pause()).status, 200);
	const doc = JSON.parse((await t.exported()).text);
	return { t, doc };
}

/** Import a changed copy; when it is taken, resume it, take ana away and seat the id again `times` times, and say what the last ana reads. */
async function importAndReseat(t, doc, change, times = 1) {
	const copy = structuredClone(doc);
	change(copy);
	const imp = await importOn({ bytes: Buffer.from(JSON.stringify(copy)) });
	if (imp.status !== 200) {
		await imp.other.close();
		return { status: imp.status };
	}
	const resumed = await imp.other.call(imp.site.key, 'PATCH', `/rooms/c12/sittings/${t.table.sitting}`, { op: opId(), generation: t.table.generation, state: 'active' });
	assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
	const generation = resumed.body.generation;
	const send = (method, path, body = {}) => imp.other.call(imp.site.key, method, `/rooms/c12${path}`, { op: opId(), sitting: t.table.sitting, generation, ...body });
	let incarnation = 1;
	for (let i = 0; i < times; i++) {
		assert.equal((await send('DELETE', '/seats/ana')).status, 200);
		incarnation = (await send('PUT', '/seats/ana', { name: 'Ana again' })).body.incarnation;
	}
	const table = { site: imp.site, room: 'c12', sitting: t.table.sitting, generation };
	const view = (await imp.other.call(`Bearer ${ticketFor(table, 'ana', incarnation, 'p-ana')}`, 'GET', '/rooms/c12')).body;
	await imp.other.close();
	const hero = view.targets.find((x) => x.id === 'hero');
	return { status: 200, incarnation, items: view.items.map((i) => i.id), values: hero?.values, mine: hero?.mine };
}

describe('an import holds every audience and participation to the incarnations the hub could have written', () => {
	test('the export as it is imports, and a later ana reads neither the item nor the participation', async () => {
		const { t, doc } = await exportedDoc();
		const as = await importAndReseat(t, doc, () => {});
		assert.deepEqual(as, { status: 200, incarnation: 2, items: [], values: undefined, mine: undefined });
		await t.close();
	});

	test('a seated member named with no incarnation is refused (the hub reads it as any incarnation)', async () => {
		const { t, doc } = await exportedDoc();
		assert.equal((await importAndReseat(t, doc, (d) => delete d.items[0].inc.ana)).status, 400, 'an item');
		assert.equal((await importAndReseat(t, doc, (d) => delete d.targets[0].inc.ana)).status, 400, 'a participation');
		assert.equal((await importAndReseat(t, doc, (d) => delete d.targets[0].inc)).status, 400, 'a participation with no inc at all');
		await t.close();
	});

	test('a seated member named at an incarnation its id has not reached is refused', async () => {
		const { t, doc } = await exportedDoc();
		assert.equal((await importAndReseat(t, doc, (d) => (d.items[0].inc.ana = 3), 2)).status, 400, 'an item');
		assert.equal((await importAndReseat(t, doc, (d) => (d.targets[0].inc.ana = 3), 2)).status, 400, 'a participation');
		await t.close();
	});

	test('a participation bound to an incarnation its seated id has not reached is refused', async () => {
		const { t, doc } = await exportedDoc();
		const change = (/** @type {any} */ d) => {
			d.targets[0].incarnation = 3;
			d.targets[0].inc.ana = 3;
		};
		assert.equal((await importAndReseat(t, doc, change, 2)).status, 400);
		await t.close();
	});

	test('a participation played from the host seat is refused', async () => {
		const { t, doc } = await exportedDoc();
		assert.equal((await importAndReseat(t, doc, (d) => (d.targets[0].seat = 'host'))).status, 400);
		await t.close();
	});
});
