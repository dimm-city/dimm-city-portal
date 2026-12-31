import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world, SHEET, START, opId, putFile, png, testRuleSet } from './recordFixtures.js';
import { received } from '../fixtures.js';
import { until } from '../storeFixtures.js';

describe('whose participation it is', () => {
	test('a participation is refused to a seat whose incarnation changed: a seat taken away and added again cannot act for the old one’s participations', async () => {
		const t = await world();
		await t.register('hero');
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } })).status, 200);
		await t.table.send('DELETE', '/seats/ana');
		const again = await t.table.seat('ana');
		assert.notEqual(again.incarnation, t.ana.incarnation);
		for (const person of ['p-ana', 'p-new']) {
			const refused = await t.act('hero', 'test/spend', { input: { ap: 1 } }, t.bearer('ana', again.incarnation, person));
			assert.equal(refused.status, 404, `${person} on the new incarnation`);
		}
		const view = (await t.view()).targets[0];
		assert.deepEqual([view.rev, view.values.ap], [2, 3], 'nothing moved by itself');
		// The site puts it again, naming the new incarnation, if the new player is to play that character.
		assert.equal((await t.put('hero', { seat: 'ana', incarnation: again.incarnation, person: 'p-ana' })).status, 200);
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } }, t.bearer('ana', again.incarnation, 'p-ana'))).status, 200);
		await t.close();
	});

	test('a person-bound participation is refused to a replacement holder and accepted for the same person reconnecting', async () => {
		const t = await world();
		await t.register('hero');
		const stranger = await t.act('hero', 'test/spend', { input: { ap: 1 } }, t.bearer('ana', t.ana.incarnation, 'p-someone-else'));
		assert.equal(stranger.status, 404, 'the seat handed to another person');
		const again = await t.act('hero', 'test/spend', { input: { ap: 1 } }, t.bearer('ana', t.ana.incarnation, 'p-ana'));
		assert.equal(again.status, 200, 'the same person with a fresh ticket');
		assert.equal(again.body.rev, 2);
		await t.close();
	});
});

describe('starting values', () => {
	test('a fresh Start takes the starting values it is given, and a second fresh Start takes different ones', async () => {
		const t = await world();
		await t.register('hero', { values: { hp: 7, ap: 2, credits: 0 } });
		await t.end();
		const first = await t.read();
		assert.deepEqual(first.ops.find((o) => o.type === 'target.put').data.result, { hp: 7, ap: 2, credits: 0 });
		const started = await t.api.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId(), ruleset: { name: 'test', version: '1.0.0' } });
		t.table.sitting = started.body.sitting;
		t.table.generation = started.body.generation;
		assert.deepEqual((await t.view()).targets, [], 'a sitting starts with no participations');
		await t.table.seat('cy').catch(() => {});
		// The ended sitting's sheet files left with it: the new sitting puts the pictures it names, and the refusal says which is missing.
		const missing = await t.register('hero', { values: { hp: 12, ap: 5, credits: 3 } });
		assert.equal(missing.status, 409);
		assert.match(missing.body.error, /"rook"/);
		for (const f of ['rook', 'rook-small']) assert.equal((await putFile(t.api, t.table, f)).status, 200, f);
		assert.equal((await t.register('hero', { values: { hp: 12, ap: 5, credits: 3 } })).status, 200, 'the same id, in a fresh sitting');
		const view = (await t.view()).targets[0];
		assert.deepEqual([view.values, view.rev], [{ hp: 12, ap: 5, credits: 3 }, 1]);
		await t.pause();
		assert.deepEqual((await t.read()).ops.find((o) => o.type === 'target.put').data.result, { hp: 12, ap: 5, credits: 3 });
		await t.close();
	});

	test('a participation admitted mid-sitting is seeded once: a put with values for an existing id is refused and changes nothing', async () => {
		const t = await world();
		await t.register('hero');
		await t.act('hero', 'test/spend', { input: { ap: 1 } });
		const late = await t.register('late', { seat: 'bo', incarnation: t.bo.incarnation, person: 'p-bo', values: { hp: 5, ap: 5, credits: 5 } });
		assert.equal(late.status, 200, 'admitted in the middle of the sitting');
		const count = async () => (await t.view()).targets.map((x) => [x.id, x.rev, x.values]);
		const before = await count();
		for (const extra of [{ values: { hp: 1 } }, { sheet: SHEET }, { basics: { name: 'Other' } }]) {
			assert.equal((await t.put('late', { seat: 'bo', incarnation: t.bo.incarnation, ...extra })).status, 409, JSON.stringify(Object.keys(extra)));
		}
		assert.deepEqual(await count(), before);
		await t.pause();
		const { ops } = await t.read();
		assert.equal(ops.filter((o) => o.type === 'target.put' && o.target === 'late').length, 1, 'seeded once, in the record');
		await t.close();
	});

	test('a departure and the same character admitted again under a new id: it has its own starting values, and the old id is not reused', async () => {
		const t = await world();
		await t.register('hero');
		await t.act('hero', 'test/spend', { input: { ap: 3 } });
		await t.table.send('DELETE', '/targets/hero');
		assert.equal((await t.register('hero')).status, 409, 'the id is gone for good');
		assert.equal((await t.register('hero-again', { values: { hp: 9, ap: 4, credits: 1 } })).status, 200);
		const again = (await t.view()).targets.find((x) => x.id === 'hero-again');
		assert.deepEqual([again.values, again.rev], [{ hp: 9, ap: 4, credits: 1 }, 1], 'fresh values, not the ones the old id ended with');
		await t.close();
	});

	test('a disconnect is not a departure: a reconnect finds the same values and revision', async () => {
		const t = await world();
		await t.register('hero');
		await t.act('hero', 'test/spend', { input: { ap: 2 } });
		const first = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(first, 'sessionJoined').length, 'a join');
		const seen = (s) => received(s, 'sessionJoined')[0][0].targets.find((x) => x.id === 'hero');
		const before = seen(first);
		first.disconnect();
		const second = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(second, 'sessionJoined').length, 'a rejoin');
		const after = seen(second);
		assert.deepEqual([after.values, after.rev, after.state], [before.values, before.rev, 'present']);
		assert.deepEqual([after.rev, after.values], [2, { hp: 9, ap: 2, credits: 1 }]);
		await t.close();
	});
});

describe('audience, kept apart from values', () => {
	test('with both players seated, a participation’s audience narrowed: later reads and the next export honour it, and every tracked value and revision is as it was', async () => {
		const t = await world();
		await t.register('hero', { audience: ['ana', 'bo'] });
		await t.act('hero', 'test/spend', { input: { ap: 1 } });
		const asBo = async () => (await t.api.call(t.asBo(), 'GET', '/rooms/c12')).body.targets.find((x) => x.id === 'hero');
		assert.deepEqual([(await asBo()).values, (await asBo()).rev], [{ hp: 9, ap: 3, credits: 1 }, 2], 'bo sees the totals while the audience has them');
		const narrowed = await t.table.send('PATCH', '/targets/hero', { audience: ['ana'], expect: 1 });
		assert.equal(narrowed.status, 200);
		const bo = await asBo();
		assert.deepEqual([bo.values, bo.rev, bo.sheet, bo.basics.name], [undefined, undefined, undefined, 'Rook'], 'bo has the basics and nothing else');
		const ana = (await t.api.call(t.asAna(), 'GET', '/rooms/c12')).body.targets[0];
		assert.deepEqual([ana.values, ana.rev], [{ hp: 9, ap: 3, credits: 1 }, 2], 'values and revision are as they were');
		await t.pause();
		const exported = JSON.parse((await t.exported()).text);
		assert.deepEqual(exported.targets[0].audience, ['ana']);
		assert.deepEqual([exported.targets[0].values, exported.targets[0].rev], [{ hp: 9, ap: 3, credits: 1 }, 2]);
		const { ops } = await t.read();
		const change = ops.at(-1);
		assert.deepEqual([change.type, change.data.audience, 'rev' in change.data], ['target.audience', ['ana'], false], 'an audience change is an operation with no rev');
		await t.close();
	});
});

describe('Correct table value', () => {
	test('an HP-only correction names the revision it is looking at and records the full before and result', async () => {
		const t = await world();
		await t.register('hero');
		const done = await t.table.send('POST', '/targets/hero/values', { expect: 1, set: { hp: 6 } }, t.asAna());
		assert.equal(done.status, 200, JSON.stringify(done));
		await t.pause();
		const op = (await t.read()).ops.at(-1);
		assert.deepEqual([op.type, op.actor.seat], ['values.correct', 'ana']);
		assert.deepEqual(op.data, { expect: 1, set: { hp: 6 }, rev: 2, before: START, result: { hp: 6, ap: 4, credits: 1 } });
		await t.close();
	});

	test('a correction between two actions changes only the table: the next action starts from it, and the chain holds', async () => {
		const t = await world();
		await t.register('hero');
		assert.equal((await t.act('hero', 'test/attack', { input: { ap: 1 } })).status, 200);
		const correct = await t.table.send('POST', '/targets/hero/values', { expect: 2, set: { hp: 6 } }, t.asAna());
		assert.equal(correct.status, 200);
		const next = await t.act('hero', 'test/spend', { input: { ap: 1 } });
		assert.deepEqual([next.body.rev, next.body.values.hp], [4, 6]);
		await t.pause();
		const { ops } = await t.read();
		const chain = ops.filter((o) => o.target === 'hero' && o.data.rev);
		assert.deepEqual(chain.map((o) => o.data.rev), [1, 2, 3, 4]);
		for (let i = 1; i < chain.length; i++) assert.deepEqual(chain[i].data.before, chain[i - 1].data.result, `before equals the last result at rev ${chain[i].data.rev}`);
		assert.equal('before' in chain[0].data, false, 'the put has a result and no before');
		await t.close();
	});

	test('a correction for a stale revision is refused with the current values, and one from someone who is not the owner is refused', async () => {
		const t = await world();
		await t.register('hero', { audience: ['ana', 'bo'] });
		await t.act('hero', 'test/spend', { input: { ap: 1 } });
		const stale = await t.table.send('POST', '/targets/hero/values', { expect: 1, set: { hp: 1 } }, t.asAna());
		assert.deepEqual([stale.status, stale.body.rev, stale.body.values], [409, 2, { hp: 9, ap: 3, credits: 1 }]);
		const notOwner = [
			[t.asHost(), 403],
			[t.asBo(), 403],
			[t.site.key, 403],
			[t.api.operator, 403]
		];
		for (const [key, status] of notOwner) assert.equal((await t.table.send('POST', '/targets/hero/values', { expect: 2, set: { hp: 1 } }, key)).status, status);
		assert.deepEqual([(await t.view()).targets[0].rev, (await t.view()).targets[0].values.hp], [2, 9]);
		await t.pause();
		assert.equal((await t.read()).ops.filter((o) => o.type === 'values.correct').length, 0, 'a refusal is not in the record');
		await t.close();
	});
});

describe('Correct table value: bounds a rule set states', () => {
	const bounded = {
		...testRuleSet,
		views: { ...testRuleSet.views, participation: { values: [{ field: 'hp', label: 'HP', min: 0, max: 20 }, { field: 'ap', label: 'AP' }, { field: 'credits', label: 'Credits', min: 1 }] } }
	};
	const correct = (t, set) => t.table.send('POST', '/targets/hero/values', { expect: 1, set }, t.asAna());
	const bounded_world = async () => {
		const t = await world({}, 'c12', [bounded]);
		await t.register('hero');
		return t;
	};

	test('a value above its max, below its min or a fraction is refused with its range, and changes nothing', async () => {
		const t = await bounded_world();
		const above = await correct(t, { hp: 21 });
		assert.deepEqual([above.status, above.body.error], [400, 'HP takes a whole number from 0 to 20.']);
		assert.equal((await correct(t, { hp: -1 })).status, 400);
		assert.equal((await correct(t, { hp: 0.5 })).status, 400);
		const below = await correct(t, { credits: 0 });
		assert.deepEqual([below.status, below.body.error], [400, 'Credits takes a whole number of 1 or more.']);
		const mixed = await correct(t, { ap: 5, hp: 99 });
		assert.equal(mixed.status, 400, 'one refused value refuses the whole correction');
		assert.deepEqual([(await t.view()).targets[0].rev, (await t.view()).targets[0].values], [1, START]);
		await t.pause();
		assert.equal((await t.read()).ops.filter((o) => o.type === 'values.correct').length, 0);
		await t.close();
	});

	test('a value at each bound is accepted, and a value that states none takes any number', async () => {
		const t = await bounded_world();
		assert.equal((await t.table.send('POST', '/targets/hero/values', { expect: 1, set: { hp: 0, credits: 1 } }, t.asAna())).status, 200);
		assert.equal((await t.table.send('POST', '/targets/hero/values', { expect: 2, set: { hp: 20 } }, t.asAna())).status, 200);
		const free = await t.table.send('POST', '/targets/hero/values', { expect: 3, set: { ap: -7.5 } }, t.asAna());
		assert.deepEqual([free.status, free.body.values.ap], [200, -7.5]);
		await t.close();
	});

	test('a rule set that states no bounds leaves a correction to any number', async () => {
		const t = await world();
		await t.register('hero');
		const done = await correct(t, { hp: 5000.5 });
		assert.deepEqual([done.status, done.body.values.hp], [200, 5000.5]);
		await t.close();
	});
});

describe('no door for a site to change values', () => {
	test('no command changes tracked values during play: an item update to the sheet leaves them and their revision alone', async () => {
		const t = await world();
		await t.register('hero');
		await t.table.send('PUT', '/items/sheet', { type: 'test/sheet', audience: 'host', data: { hp: 1, values: { hp: 1 } } });
		await t.table.send('PATCH', '/items/sheet', { version: 1, data: { hp: 99, values: { hp: 99 }, note: 'personal edit' } });
		const view = (await t.view()).targets[0];
		assert.deepEqual([view.values, view.rev], [START, 1]);
		for (const key of [t.site.key, t.api.operator]) {
			assert.equal((await t.table.send('POST', '/targets/hero/values', { expect: 1, set: { hp: 99 } }, key)).status, 403);
			assert.equal((await t.act('hero', 'test/award', { input: { credits: 5 } }, key)).status, 403);
		}
		const patch = await t.table.send('PATCH', '/targets/hero', { values: { hp: 1 } });
		assert.notEqual(patch.status, 200);
		assert.equal((await t.put('hero', { seat: 'ana', incarnation: t.ana.incarnation, values: { hp: 99 } })).status, 409);
		assert.deepEqual([(await t.view()).targets[0].values, (await t.view()).targets[0].rev], [START, 1]);
		await t.close();
	});
});

describe('registration', () => {
	test('registration with values, copy, basics and files is all stored or none: a file that is not at the table stores nothing', async () => {
		const t = await world();
		const none = await t.register('hero', { sheet: { ...SHEET, files: ['rook', 'not-there'] } });
		assert.equal(none.status, 409, 'files are put first');
		assert.match(none.body.error, /"not-there"/, 'the refusal names the file that is missing');
		const none2 = await t.register('hero', { basics: { name: 'Rook', portrait: 'file:not-there' } });
		assert.equal(none2.status, 409);
		assert.deepEqual((await t.view()).targets, [], 'nothing is stored');
		const failing = await t.register('hero', { values: { hp: 'many' } });
		assert.equal(failing.status, 400);
		assert.deepEqual((await t.view()).targets, []);
		const stored = await t.register('hero');
		assert.equal(stored.status, 200, JSON.stringify(stored));
		const hero = (await t.view()).targets[0];
		assert.deepEqual([hero.values, hero.basics, hero.sheet.files, hero.sheet.data.note], [START, { name: 'Rook', portrait: 'file:rook-small' }, ['rook', 'rook-small'], 'MK_COPY_TEXT']);
		await t.pause();
		const { ops } = await t.read();
		assert.deepEqual(ops.filter((o) => o.type === 'target.put').map((o) => o.target), ['hero'], 'one operation for the whole registration');
		await t.close();
	});

	test('a second put carrying a copy is refused, and so is one carrying basics or values: the copy is frozen', async () => {
		const t = await world();
		await t.register('hero');
		await putFile(t.api, t.table, 'rook-2', png(2));
		const newer = { ...SHEET, revision: 42, files: ['rook-2'], data: { note: 'MK_NEWER' } };
		assert.equal((await t.put('hero', { seat: 'ana', incarnation: t.ana.incarnation, sheet: newer })).status, 409);
		assert.equal((await t.table.send('PATCH', '/targets/hero', { sheet: newer })).status, 400, 'no live sheet sync');
		const hero = (await t.view()).targets[0];
		assert.deepEqual([hero.sheet.revision, hero.sheet.data.note], [41, 'MK_COPY_TEXT']);
		await t.close();
	});
});
