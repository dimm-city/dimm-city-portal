import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world, SHEET, START, testRuleSet, opId, ticketFor } from './recordFixtures.js';
import { received, until } from '../fixtures.js';
import { startApi, newSite, openTable } from '../apiFixtures.js';

const REF = { abilityId: 'ab-207', revision: 3, actionId: 'act-1' };
const NO_COST = { abilityId: 'ab-207', revision: 3, actionId: 'act-2' };

/**
 * Check a record as the Console would. Each action explains itself: its `before`, `input` and `rolls` give its `result` under
 * the rule set, with the copy it was made against. And the chain holds: `before` is the last `result` of that participation,
 * its first being the values it was put with.
 */
function checkRecord(ops, sheets = { hero: SHEET }) {
	const last = new Map();
	for (const op of ops) {
		if (op.type === 'target.put') last.set(op.target, { rev: 1, result: op.data.result });
		if (!['action', 'values.correct'].includes(op.type)) continue;
		const mine = last.get(op.target);
		assert.deepEqual(op.data.before, mine.result, `n=${op.n}: before is the last result`);
		assert.equal(op.data.rev, mine.rev + 1, `n=${op.n}: the revision is one more`);
		if (op.type === 'action') {
			const replayed = testRuleSet.actions[op.data.action].act({ before: op.data.before, sheet: sheets[op.target], ref: op.data.ref, input: op.data.input, rolls: op.data.rolls });
			assert.deepEqual({ ...op.data.before, ...replayed.result }, op.data.result, `n=${op.n}: ${op.data.action} gives its result again`);
		}
		last.set(op.target, { rev: op.data.rev, result: op.data.result });
	}
}

describe('actions computed by the rule set', () => {
	test('an action naming an old revision is refused and recorded nowhere; a record is replayed under its frozen revision', async () => {
		const t = await world();
		await t.register('hero');
		const stale = await t.act('hero', 'test/use', { ref: { ...REF, revision: 2 } });
		assert.equal(stale.status, 409, JSON.stringify(stale));
		assert.deepEqual([(await t.view()).targets[0].rev, (await t.view()).targets[0].values], [1, START], 'nothing changed');
		const used = await t.act('hero', 'test/use', { ref: REF });
		assert.equal(used.status, 200, JSON.stringify(used));
		assert.deepEqual(used.body.values, { hp: 9, ap: 2, credits: 1 });
		await t.pause();
		const { ops } = await t.read();
		const op = ops.at(-1);
		assert.deepEqual(op.data, { action: 'test/use', ref: REF, input: {}, rolls: [], rev: 2, before: START, result: { hp: 9, ap: 2, credits: 1 } });
		assert.equal(ops.filter((o) => o.type === 'action').length, 1, 'the refused one is not in the record');
		checkRecord(ops);
		// Under the frozen revision the replay agrees; a copy at another revision does not explain it.
		const moved = { ...SHEET, data: { ...SHEET.data, cards: [{ ...SHEET.data.cards[0], revision: 4 }] } };
		assert.ok(testRuleSet.actions['test/use'].act({ before: op.data.before, sheet: moved, ref: op.data.ref, input: {}, rolls: [] }).error);
		await t.close();
	});

	test('an action with an unknown cost is used by hand: recorded, with no debit', async () => {
		const t = await world();
		await t.register('hero');
		const used = await t.act('hero', 'test/use', { ref: NO_COST });
		assert.equal(used.status, 200);
		assert.deepEqual([used.body.values, used.body.rev], [START, 2], 'nothing debited, one revision more');
		await t.pause();
		const op = (await t.read()).ops.at(-1);
		assert.deepEqual([op.data.ref, op.data.before, op.data.result, op.actor.seat], [NO_COST, START, START, 'ana']);
		await t.close();
	});

	test('an owner’s Adjust retried under the same operation id is debited once; one that would overdraw is refused', async () => {
		const t = await world();
		await t.register('hero');
		const op = opId();
		const body = { op, ref: NO_COST, input: { debit: { ap: 1 }, reason: 'carried Ben too' } };
		const first = await t.act('hero', 'test/adjust-spend', body);
		assert.equal(first.status, 200, JSON.stringify(first));
		const retry = await t.act('hero', 'test/adjust-spend', body);
		assert.deepEqual(retry, first, 'a retry answers the first result');
		assert.deepEqual([(await t.view()).targets[0].values.ap, (await t.view()).targets[0].rev], [3, 2], 'debited once');
		const overdraw = await t.act('hero', 'test/adjust-spend', { ref: NO_COST, input: { debit: { ap: 99 }, reason: 'too much' } });
		assert.equal(overdraw.status, 409);
		assert.deepEqual([(await t.view()).targets[0].values.ap, (await t.view()).targets[0].rev], [3, 2], 'nothing changed');
		assert.equal((await t.act('hero', 'test/adjust-spend', { op, ref: NO_COST, input: { debit: { ap: 2 }, reason: 'other' } })).status, 409, 'the id is for the first content');
		await t.pause();
		const { ops } = await t.read();
		const adjust = ops.filter((o) => o.type === 'action');
		assert.equal(adjust.length, 1, 'recorded once');
		assert.deepEqual([adjust[0].actor, adjust[0].data.input], [{ seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana' }, { debit: { ap: 1 }, reason: 'carried Ben too' }]);
		checkRecord(ops);
		await t.close();
	});

	test('the host’s adjustment is one operation with the real actor, the actual debit and a note: no approval step', async () => {
		const t = await world();
		await t.register('hero');
		const done = await t.act('hero', 'test/adjust-spend', { ref: NO_COST, input: { debit: { credits: 1 }, reason: 'house rule' } }, t.asHost());
		assert.equal(done.status, 200, JSON.stringify(done));
		await t.pause();
		const op = (await t.read()).ops.at(-1);
		assert.deepEqual([op.actor.seat, op.data.input.reason, op.data.result.credits], ['host', 'house rule', 0]);
		await t.close();
	});
});

describe('an award, a spend and rolls', () => {
	test('the owner is told in words what someone else changed: the rule set\u2019s words for an action, the Portal\u2019s for a gift; the one who did it is not', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero');
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const host = await t.sit('host', 1, 'p-host');
		const said = () => received(ana, 'targetNotice').map(([n]) => n);
		assert.equal((await t.act('hero', 'test/award', { input: { credits: 2 } }, t.asHost())).status, 200);
		await until(() => said().length === 1, 'the award told');
		assert.equal((await t.table.send('PUT', `/sittings/${t.table.sitting}/gifts`, { gifts: [{ id: 'lamp', name: 'Lamp', data: {} }] })).status, 200);
		assert.equal((await t.table.send('POST', `/sittings/${t.table.sitting}/gifts/lamp/give`, { target: 'hero' })).status, 200);
		await until(() => said().length === 2, 'the gift told');
		assert.deepEqual(said(), [{ target: 'hero', text: 'Awarded 2 credits.' }, { target: 'hero', text: 'Received Lamp.' }]);
		// The owner's own change tells nobody, and the host who acted is not told what they did.
		assert.equal((await t.act('hero', 'test/spend', { input: { credits: 1 } })).status, 200);
		assert.equal((await t.table.send('POST', '/targets/hero/values', { expect: 3, set: { ap: 1 } }, t.asAna())).status, 200);
		await t.pause();
		assert.equal(said().length, 2);
		assert.equal(received(host, 'targetNotice').length, 0);
		assert.ok(!(await t.read()).text.includes('Awarded'), 'the words are in no record line');
	});

	test('a notice goes only where the owner may read: none to a participation the site keeps to the host, none to another person on the seat', async (ctx) => {
		const t = await world();
		ctx.after(() => t.close());
		await t.register('hero', { audience: 'host' });
		await t.register('vow');
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const other = await t.sit('ana', t.ana.incarnation, 'p-other');
		const said = (s) => received(s, 'targetNotice').map(([n]) => n.target);
		assert.equal((await t.act('hero', 'test/award', { input: { credits: 2 } }, t.asHost())).status, 200);
		assert.equal((await t.act('vow', 'test/award', { input: { credits: 2 } }, t.asHost())).status, 200);
		await until(() => said(ana).includes('vow'), 'the readable award told');
		await t.pause();
		assert.deepEqual(said(ana), ['vow'], 'the host-only participation tells its seat nothing');
		assert.deepEqual(said(other), [], 'another person handed the seat is told nothing');
	});

	test('an award and a spend with no site call: the host awards, the owner spends, each computed on the Portal and recorded with its real actor', async () => {
		const t = await world();
		await t.register('hero');
		const award = await t.act('hero', 'test/award', { input: { credits: 2, note: 'a clever plan' } }, t.asHost());
		assert.deepEqual([award.status, award.body.values.credits], [200, 3]);
		const spend = await t.act('hero', 'test/spend', { input: { credits: 1 } });
		assert.deepEqual([spend.status, spend.body.values.credits, spend.body.rev], [200, 2, 3]);
		await t.pause();
		const { ops } = await t.read();
		const [a, s] = ops.filter((o) => o.type === 'action');
		assert.deepEqual([a.actor.seat, a.data.action, a.data.input, a.data.before.credits, a.data.result.credits], ['host', 'test/award', { credits: 2, note: 'a clever plan' }, 1, 3]);
		assert.deepEqual([s.actor.seat, s.data.before.credits, s.data.result.credits], ['ana', 3, 2]);
		checkRecord(ops);
		await t.close();
	});

	test('the rule set says who may act: a player cannot award, the host cannot spend for the owner, and an unknown action is refused', async () => {
		const t = await world();
		await t.register('hero', { audience: ['ana', 'bo'] });
		assert.equal((await t.act('hero', 'test/award', { input: { credits: 9 } }, t.asAna())).status, 403, 'the owner cannot award themself');
		assert.equal((await t.act('hero', 'test/award', { input: { credits: 9 } }, t.asBo())).status, 403);
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } }, t.asHost())).status, 403, 'the host does not spend for the owner');
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } }, t.asBo())).status, 403, 'another seat that sees it');
		assert.equal((await t.act('hero', 'test/nonsense', {})).status, 400);
		assert.equal((await t.act('hero', 'test/use', { ref: { abilityId: 'ab-207' } })).status, 409, 'a ref is the rule set’s to read: this one names no revision of the sheet’s');
		assert.equal((await t.act('nobody', 'test/spend', { input: { ap: 1 } })).status, 404);
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 99 } })).status, 409, 'overdrawn');
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: -1 } })).status, 400);
		assert.equal((await t.view()).targets[0].rev, 1);
		await t.close();
	});

	test('an action with rolls and an adjustment is replayed: the dice as they fell are in the record, and no client sends a result or a roll', async () => {
		const t = await world();
		await t.register('hero');
		const attack = await t.act('hero', 'test/attack', { input: { ap: 1, adjust: { credits: 1, note: 'house rule: high ground' } }, result: { hp: 999, ap: 999, credits: 999 }, rolls: [{ dice: '1d20', values: [20] }] });
		assert.equal(attack.status, 200, JSON.stringify(attack));
		assert.ok(attack.body.values.hp === 9 && attack.body.values.credits < 900, 'a result the client sent is ignored');
		await t.pause();
		const { ops } = await t.read();
		const op = ops.at(-1);
		assert.equal(op.data.rolls.length, 1);
		assert.deepEqual([op.data.rolls[0].dice, op.data.rolls[0].values.length], ['1d20', 1]);
		assert.ok(op.data.rolls[0].values[0] >= 1 && op.data.rolls[0].values[0] <= 20);
		assert.equal(op.data.input.adjust.note, 'house rule: high ground', 'a house rule is an explicit adjustment, not an inconsistency');
		assert.equal(op.data.result.credits, 1 + 1 + (op.data.rolls[0].values[0] >= 15 ? 1 : 0));
		checkRecord(ops);
		await t.close();
	});

	test('an action is refused when the table pinned no rule set, when the Portal has none to pin, and when the sitting is paused', async () => {
		const api = await startApi({ ruleSets: [testRuleSet] });
		const site = await newSite(api);
		const table = await openTable(api, site, 'plain');
		await table.seat('ana');
		await table.send('PUT', '/targets/hero', { seat: 'ana', incarnation: 1, person: 'p-ana', values: { hp: 1, ap: 1, credits: 1 } });
		const ticket = ticketFor(table, 'ana', 1, 'p-ana');
		assert.equal((await table.send('POST', '/targets/hero/actions', { action: 'test/spend', input: { ap: 1 } }, ticket)).status, 409, 'no rule set was pinned at Start');
		await api.close();
		const bare = await startApi();
		const bareSite = await newSite(bare);
		await bare.call(bareSite.key, 'PUT', '/rooms/c1', { name: 'x' });
		const start = await bare.call(bareSite.key, 'POST', '/rooms/c1/sittings', { op: opId(), ruleset: { name: 'test', version: '1.0.0' } });
		assert.equal(start.status, 409, 'a sitting cannot pin a rule set the Portal does not have');
		await bare.close();
		const t = await world();
		await t.register('hero');
		await t.pause();
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } })).status, 409);
		await t.close();
	});
});

describe('a ref is the rule set’s', () => {
	test('an action’s ref of another game’s shape reaches the rule set and is recorded as sent; one that is not a small object is refused', async () => {
		const t = await world();
		assert.equal((await t.register('hero')).status, 200);
		const ref = { spell: 'fireball', circle: 3 };
		assert.equal((await t.act('hero', 'test/award', { ref, input: { credits: 1 } }, t.asHost())).status, 200);
		await t.pause();
		const line = (await t.read()).ops.find((o) => o.type === 'action');
		assert.deepEqual(line.data.ref, ref);
		await t.resume();
		for (const bad of ['fireball', ['a'], { big: 'x'.repeat(5000) }]) assert.equal((await t.act('hero', 'test/award', { ref: bad, input: { credits: 1 } }, t.asHost())).status, 400, JSON.stringify(bad).slice(0, 40));
		await t.close();
	});
});
