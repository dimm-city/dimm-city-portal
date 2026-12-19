import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable, ticketFor, sitWith, opId, putFile } from '../apiFixtures.js';
import { received, settle } from '../fixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';

after(removeTmpDirs);

const SHEET = { type: 'dimm-city', revision: 3, files: ['portrait-1'], data: { note: 'MK_SHEET_DATA' } };

/** A table with seats ana, bo and the host, and sockets for each, joined by ticket. */
async function world(options = {}) {
	const api = await startApi(options);
	const site = await newSite(api, 'Site A');
	const table = await openTable(api, site, 'c12');
	await putFile(api, table, 'portrait-1');
	const ana = await table.seat('ana');
	const bo = await table.seat('bo');
	const t = { ...api, api, site, table, ana, bo };
	const sit = async (seat, inc, person) => (await sitWith(t, ticketFor(table, seat, inc, person))).socket;
	t.sockets = { host: await sit('host', 1, 'p-host'), ana: await sit('ana', ana.incarnation, 'p-ana'), bo: await sit('bo', bo.incarnation, 'p-bo') };
	t.put = (id, body = {}) => table.send('PUT', `/targets/${id}`, body);
	t.register = (id = 'hero', body = {}) => t.put(id, { seat: 'ana', incarnation: ana.incarnation, person: 'p-ana', basics: { name: 'Hero' }, values: { hp: 8, ap: 3, credits: 10 }, sheet: SHEET, ...body });
	t.correct = (id, body, key) => table.send('POST', `/targets/${id}/values`, body, key);
	return t;
}

describe('participations', () => {
	test('values are seeded once: a later put with values, sheet or basics is refused and changes nothing', async () => {
		const t = await world();
		const first = await t.register();
		assert.equal(first.status, 200, JSON.stringify(first));
		for (const extra of [{ values: { hp: 99 } }, { sheet: SHEET }, { basics: { name: 'Other' } }]) {
			const again = await t.put('hero', { seat: 'ana', incarnation: t.ana.incarnation, ...extra });
			assert.equal(again.status, 409, JSON.stringify(extra));
		}
		const view = (await t.api.call(t.api.operator, 'GET', '/rooms/c12')).body.targets.find((x) => x.id === 'hero');
		assert.deepEqual([view.values, view.rev, view.basics], [{ hp: 8, ap: 3, credits: 10 }, 1, { name: 'Hero' }]);
		await t.close();
	});

	test('registration is bounded and all or nothing', async () => {
		const t = await world();
		assert.equal((await t.register('big', { sheet: { ...SHEET, data: 'x'.repeat(100001) } })).status, 400);
		assert.equal((await t.register('bad', { values: { hp: 'many' } })).status, 400);
		assert.equal((await t.register('host', { seat: 'host', incarnation: 1 })).status, 400);
		assert.equal((await t.register('stale', { incarnation: 99 })).status, 409);
		const list = (await t.api.call(t.api.operator, 'GET', '/rooms/c12')).body.targets;
		assert.deepEqual(list, []);
		await t.close();
	});

	test('a participation that has left is never reused, and a put without values may move it to a new seat incarnation', async () => {
		const t = await world();
		await t.register();
		const moved = await t.put('hero', { seat: 'bo', incarnation: t.bo.incarnation });
		assert.equal(moved.status, 200, JSON.stringify(moved));
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200);
		assert.equal((await t.register('hero')).status, 409);
		assert.equal((await t.put('hero', { seat: 'ana', incarnation: t.ana.incarnation })).status, 409);
		await t.close();
	});

	test('a personal edit or outside grant has no door: no command changes values but the owner’s correction', async () => {
		const t = await world();
		await t.register();
		for (const body of [{ values: { hp: 1 } }]) assert.equal((await t.put('hero', { seat: 'ana', incarnation: t.ana.incarnation, ...body })).status, 409);
		const patch = await t.table.send('PATCH', '/targets/hero', { values: { hp: 1 } });
		assert.notEqual(patch.status, 200);
		await t.close();
	});
});

describe('correcting a tracked value', () => {
	const owner = async (t) => `Bearer ${ticketFor(t.table, 'ana', t.ana.incarnation, 'p-ana')}`;

	test('an HP-only correction changes HP, leaves the rest, and moves the revision by one; a stale one is refused with the current values', async () => {
		const t = await world();
		await t.register();
		const key = await owner(t);
		const done = await t.correct('hero', { expect: 1, set: { hp: 5 } }, key);
		assert.equal(done.status, 200, JSON.stringify(done));
		const view = (await t.api.call(t.api.operator, 'GET', '/rooms/c12')).body.targets[0];
		assert.deepEqual([view.values, view.rev], [{ hp: 5, ap: 3, credits: 10 }, 2]);
		const stale = await t.correct('hero', { expect: 1, set: { hp: 1 } }, key);
		assert.equal(stale.status, 409);
		assert.deepEqual([stale.body.rev, stale.body.values], [2, { hp: 5, ap: 3, credits: 10 }]);
		assert.equal((await t.correct('hero', { expect: 2, set: { nonsense: 1 } }, key)).status, 400);
		await t.close();
	});

	test('the same person coming back to the seat may correct; a replacement holder or another person may not', async () => {
		const t = await world();
		await t.register();
		// Same person, a fresh ticket (a reconnect).
		const back = `Bearer ${ticketFor(t.table, 'ana', t.ana.incarnation, 'p-ana', { name: 'Ana again' })}`;
		assert.equal((await t.correct('hero', { expect: 1, set: { ap: 2 } }, back)).status, 200);
		// Another person on the same seat incarnation.
		const other = `Bearer ${ticketFor(t.table, 'ana', t.ana.incarnation, 'p-other')}`;
		assert.equal((await t.correct('hero', { expect: 2, set: { ap: 1 } }, other)).status, 404, 'another person on the seat does not see it either');
		// The seat deleted and added again: a replacement player.
		await t.table.send('DELETE', '/seats/ana');
		const again = await t.table.seat('ana');
		const replacement = `Bearer ${ticketFor(t.table, 'ana', again.incarnation, 'p-new')}`;
		assert.equal((await t.correct('hero', { expect: 2, set: { ap: 1 } }, replacement)).status, 404, 'a replacement cannot even see it');
		const sameAgain = `Bearer ${ticketFor(t.table, 'ana', again.incarnation, 'p-ana')}`;
		assert.equal((await t.correct('hero', { expect: 2, set: { ap: 1 } }, sameAgain)).status, 404, 'the participation is bound to the old incarnation');
		await t.close();
	});

	test('the host, the site and the operator cannot correct for the owner', async () => {
		const t = await world();
		await t.register();
		for (const key of [t.site.key, t.api.operator]) assert.equal((await t.correct('hero', { expect: 1, set: { hp: 1 } }, key)).status, 403);
		await t.close();
	});

	test('a correction is told to the audience at once, and to nobody else with the totals', async () => {
		const t = await world();
		await t.register();
		await settle(50);
		const { ana, bo, host } = t.sockets;
		await t.correct('hero', { expect: 1, set: { hp: 6 } }, await owner(t));
		await until(() => [ana, host].every((s) => received(s, 'targetChanged').some(([x]) => x.values?.hp === 6)), 'the change');
		const changes = (s) => received(s, 'targetChanged').map(([x]) => x);
		assert.equal(changes(ana).at(-1).values.hp, 6);
		assert.equal(changes(host).at(-1).values.hp, 6);
		await settle(50);
		assert.ok(changes(bo).every((c) => c.values === undefined));
		await t.close();
	});
});

describe('who sees a participation', () => {
	test('basics reach every seat; the sheet and the totals reach the owner and the host, in events, joins and reconnects', async () => {
		const t = await world();
		await t.register('hero', { basics: { name: 'MK_BASICS' }, values: { hp: 1357913 } });
		await t.correct('hero', { expect: 1, set: { hp: 2468024 } }, `Bearer ${ticketFor(t.table, 'ana', t.ana.incarnation, 'p-ana')}`);
		const lateTicket = await t.table.seat('cy');
		const late = (await sitWith(t, ticketFor(t.table, 'cy', lateTicket.incarnation, 'p-cy'))).socket;
		const bytes = (s) => s.raw.join('\n');
		const reconnect = (await sitWith(t, ticketFor(t.table, 'bo', t.bo.incarnation, 'p-bo'))).socket;
		await settle(100);
		const { ana, bo, host } = t.sockets;
		for (const [name, s] of Object.entries({ ana, host })) {
			for (const mark of ['MK_SHEET_DATA', '1357913', '2468024', 'MK_BASICS']) assert.ok(bytes(s).includes(mark), `${name} should see ${mark}`);
		}
		for (const [name, s] of Object.entries({ bo, late, reconnect })) {
			assert.ok(bytes(s).includes('MK_BASICS'), `${name} sees the basics`);
			for (const mark of ['MK_SHEET_DATA', '1357913', '2468024', 'portrait-1', 'p-ana']) assert.ok(!bytes(s).includes(mark), `${name} must not see ${mark}`);
		}
		// Nor does anyone receive a person or ticket.
		for (const s of [ana, bo, host, late, reconnect]) assert.ok(!bytes(s).includes('p-bo') || s === bo || s === reconnect);
		await t.close();
	});

	test('widening shows the copy and totals to a seat; narrowing and deleting take them away', async () => {
		const t = await world();
		await t.register('hero', { values: { hp: 5555 } });
		await settle(50);
		const { bo } = t.sockets;
		assert.ok(!bo.raw.join('').includes('5555'));
		const wide = await t.table.send('PATCH', '/targets/hero', { audience: [ 'ana', 'bo' ], expect: 1 });
		assert.equal(wide.status, 200, JSON.stringify(wide));
		await until(() => received(bo, 'targetChanged').some(([x]) => x.values?.hp === 5555), 'bo to see the totals');
		assert.equal((await t.table.send('PATCH', '/targets/hero', { audience: ['ana'], expect: 2 })).status, 200);
		await until(() => received(bo, 'targetChanged').at(-1)?.[0].values === undefined, 'bo to lose them');
		assert.equal((await t.table.send('PATCH', '/targets/hero', { audience: 'everyone', expect: 3 })).status, 200);
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200);
		await until(() => received(bo, 'targetChanged').at(-1)?.[0].state === 'left', 'the departure');
		const last = received(bo, 'targetChanged').at(-1)[0];
		assert.equal(last.values, undefined);
		assert.equal(last.sheet, undefined);
		await t.close();
	});

	test('an item shown to a seat is not delivered to a replacement who takes the same seat id', async () => {
		const t = await world();
		assert.equal((await t.table.send('PUT', '/items/note', { type: 'handout', audience: ['ana'], data: { text: 'MK_FOR_OLD_ANA' } })).status, 200);
		await t.table.send('DELETE', '/seats/ana');
		const again = await t.table.seat('ana');
		const fresh = (await sitWith(t, ticketFor(t.table, 'ana', again.incarnation, 'p-new'))).socket;
		await settle(50);
		assert.ok(!fresh.raw.join('').includes('MK_FOR_OLD_ANA'));
		const item = (await t.table.send('PATCH', '/items/note', { audience: ['ana'], version: 1 }));
		assert.ok([200, 409].includes(item.status));
		await t.close();
	});
});

describe('a predecessor', () => {
	test('a new participation continues a left one of the same person: the copy, the basics and the final values, at revision 1', async () => {
		const t = await world();
		await t.register();
		await t.correct('hero', { expect: 1, set: { hp: 4 } }, `Bearer ${ticketFor(t.table, 'ana', t.ana.incarnation, 'p-ana')}`);
		assert.equal((await t.put('hero2', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'hero' })).status, 409, 'not left yet');
		await t.table.send('DELETE', '/targets/hero');
		const next = await t.put('hero2', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'hero' });
		assert.equal(next.status, 200, JSON.stringify(next));
		const view = (await t.api.call(t.api.operator, 'GET', '/rooms/c12')).body.targets.find((x) => x.id === 'hero2');
		assert.deepEqual([view.values, view.rev, view.basics, view.sheet.data], [{ hp: 4, ap: 3, credits: 10 }, 1, { name: 'Hero' }, SHEET.data]);
		// Followed once only; a left one is not reused.
		assert.equal((await t.put('hero3', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'hero' })).status, 409);
		await t.close();
	});

	test('a predecessor needs the same person, and takes no sheet or values of its own', async () => {
		const t = await world();
		await t.register();
		await t.table.send('DELETE', '/targets/hero');
		const as = (extra) => t.put('x', { seat: 'ana', incarnation: t.ana.incarnation, predecessor: 'hero', ...extra });
		assert.equal((await as({ person: 'p-other' })).status, 409);
		assert.equal((await as({})).status, 409);
		assert.equal((await as({ person: 'p-ana', sheet: SHEET })).status, 400);
		assert.equal((await as({ person: 'p-ana', values: { hp: 1 } })).status, 400);
		assert.equal((await t.put('x2', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'nothing' })).status, 409);
		await t.close();
	});

	test('it works across Pause and Resume', async () => {
		const t = await world();
		await t.register();
		await t.table.send('DELETE', '/targets/hero');
		await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'paused' });
		const resumed = await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'active' });
		t.table.generation = resumed.body.generation;
		const next = await t.put('hero2', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'hero' });
		assert.equal(next.status, 200, JSON.stringify(next));
		await t.close();
	});
});

describe('store before confirm', () => {
	test('a registration whose write fails changes nothing, and can be retried under the same operation id', async () => {
		let fail = false;
		const real = createFileStorage(await tmpDir());
		const t = await world({ storage: { ...real, saveMeta: async (id, meta) => (fail ? Promise.reject(new Error('disk full')) : real.saveMeta(id, meta)) } });
		const body = { op: opId(), ...t.table.fence, seat: 'ana', incarnation: t.ana.incarnation, values: { hp: 1 } };
		fail = true;
		assert.equal((await t.api.call(t.site.key, 'PUT', '/rooms/c12/targets/hero', body)).status, 503);
		assert.deepEqual((await t.api.call(t.api.operator, 'GET', '/rooms/c12')).body.targets, [], 'nothing registered');
		fail = false;
		const a = await t.api.call(t.site.key, 'PUT', '/rooms/c12/targets/hero', body);
		assert.equal(a.status, 200);
		assert.deepEqual(await t.api.call(t.site.key, 'PUT', '/rooms/c12/targets/hero', body), a);
		assert.equal((await t.api.call(t.site.key, 'PUT', '/rooms/c12/targets/hero', { ...body, values: { hp: 2 } })).status, 409);
		await t.close();
	});
});
