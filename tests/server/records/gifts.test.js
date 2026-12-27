// The managed sitting contract's fixtures (PR 33, "Portal side · reply to the managed sitting contract", point 5): one sheet that
// play changes, the sitting's prepared gifts and Give, and a player's one-time Show.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world, importOn, opId, SHEET } from './recordFixtures.js';
import { emitAck, received, caughtUp } from '../fixtures.js';
import { tmpDir, until } from '../storeFixtures.js';
import { MAX_ITEM_OPS } from '../../../src/lib/server/items.js';

const lantern = (i) => ({ id: `lantern-${i}`, name: `Lantern ${i}`, data: { name: 'Lantern', codex: 'item/lantern', note: 'MK_GIFT' } });
const LIST = [lantern(1)];
const prepare = (t, gifts = LIST, key) => t.table.send('PUT', `/sittings/${t.table.sitting}/gifts`, { gifts }, key);
const give = (t, gift = 'lantern-1', body = {}, key = t.site.key) => t.table.send('POST', `/sittings/${t.table.sitting}/gifts/${gift}/give`, { target: 'hero', ...body }, key);
/** The participation as the site reads it. */
const sheetOf = async (t, id = 'hero') => (await t.view()).targets.find((x) => x.id === id)?.sheet;
/** The participations of an ended or paused sitting's export, by id. */
const exported = async (t) => new Map(JSON.parse((await t.exported()).text).targets.map((x) => [x.id, x]));

describe('the gift list', () => {
	test('101 prepared gifts on an empty board: taken once, no item or board slot, the host’s alone', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		const list = Array.from({ length: 101 }, (_, i) => lantern(i));
		const first = await prepare(t, list);
		assert.deepEqual(first.body, { ok: true, sitting: t.table.sitting, count: 101 });
		const view = await t.view();
		assert.deepEqual([view.items.length, view.gifts.length], [0, 101], 'no item for a gift');
		assert.equal((await prepare(t, list)).status, 409, 'a sitting takes one list');
		const host = await t.sit('host', 1, 'p-host');
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		assert.equal(received(host, 'sessionJoined')[0][0].gifts.length, 101);
		assert.equal(received(ana, 'sessionJoined')[0][0].gifts, undefined, 'a player is sent no gift list');
		const asAna = (await t.api.call(t.asAna(), 'GET', `/rooms/${t.room}`)).body;
		assert.equal(asAna.gifts, undefined);
		assert.equal((await t.api.call(t.site.key, 'GET', `/rooms/${t.room}?view=access`)).body.gifts, undefined);
		await t.pause();
		assert.ok(!(await t.read()).text.includes('MK_GIFT'), 'the list is in no record line');
	});

	test('only the site and the operator put it, in an active sitting; a list that is not one is refused', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		assert.equal((await prepare(t, LIST, t.asHost())).status, 403);
		assert.equal((await prepare(t, LIST, t.asAna())).status, 403);
		for (const bad of [[{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }], [{ id: 'a b', name: 'A' }], [{ id: 'a', name: '' }], [{ id: 'a', name: 'A', data: { x: 'y'.repeat(10001) } }], 'x']) {
			assert.equal((await prepare(t, bad)).status, 400, JSON.stringify(bad).slice(0, 60));
		}
		await t.pause();
		assert.equal((await prepare(t)).status, 409, 'paused');
		await t.resume();
		assert.equal((await prepare(t)).status, 200);
	});
});

describe('Give', () => {
	test('who a gift was given to is the hub’s: sent to the host’s seats at once, in the join, and after a restart', async (ctx) => {
		const t = await world({ dir: await tmpDir() });
		ctx.after(() => t.close());
		await t.register('hero');
		assert.equal((await prepare(t, [lantern(1), lantern(2)])).status, 200);
		const host = await t.sit('host', 1, 'p-host');
		assert.deepEqual(received(host, 'sessionJoined')[0][0].gifts.map((g) => g.givenTo), [[], []]);
		assert.equal((await give(t)).status, 200);
		await until(() => received(host, 'giftsChanged').some(([d]) => d.gifts[0].givenTo.length), 'the host told');
		assert.deepEqual(received(host, 'giftsChanged').at(-1)[0].gifts.map((g) => [g.id, g.givenTo]), [['lantern-1', ['hero']], ['lantern-2', []]]);
		const again = await t.sit('host', 1, 'p-host');
		assert.deepEqual(received(again, 'sessionJoined')[0][0].gifts.map((g) => g.givenTo), [['hero'], []], 'a page loaded again');
		await t.restart();
		const after = await t.sit('host', 1, 'p-host');
		assert.deepEqual(received(after, 'sessionJoined')[0][0].gifts.map((g) => g.givenTo), [['hero'], []], 'after a restart');
	});

	test('with a full board: the gift goes on the sheet, under its operation id; values and revision stay', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		await prepare(t);
		for (let i = 0; i < 100; i++) assert.equal((await t.table.send('PUT', `/items/i${i}`, { type: 'handout', audience: 'host', data: {} })).status, 200);
		assert.equal((await t.table.send('PUT', '/items/one-more', { type: 'handout', audience: 'host', data: {} })).status, 409, 'the board is full');
		const op = opId();
		assert.equal((await give(t, 'lantern-1', { op }, t.asHost())).status, 200);
		const hero = (await t.view()).targets.find((x) => x.id === 'hero');
		assert.deepEqual(hero.sheet.data.gear, [{ name: 'Lantern', codex: 'item/lantern', note: 'MK_GIFT', entryId: op, gift: 'lantern-1' }]);
		assert.deepEqual(hero.sheet.data.cards, SHEET.data.cards, 'nothing else of the sheet changes');
		assert.deepEqual([hero.rev, hero.values], [1, { hp: 9, ap: 4, credits: 1 }]);
	});

	test('the same operation twice gives once; two operations give two', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		await prepare(t);
		const op = opId();
		const first = await give(t, 'lantern-1', { op });
		assert.deepEqual(await give(t, 'lantern-1', { op }), first);
		assert.equal((await give(t, 'lantern-1', { op, target: 'other' })).status, 409, 'its id is for its content');
		assert.equal((await give(t, 'lantern-1')).status, 200);
		const gear = (await sheetOf(t)).data.gear;
		assert.equal(gear.length, 2, 'two lanterns');
		assert.notEqual(gear[0].entryId, gear[1].entryId);
		await t.pause();
		assert.equal((await t.read()).ops.filter((o) => o.type === 'gift.give').length, 2);
	});

	test('an absent, departed, unknown or sheetless recipient, an unknown gift and a rule set with no give are refused, and nothing changes', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		await t.register('gone', { person: undefined });
		await t.register('bare', { sheet: undefined, person: undefined });
		await t.table.send('DELETE', '/targets/gone');
		assert.equal((await give(t)).status, 404, 'no list yet');
		await prepare(t);
		assert.equal((await give(t, 'nope')).status, 404);
		assert.equal((await give(t, 'lantern-1', { target: 'nobody' })).status, 404);
		assert.equal((await give(t, 'lantern-1', { target: 'gone' })).status, 409);
		assert.equal((await give(t, 'lantern-1', { target: 'bare' })).status, 409);
		assert.equal((await give(t, 'lantern-1', {}, t.asAna())).status, 403);
		assert.equal((await sheetOf(t)).data.gear, undefined);
		await t.pause();
		assert.equal((await t.read()).ops.filter((o) => o.type === 'gift.give').length, 0);

		const plain = await world({}, 'c13', [{ name: 'test', version: '1.0.0', actions: {} }]);
		ctx.after(() => plain.close());
		await plain.register('hero');
		await prepare(plain);
		assert.equal((await give(plain)).status, 409, 'a rule set with no give');
	});

	test('Give, Pause, a lost reply retried, a same-sitting return and End: the returned sheet is whole, the gift once', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		await prepare(t);
		const sent = { op: opId(), ...t.table.fence };
		const first = await give(t, 'lantern-1', sent, t.asHost());
		const { op } = sent;
		await t.pause();
		const paused = await exported(t);
		assert.equal(paused.get('hero').sheet.data.gear.length, 1, 'the Pause export carries the sheet as play left it');
		await t.resume();
		assert.deepEqual(await give(t, 'lantern-1', sent, t.asHost()), first, 'the reply that was lost, sent again as it was, after Resume');
		await t.table.send('DELETE', '/targets/hero');
		assert.equal((await t.put('back', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'hero' })).status, 200);
		assert.equal((await give(t, 'lantern-1', { target: 'back' })).status, 200);
		await t.end();
		const { ops, header } = await t.read();
		assert.equal(ops.filter((o) => o.type === 'gift.give').length, 2);
		assert.ok(!JSON.stringify(header).includes('gear'), 'the header carries no sheet');
		const ended = await exported(t);
		assert.deepEqual(ended.get('hero').sheet.data.gear.map((g) => g.entryId), [op]);
		assert.equal(ended.get('hero').state, 'left');
		assert.deepEqual(ended.get('back').sheet.data.gear.map((g) => g.gift), ['lantern-1', 'lantern-1'], 'the return took the given gear');
		assert.deepEqual(ended.get('back').sheet.data.cards, SHEET.data.cards);
	});

	test('the list and the given gear travel in a paused export, and the host gives on the Portal that imports it', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		await prepare(t);
		await give(t);
		await t.pause();
		const { other, site, status, body } = await importOn(await t.exported());
		ctx.after(() => other.close());
		assert.equal(status, 200, JSON.stringify(body));
		const view = (await other.call(site.key, 'GET', `/rooms/${t.room}`)).body;
		assert.deepEqual(view.gifts.map((g) => g.id), ['lantern-1']);
		const resumed = await other.call(site.key, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: view.generation, state: 'active' });
		const again = await other.call(site.key, 'POST', `/rooms/${t.room}/sittings/${t.table.sitting}/gifts/lantern-1/give`, { op: opId(), generation: resumed.body.generation, target: 'hero' });
		assert.equal(again.status, 200, JSON.stringify([resumed.body, again.body]));
		const hero = (await other.call(site.key, 'GET', `/rooms/${t.room}`)).body.targets.find((x) => x.id === 'hero');
		assert.equal(hero.sheet.data.gear.length, 2);
	});

	test('the host gives over the socket; a player cannot', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		await prepare(t);
		const host = await t.sit('host', 1, 'p-host');
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const gift = { ...t.table.fence, op: opId(), gift: 'lantern-1', target: 'hero' };
		assert.equal((await emitAck(ana, 'giftGive', gift)).ok, false);
		assert.deepEqual(await emitAck(host, 'giftGive', gift), { ok: true, gift: 'lantern-1', target: 'hero' });
		await until(() => received(ana, 'targetChanged').some(([x]) => x.sheet?.data?.gear?.length === 1), 'the owner to see the gift');
	});
});

describe('Show', () => {
	test('the owner hides a sheet they showed: the other seats drop it at once, and the owner\u2019s page still says it after a reload (M23)', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const bo = await t.sit('bo', t.bo.incarnation, 'p-bo');
		const ownHero = (socket) => received(socket, 'sessionJoined')[0][0].targets.find((x) => x.id === 'hero');
		assert.equal(ownHero(ana).shownToTable, undefined);
		const { ok, at } = await emitAck(ana, 'targetShow', { target: 'hero' });
		assert.ok(ok && Math.abs(Date.now() - at) < 60_000, 'its player is told when');
		const again = await t.sit('ana', t.ana.incarnation, 'p-ana');
		assert.equal(ownHero(again).shownToTable, at, 'the owner\u2019s reloaded page is told since when it stands shown');
		assert.equal(ownHero(bo).shownToTable, undefined);
		assert.equal((await emitAck(bo, 'targetHide', { target: 'hero' })).ok, false, 'only its player hides it');
		assert.deepEqual(await emitAck(again, 'targetHide', { target: 'hero' }), { ok: true });
		await until(() => received(bo, 'targetHidden').length, 'bo told');
		assert.deepEqual(received(bo, 'targetHidden'), [[{ id: 'hero' }]]);
		assert.equal(received(ana, 'targetHidden').length, 0, 'not sent to its own seat');
		const after = await t.sit('ana', t.ana.incarnation, 'p-ana');
		assert.equal(ownHero(after).shownToTable, undefined, 'hidden stays hidden after a reload');
	});

	test('a player shows their own sheet once to the seats present; not to a later join or a reconnect, and nothing is recorded', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const bo = await t.sit('bo', t.bo.incarnation, 'p-bo');
		const joinedHero = received(bo, 'sessionJoined')[0][0].targets.find((x) => x.id === 'hero');
		assert.deepEqual(Object.keys(joinedHero), ['id', 'basics'], 'basics only by default');
		const stored = async () => (await t.api.call(t.api.operator, 'GET', `/rooms/${t.room}?view=access`)).body.targets.find((x) => x.id === 'hero');
		const { audience, audienceVersion } = await stored();
		assert.equal((await emitAck(bo, 'targetShow', { target: 'hero' })).ok, false, 'only its player shows it');
		const { at } = await emitAck(ana, 'targetShow', { target: 'hero' });
		const [shown] = await until(() => received(bo, 'targetShown')[0], 'bo to be shown the sheet');
		assert.deepEqual(shown, { id: 'hero', basics: { name: 'Rook', portrait: 'file:rook-small' }, values: { hp: 9, ap: 4, credits: 1 }, rev: 1, sheet: SHEET, by: 'Name ana', at }, 'with who showed it, and when');
		assert.equal(received(ana, 'targetShown').length, 0, 'not sent back to its own seat');
		assert.deepEqual(await stored().then((x) => [x.audience, x.audienceVersion]), [audience, audienceVersion], 'the stored audience and its version are unchanged');
		const file = await emitAck(bo, 'fileGet', { file: 'rook' });
		assert.equal(file.ok, false, 'no file is granted');

		bo.disconnect();
		const back = await t.sit('bo', t.bo.incarnation, 'p-bo');
		const later = await t.sit('host', 1, 'p-host');
		await until(() => received(back, 'sessionJoined').length && received(later, 'sessionJoined').length, 'both to join');
		await Promise.all([back, later].map(caughtUp));
		assert.deepEqual(Object.keys(received(back, 'sessionJoined')[0][0].targets.find((x) => x.id === 'hero')), ['id', 'basics'], 'a reconnect is sent basics');
		assert.equal(received(back, 'targetShown').length + received(later, 'targetShown').length, 0, 'nothing replayed');
		const view = (await t.api.call(t.asBo(), 'GET', `/rooms/${t.room}`)).body.targets.find((x) => x.id === 'hero');
		assert.deepEqual(Object.keys(view), ['id', 'basics']);
		await t.pause();
		const { ops } = await t.read();
		assert.deepEqual(ops.map((o) => o.type).filter((x) => x !== 'seat.put'), ['target.put'], 'Show is no operation');
	});

	test('a second Show inside the seat\u2019s command limit is refused with when to try again', async (ctx) => {
		const t = await world({ limits: { playerCommands: { burst: 1, perSecond: 0.000001 } } });
		ctx.after(() => t.close());
		await t.register('hero');
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		assert.equal((await emitAck(ana, 'targetShow', { target: 'hero' })).ok, true);
		const again = await emitAck(ana, 'targetShow', { target: 'hero' });
		assert.equal(again.ok, false);
		assert.ok(again.retryAfterMs > 0, JSON.stringify(again));
	});
});

describe('an answer is remembered for the whole sitting', () => {
	test('a gift list retried after more than 500 other operations of the sitting gets its first answer', { timeout: 120_000 }, async () => {
		const t = await world({ dir: await tmpDir() });
		const op = opId();
		const body = { op, gifts: [{ id: 'lamp', name: 'Lamp', data: {} }] };
		const first = await t.table.send('PUT', `/sittings/${t.table.sitting}/gifts`, body);
		assert.equal(first.status, 200);
		assert.equal((await t.table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: {} })).status, 200);
		let version = 1;
		for (let i = 0; i < MAX_ITEM_OPS + 1; i++) {
			const r = await t.table.send('PATCH', '/items/note', { version, data: { n: i } });
			assert.equal(r.status, 200);
			version = r.body.version;
		}
		await t.restart();
		const again = await t.table.send('PUT', `/sittings/${t.table.sitting}/gifts`, body);
		assert.deepEqual([again.status, again.body], [first.status, first.body]);
		await t.close();
	});
});
