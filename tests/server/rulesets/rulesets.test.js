import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Server } from 'socket.io';
import { table, SAMPLES, REF, NO_COST, opId, dimmCity, testRuleSet } from './rulesetFixtures.js';
import { startApi, newSite, getRaw, ticketFor } from '../apiFixtures.js';
import { received, emitAck, fenceOf, caughtUp, once } from '../fixtures.js';
import { tmpDir, removeTmpDirs } from '../storeFixtures.js';
import { createFileStorage, createPortalServer } from '../../../src/lib/server/PortalServer.js';

const dc = SAMPLES['dimm-city'];
const resume = (api, key, room, sitting, generation) => api.call(key, 'PATCH', `/rooms/${room}/sittings/${sitting}`, { op: opId(), generation, state: 'active' });

describe('a table with no rule set', () => {
	test('behaves as before: no views, no actions, plain dice', async () => {
		const t = await table(dc, { settings: {} });
		assert.equal((await t.view()).ruleset, null);
		assert.equal((await t.view()).settings.ruleset, null);
		assert.equal((await t.register()).status, 200, 'participations and their values do not need one');
		const refused = await t.act('hero', 'dimm-city/spend', { input: { ap: 1 } });
		assert.equal(refused.status, 409);
		assert.match(refused.body.error, /no rule set/);
		const seat = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const joined = received(seat, 'sessionJoined')[0][0];
		assert.equal(joined.ruleset, null);
		assert.ok(!('diceNext' in joined.player), 'a table with no rule set rolls what it is asked');
		await t.close();
	});

	test('a Start may still name an installed rule set for a table that chose none', async () => {
		const t = await table(dc, { settings: {}, start: { ruleset: { name: 'dimm-city', version: '1.3.0' } } });
		assert.deepEqual((await t.view()).ruleset, { name: 'dimm-city', version: '1.3.0' });
		await t.close();
	});
});

describe('the rule set is chosen for the table and pinned at Start', () => {
	test('a setting at open names it; the Start pins its version; the table says both', async () => {
		const t = await table(dc);
		const view = await t.view();
		assert.equal(view.settings.ruleset, 'dimm-city');
		assert.deepEqual(view.ruleset, { name: 'dimm-city', version: '1.3.0' });
		await t.close();
	});

	test('it can only be a rule set this Portal has; it changes by PUT, for the next Start, and null clears it', async () => {
		const api = await startApi({ ruleSets: [dimmCity] });
		const site = await newSite(api);
		const open = (settings) => api.call(site.key, 'PUT', '/rooms/x1', { name: 'X', settings });
		assert.equal((await open({ ruleset: 'chess' })).status, 409);
		assert.equal((await open({ ruleset: 5 })).status, 409, 'not a name of an installed rule set');
		assert.equal((await api.call(site.key, 'GET', '/rooms/x1')).status, 404, 'a refused open made no table');
		assert.equal((await open({ ruleset: 'dimm-city' })).body.settings.ruleset, 'dimm-city');
		assert.equal((await open({ autoEndDays: 5 })).body.settings.ruleset, 'dimm-city', 'another setting leaves it as it was');
		assert.equal((await open({ ruleset: null })).body.settings.ruleset, null);
		await api.close();
	});

	test('with two versions installed the Start pins the newest, or the version it names; another rule set than the table\u2019s, or a version this Portal lacks, is refused', async () => {
		const newer = { ...dimmCity, version: '1.4.0' };
		const api = await startApi({ ruleSets: [dimmCity, newer, testRuleSet] });
		const site = await newSite(api);
		const start = async (room, settings, body = {}) => {
			assert.equal((await api.call(site.key, 'PUT', `/rooms/${room}`, { name: room, settings })).status, 200);
			return api.call(site.key, 'POST', `/rooms/${room}/sittings`, { op: opId(), ...body });
		};
		assert.deepEqual((await start('a1', { ruleset: 'dimm-city' })).body.ruleset, { name: 'dimm-city', version: '1.4.0' });
		assert.deepEqual((await start('a2', { ruleset: 'dimm-city' }, { ruleset: { name: 'dimm-city', version: '1.3.0' } })).body.ruleset, { name: 'dimm-city', version: '1.3.0' });
		const other = await start('a3', { ruleset: 'dimm-city' }, { ruleset: { name: 'test', version: '1.0.0' } });
		assert.equal(other.status, 409);
		assert.match(other.body.error, /plays by the rule set dimm-city/);
		const missing = await start('a4', { ruleset: 'dimm-city' }, { ruleset: { name: 'dimm-city', version: '9.9.9' } });
		assert.equal(missing.status, 409);
		assert.match(missing.body.error, /does not have that rule set/);
		assert.equal((await start('a5', {}, { ruleset: { name: 'dimm-city', version: '9.9.9' } })).status, 409, 'also for a table that chose none');
		await api.close();
	});

	test('the pin is kept to the end: a later setting changes only the next Start', async () => {
		const t = await table(dc);
		assert.equal((await t.api.call(t.site.key, 'PUT', '/rooms/c12', { settings: { ruleset: null } })).status, 200);
		assert.deepEqual((await t.view()).ruleset, { name: 'dimm-city', version: '1.3.0' });
		await t.register();
		assert.equal((await t.act('hero', 'dimm-city/spend', { input: { ap: 1 } })).status, 200, 'still playing by it');
		await t.close();
	});

	test('a Resume is refused where the pinned version is not installed', async () => {
		const dir = await tmpDir();
		const t = await table(dc, { dir });
		await t.register();
		assert.equal((await t.pause()).status, 200);
		await t.api.hub.flush();
		const { generation, sitting } = { generation: t.room.generation, sitting: t.room.sitting };
		await t.close();
		const bare = await startApi({ storage: createFileStorage(dir) });
		const refused = await resume(bare, t.site.key, 'c12', sitting, generation);
		assert.equal(refused.status, 409);
		assert.match(refused.body.error, /rule set dimm-city@1\.3\.0/);
		await bare.close();
		const back = await startApi({ ruleSets: [dimmCity], storage: createFileStorage(dir) });
		assert.equal((await resume(back, t.site.key, 'c12', sitting, generation)).status, 200);
		assert.equal((await back.call(t.site.key, 'GET', '/rooms/c12')).body.settings.ruleset, 'dimm-city', 'the setting survived the restart');
		await back.close();
		await removeTmpDirs();
	});

	test('a table\u2019s rule set is a setting of an export\u2019s import too, and an import names only one this Portal has', async () => {
		const t = await table(dc);
		await t.register();
		await t.pause();
		const doc = JSON.parse((await getRaw(t.api, t.site.key, `/rooms/c12/export?sitting=${t.room.sitting}`)).text);
		const other = await startApi({ ruleSets: [dimmCity] });
		const put = await other.call(other.operator, 'PUT', '/rooms/c12/export', { ...doc, settings: { ruleset: 'dimm-city' } });
		assert.equal(put.status, 200, JSON.stringify(put.body));
		assert.equal((await other.call(other.operator, 'GET', '/rooms/c12')).body.settings.ruleset, 'dimm-city');
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/c13/export', { ...doc, settings: { ruleset: 'chess' } })).status, 409);
		await other.close();
		await t.close();
	});
});

describe('the rule set\u2019s dice are the table\u2019s dice', () => {
	const counter = { name: 'counter', version: '1', actions: {}, dice: { resolve: (a) => ({ expression: a }), read: () => ({ name: 'n', dice: [1], kept: 1, picked: true }), after: () => 'x', label: (s) => (s ? 'next x' : '') } };

	test('a table with the rule set rolls by its dice; another table of the same Portal with none rolls plain', async () => {
		const api = await startApi({ ruleSets: [counter] });
		const mk = async (ruleset) => {
			const host = await api.connect();
			host.emit('createSession', { name: 'T', player: { name: 'H' }, ...(ruleset ? { ruleset } : {}) });
			await until(host);
			return host;
		};
		const until = async (socket) => { for (let i = 0; i < 100 && !received(socket, 'sessionCreated').length && !received(socket, 'error').length; i++) await new Promise((r) => setTimeout(r, 20)); };
		const withRules = await mk('counter');
		const without = await mk();
		assert.equal(received(withRules, 'sessionCreated')[0][0].player.diceNext, '');
		assert.ok(!('diceNext' in received(without, 'sessionCreated')[0][0].player));
		assert.deepEqual(received(withRules, 'sessionCreated')[0][0].ruleset.name, 'counter');
		const bad = await api.connect();
		bad.emit('createSession', { name: 'T', player: { name: 'H' }, ruleset: 'chess' });
		await until(bad);
		assert.match(received(bad, 'error')[0][0].message, /does not have that rule set/);
		await api.close();
	});

	test('people are shown a rule set by its title, or by its name when it has none: in GET /portal and at the table', async () => {
		const api = await startApi({ ruleSets: [dimmCity, testRuleSet] });
		const listed = (await api.call(null, 'GET', '/portal')).body.ruleSets;
		assert.deepEqual(listed.map((/** @type {any} */ r) => [r.name, r.title]), [['dimm-city', 'Dimm City'], [testRuleSet.name, testRuleSet.name]]);
		const host = await api.connect();
		const created = once(host, 'sessionCreated');
		host.emit('createSession', { name: 'T', player: { name: 'H' }, ruleset: 'dimm-city' });
		await created;
		assert.equal(received(host, 'sessionCreated')[0][0].ruleset.title, 'Dimm City');
		await api.close();
	});

	test('rule sets that are not rule sets are refused at startup', () => {
		const base = { name: 'g', version: '1', actions: {} };
		for (const bad of [{ ...base, dice: {} }, { ...base, dice: { resolve() {} } }, { ...base, views: [] }, { ...base, views: { f() {} } }, { ...base, views: { big: 'x'.repeat(21000) } }, { ...base, name: 'a@b' }, { ...base, title: '' }, { ...base, title: 5 }, { ...base, title: 'x'.repeat(61) }, { ...base, actions: { x: { who: ['nobody'], act() {} } } }]) {
			assert.throws(() => createPortalServer(new Server(), { ruleSets: [bad] }), TypeError, JSON.stringify(Object.keys(bad)));
		}
		assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views: { participation: { values: [] } } }] }));
	});
});

describe('the contract every installed rule set meets', () => {
	for (const sample of Object.values(SAMPLES)) {
		const { name } = sample.set;
		describe(name, () => {
			test('its actions say who may run them and are pure: the same arguments, the same answer, nothing they were given changed', () => {
				for (const [action, spec] of Object.entries(sample.set.actions)) {
					const who = [...spec.who, ...(spec.browser ?? [])];
					assert.ok(who.length >= 1 && who.every((w) => ['owner', 'host'].includes(w)), action);
					const rolls = (spec.roll?.({}) ?? []).map((dice) => ({ dice, values: [10] }));
					const args = { before: { ...sample.start }, sheet: structuredClone(sample.sheet), ref: REF, input: {}, rolls };
					const copy = structuredClone(args);
					const first = spec.act(structuredClone(args));
					assert.deepEqual(spec.act(structuredClone(args)), first, action);
					spec.act(args);
					assert.deepEqual(args, copy, `${action} changed what it was given`);
				}
			});

			test('a ref naming a revision other than the sheet\u2019s is refused, changes nothing and is recorded nowhere', async () => {
				const t = await table(sample);
				await t.register();
				const before = (await t.view()).targets[0];
				const stale = await t.act('hero', sample.use, { ref: { ...REF, revision: 2 } });
				assert.equal(stale.status, 409, JSON.stringify(stale.body));
				const view = (await t.view()).targets[0];
				assert.deepEqual([view.rev, view.values], [before.rev, before.values]);
				assert.equal((await t.act('hero', sample.use, { ref: REF })).status, 200, 'the frozen revision works');
				await t.pause();
				assert.equal((await t.read()).ops.filter((o) => o.type === 'action').length, 1, 'only the accepted one is in the record');
				await t.close();
			});

			test('an overdraft is refused: values and revision stay, and nothing is recorded', async () => {
				const t = await table(sample);
				await t.register();
				const refused = await t.act('hero', sample.overdraft.action, { input: sample.overdraft.input });
				assert.equal(refused.status, 409, JSON.stringify(refused.body));
				const view = (await t.view()).targets[0];
				assert.deepEqual([view.rev, view.values], [1, sample.start]);
				await t.pause();
				assert.equal((await t.read()).ops.filter((o) => o.type === 'action').length, 0);
				await t.close();
			});
		});
	}

	test('every rule set the Portal ships with has a sample here', () => {
		assert.deepEqual(Object.values(SAMPLES).map((s) => s.set.name).sort(), ['dimm-city', 'test']);
	});
});

describe('the Dimm City rule set at a table', () => {
	test('a recorded action is replayed from the record and the sheet alone, and the chain holds', async () => {
		const t = await table(dc);
		await t.register();
		assert.equal((await t.act('hero', 'dimm-city/use', { ref: REF })).status, 200);
		assert.equal((await t.act('hero', 'dimm-city/use', { ref: NO_COST })).status, 200);
		assert.equal((await t.act('hero', 'dimm-city/use', { ref: { ...REF, actionId: 'act-3' }, input: { ap: 2 } })).status, 200);
		assert.equal((await t.act('hero', 'dimm-city/adjust-spend', { ref: NO_COST, input: { debit: { dreamCredits: 1 }, reason: 'carried Ben too' } })).status, 200);
		assert.equal((await t.act('hero', 'dimm-city/award', { input: { dreamCredits: 2, note: 'a clever plan' } }, t.asHost())).status, 200);
		assert.equal((await t.act('hero', 'dimm-city/spend', { input: { dreamCredits: 1 } })).status, 200);
		assert.equal((await t.act('hero', 'dimm-city/adjust', { input: { debit: { hp: 2 }, note: 'house rule' } }, t.asHost())).status, 200);
		await t.pause();
		const { ops, header } = await t.read();
		assert.deepEqual(header.ruleset, { name: 'dimm-city', version: '1.3.0' });
		let last = null;
		let rev = 0;
		const actions = ops.filter((o) => ['target.put', 'action'].includes(o.type));
		assert.equal(actions.length, 8);
		for (const op of actions) {
			if (op.type === 'target.put') {
				[last, rev] = [op.data.result, 1];
				continue;
			}
			assert.deepEqual(op.data.before, last, `n=${op.n}: before is the last result`);
			assert.equal(op.data.rev, ++rev);
			const replayed = dimmCity.actions[op.data.action].act({ before: op.data.before, sheet: dc.sheet, ref: op.data.ref, input: op.data.input, rolls: op.data.rolls });
			assert.deepEqual({ ...op.data.before, ...replayed.result }, op.data.result, `n=${op.n}: ${op.data.action} gives its result again`);
			last = op.data.result;
		}
		assert.deepEqual(last, { hp: 7, ap: 0, dreamCredits: 1 + 2 - 1 - 1 });
		assert.deepEqual(actions.slice(1).map((o) => o.actor.seat), ['ana', 'ana', 'ana', 'ana', 'host', 'ana', 'host']);
		await t.close();
	});

	test('use by hand records no debit; an Adjust retried under one operation id is debited once; an overdraft is refused', async () => {
		const t = await table(dc);
		await t.register();
		const byHand = await t.act('hero', 'dimm-city/use', { ref: NO_COST });
		assert.deepEqual([byHand.status, byHand.body.values, byHand.body.rev], [200, dc.start, 2]);
		const body = { op: opId(), ref: NO_COST, input: { debit: { ap: 1 }, reason: 'carried Ben too' } };
		const first = await t.act('hero', 'dimm-city/adjust-spend', body);
		assert.deepEqual(await t.act('hero', 'dimm-city/adjust-spend', body), first);
		const view = (await t.view()).targets[0];
		assert.deepEqual([view.values.ap, view.rev], [3, 3], 'debited once');
		assert.equal((await t.act('hero', 'dimm-city/adjust-spend', { ref: NO_COST, input: { debit: { ap: 9 }, reason: 'x' } })).status, 409);
		assert.equal((await t.act('hero', 'dimm-city/spend', { input: { dreamCredits: 2 } })).status, 409);
		await t.close();
	});

	test('who may run what: the owner spends and uses, the host awards and adjusts, nobody else does either', async () => {
		const t = await table(dc);
		await t.register('hero', { audience: ['ana', 'bo'] });
		const award = { input: { dreamCredits: 1 } };
		assert.equal((await t.act('hero', 'dimm-city/award', award, t.asAna())).status, 403);
		assert.equal((await t.act('hero', 'dimm-city/award', award, t.asBo())).status, 403);
		assert.equal((await t.act('hero', 'dimm-city/spend', { input: { ap: 1 } }, t.asHost())).status, 403);
		assert.equal((await t.act('hero', 'dimm-city/spend', { input: { ap: 1 } }, t.asBo())).status, 403, 'another seat that sees it');
		assert.equal((await t.act('hero', 'dimm-city/adjust', { input: { debit: { ap: 1 }, note: 'x' } }, t.asAna())).status, 403);
		assert.equal((await t.act('hero', 'dimm-city/use', { ref: REF }, t.asHost())).status, 403);
		assert.equal((await t.view()).targets[0].rev, 1);
		await t.close();
	});

	test('a seat is sent the views and who may take each action; only its audience sees a result; the others see basics', async () => {
		const t = await table(dc);
		await t.register();
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		const bo = await t.sit('bo', t.bo.incarnation, 'p-bo');
		const host = await t.sit('host', 1, 'p-host');
		const joined = received(ana, 'sessionJoined')[0][0];
		assert.deepEqual([joined.ruleset.name, joined.ruleset.version], ['dimm-city', '1.3.0']);
		assert.deepEqual(joined.ruleset.views, dimmCity.views);
		assert.deepEqual(joined.ruleset.who['dimm-city/award'], ['host']);
		const mine = joined.targets[0];
		assert.deepEqual([mine.mine, mine.values, mine.rev], [true, dc.start, 1]);
		const theirs = received(bo, 'sessionJoined')[0][0].targets[0];
		assert.deepEqual(Object.keys(theirs).sort(), ['basics', 'id'], 'basics only');
		// a seat acts through its socket, with the fence it was told
		const done = await emitAck(ana, 'actionUse', { op: opId(), ...fenceOf(ana), target: 'hero', action: 'dimm-city/spend', input: { ap: 1 } });
		assert.deepEqual([done.ok, done.values.ap, done.rev], [true, 3, 2], JSON.stringify(done));
		await Promise.all([ana, host, bo].map(caughtUp));
		assert.deepEqual(received(ana, 'targetChanged').at(-1)[0].values.ap, 3);
		assert.equal(received(host, 'targetChanged').at(-1)[0].values.ap, 3);
		assert.equal(received(bo, 'targetChanged').length, 0, 'a seat outside the audience is told nothing');
		const refused = await emitAck(bo, 'actionUse', { op: opId(), ...fenceOf(bo), target: 'hero', action: 'dimm-city/spend', input: { ap: 1 } });
		assert.equal(refused.ok, false);
		assert.ok(!JSON.stringify(refused).includes('Rook') && !JSON.stringify(refused).includes('"ap"'), 'a refusal tells it nothing it could not see');
		await t.close();
	});
});

describe('what the Portal holds a rule set to at the table', () => {
	const odd = (act) => ({ name: 'odd', version: '1', actions: { 'odd/x': { who: ['owner'], act } } });
	const sample = (set) => ({ ...SAMPLES.test, set, start: { hp: 9, ap: 4, credits: 1 } });

	test('a result that leaves out a value, adds one, or is not numbers is the rule set\u2019s fault: 500, and nothing changes', async () => {
		for (const result of [{ hp: 1 }, { hp: 1, ap: 1, credits: 1, xp: 1 }, { hp: '1', ap: 1, credits: 1 }, { hp: Infinity, ap: 1, credits: 1 }]) {
			const t = await table(sample(odd(() => ({ result }))));
			await t.register();
			const r = await t.act('hero', 'odd/x');
			assert.equal(r.status, 500, JSON.stringify(result));
			assert.deepEqual((await t.view()).targets[0].rev, 1);
			await t.close();
		}
	});

	test('a refusal is a 4xx in the rule set\u2019s words, briefly, whatever status it gives', async () => {
		const t = await table(sample(odd(() => ({ error: 'no'.repeat(500), status: 200 }))));
		await t.register();
		const r = await t.act('hero', 'odd/x');
		assert.equal(r.status, 400);
		assert.ok(r.body.error.length <= 300);
		await t.close();
	});

	test('a refusal that names the input it is about is answered with that field; one too long to be a path is left out', async () => {
		for (const [field, answered] of [['debit.hp', 'debit.hp'], ['x'.repeat(101), undefined], [7, undefined]]) {
			const t = await table(sample(odd(() => ({ error: 'Say why.', field }))));
			await t.register();
			const r = await t.act('hero', 'odd/x');
			assert.equal(r.status, 400);
			assert.equal(r.body.error, 'Say why.');
			assert.equal(r.body.field, answered);
			await t.close();
		}
	});

	test('a rule set that throws, or answers a promise, is a 500 that changes nothing, and the table goes on', async () => {
		for (const act of [() => { throw new Error('boom'); }, async () => ({ result: { hp: 1, ap: 1, credits: 1 } })]) {
			const t = await table(sample(odd(act)));
			await t.register();
			assert.equal((await t.act('hero', 'odd/x')).status, 500);
			assert.equal((await t.act('hero', 'odd/x')).status, 500, 'the room\u2019s queue is not wedged');
			assert.equal((await t.room.send('PATCH', `/sittings/${t.room.sitting}`, { state: 'paused' })).status, 200);
			await t.close();
		}
	});

	test('the input is recorded as it was asked, so a late retry after an import is answered from its line and applied once', async () => {
		const t = await table(SAMPLES.test);
		await t.register();
		const body = { op: opId(), input: { credits: 2 } };
		const first = await t.act('hero', 'test/award', body, t.asHost());
		assert.equal(first.status, 200);
		await t.pause();
		const { ops } = await t.read();
		assert.deepEqual(ops.find((o) => o.type === 'action').data.input, { credits: 2 });
		const doc = JSON.parse((await getRaw(t.api, t.site.key, `/rooms/c12/export?sitting=${t.room.sitting}`)).text);
		const other = await startApi({ ruleSets: [testRuleSet] });
		const site = await newSite(other);
		assert.equal((await other.call(site.key, 'PUT', '/rooms/c12/export', doc)).status, 200);
		const host = `Bearer ${ticketFor({ ...t.room, site }, 'host', 1, 'p-host')}`;
		try {
			const again = await other.call(host, 'POST', '/rooms/c12/targets/hero/actions', { action: 'test/award', ...t.room.fence, ...body });
			assert.deepEqual(again, first);
		} finally {
			await other.close();
			await t.close();
		}
	});

	test('views of another shape than the Portal draws are refused at startup', () => {
		const base = { name: 'g', version: '1', actions: {} };
		const views = [
			{ participation: { values: [{ field: 'hp' }] } },
			{ participation: { values: [{ field: 'hp', label: 'HP' }, { field: 'hp', label: 'HP again' }] } },
			{ participation: { values: [{ field: 'hp', label: 'HP', less: { action: 'g/x' } }] } },
			{ participation: { values: [{ field: 'hp', label: 'HP', more: 'g/x' }] } },
			{ participation: { values: [{ field: 'hp', label: 'HP', min: 5, max: 4 }] } },
			{ participation: { values: [{ field: 'hp', label: 'HP', max: 4.5 }] } },
			{ participation: { values: [{ field: 'hp', label: 'HP', min: '0' }] } },
			{ participation: { forms: [{ label: 'X', list: 'gear', actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'n', label: 'N', kind: 'html' }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'n', label: 'N', kind: 'text', hint: 5 }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [null], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', actions: [] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'n', label: 'N', kind: 'whole', min: 3, max: 1 }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'n', label: 'N', kind: 'choice', from: 'friends' }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'n', label: 'N', kind: 'text' }], actions: [{ action: 'g/x', label: 'X', input: { other: 'a.b' } }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'n', label: 'N', kind: 'entry', list: 'cards' }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			// A gifts choice's `match` names a fixed choice of its form and covers each of its values, each with a field and words for none
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'k', label: 'K', kind: 'choice', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }, { name: 'c', label: 'C', kind: 'choice', from: 'gifts', match: { input: 'nope', when: { a: { has: 'aId', none: 'No A.' }, b: { has: 'bId', none: 'No B.' } } } }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'k', label: 'K', kind: 'choice', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }, { name: 'c', label: 'C', kind: 'choice', from: 'gifts', match: { input: 'k', when: { a: { has: 'aId', none: 'No A.' } } } }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'k', label: 'K', kind: 'choice', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }, { name: 'c', label: 'C', kind: 'choice', from: 'gifts', match: { input: 'k', when: { a: { has: 'aId' }, b: { has: 'bId', none: 'No B.' } } } }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'k', label: 'K', kind: 'text' }, { name: 'c', label: 'C', kind: 'choice', from: 'gifts', match: { input: 'k', when: { a: { has: 'aId', none: 'No A.' }, b: { has: 'bId', none: 'No B.' } } } }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { forms: [{ label: 'X', inputs: [{ name: 'c', label: 'C', kind: 'choice', options: [{ value: 'a', label: 'A' }], match: { input: 'c', when: { a: { has: 'aId', none: 'No A.' } } } }], actions: [{ action: 'g/x', label: 'X' }] }] } },
			{ participation: { lists: [{ title: 'T', path: 'cards', label: 'name', remove: { action: 'g/rm', entry: { ref: [] } } }] } },
			{ participation: { actions: [{ action: 'g/x', label: 'X', fields: [{ name: 'n', label: 'N', kind: 'number' }] }] } },
			{ participation: { lists: [{ title: 'T', path: 'cards', label: 'name', actions: { path: 'actions' } }] } },
			{ participation: { link: { label: 'Open', field: 'url', href: 'javascript:alert(1)' } } },
			{ participation: {}, item: {} }
		];
		for (const v of views) assert.throws(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views: v }] }), TypeError, JSON.stringify(v));
		assert.throws(() => createPortalServer(new Server(), { ruleSets: [{ ...base, name: 'x'.repeat(65) }] }), TypeError, 'a name in every header is short');
		assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [dimmCity] }));
		const valued = { participation: { values: [{ field: 'hp', label: 'HP', min: -3, max: 9 }, { field: 'ap', label: 'AP', max: 9 }] } };
		assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views: valued }] }));
		const hinted = { participation: { forms: [{ label: 'X', inputs: [{ name: 'n', label: 'N', kind: 'whole', min: 1, hint: 'The player sees this.' }], actions: [{ action: 'g/x', label: 'X' }] }] } };
		assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views: hinted }] }));
		const matched = { participation: { forms: [{ label: 'X', inputs: [{ name: 'k', label: 'K', kind: 'choice', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }, { name: 'c', label: 'C', kind: 'choice', from: 'gifts', match: { input: 'k', when: { a: { has: 'aId', none: 'No A.' }, b: { has: 'bId', none: 'No B.' } } } }], actions: [{ action: 'g/x', label: 'X' }] }] } };
		assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views: matched }] }));
	});
});
