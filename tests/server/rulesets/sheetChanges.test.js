// The host's changes to a sheet at the table (abilities, augs, gear, effects), through the real path: the action, its
// permissions, the record and the export's final sheet.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { table, SAMPLES, opId } from './rulesetFixtures.js';
import { getRaw } from '../apiFixtures.js';

const dc = SAMPLES['dimm-city'];
const GIFTS = [
	{ id: 'ab-9', name: 'Ping', data: { abilityId: 'ab-9', revision: 1, name: 'Ping', actions: [] } },
	{ id: 'eye', name: 'Eye', data: { cyberneticId: 4, name: 'Eye', codex: 'aug/eye' } },
	{ id: 'lamp', name: 'Lamp', data: { name: 'Lamp', codex: 'item/lamp' } }
];

async function seated() {
	const t = await table(dc);
	await t.register();
	assert.equal((await t.room.send('PUT', `/sittings/${t.room.sitting}/gifts`, { gifts: GIFTS }, t.site.key)).status, 200);
	t.host = (action, input) => t.act('hero', action, { op: opId(), input }, t.asHost());
	t.sheet = async () => (await t.view()).targets.find((x) => x.id === 'hero').sheet.data;
	return t;
}

describe('adding and removing sheet entries', () => {
	test('the host adds an ability, an aug and an effect, gives gear, and removes all four and an effect; the record names the host; the export shows the final sheet', async (ctx) => {
		const t = await seated();
		ctx.after(() => t.close());
		assert.equal((await t.host('dimm-city/add', { kind: 'ability', ref: 'ab-9' })).status, 200);
		assert.equal((await t.host('dimm-city/add', { kind: 'aug', ref: 'eye' })).status, 200);
		assert.equal((await t.host('dimm-city/add', { kind: 'gear', ref: 'lamp' })).status, 409, 'gear is handed out with Give');
		assert.equal((await t.room.send('POST', `/sittings/${t.room.sitting}/gifts/lamp/give`, { target: 'hero', op: opId() }, t.site.key)).status, 200);
		assert.equal((await t.host('dimm-city/add', { kind: 'effect', ref: 'Bleeding' })).status, 200);
		let sheet = await t.sheet();
		assert.deepEqual([sheet.cards.map((c) => c.abilityId), sheet.augs.map((a) => a.gift), sheet.gear.map((g) => g.name), sheet.effects.map((e) => e.text)], [['ab-207', 'ab-9'], ['eye'], ['Radio', 'Lamp'], ['Bleeding']]);
		assert.equal((await t.host('dimm-city/remove', { kind: 'ability', ref: 'ab-207' })).status, 200);
		assert.equal((await t.host('dimm-city/remove', { kind: 'aug', ref: 'eye' })).status, 200);
		assert.equal((await t.host('dimm-city/remove', { kind: 'gear', ref: 'lamp' })).status, 200);
		assert.equal((await t.host('dimm-city/remove', { kind: 'effect', ref: 'Bleeding' })).status, 200);
		sheet = await t.sheet();
		assert.deepEqual([sheet.cards.map((c) => c.abilityId), sheet.augs, sheet.gear, sheet.effects], [['ab-9'], [], [{ name: 'Radio' }], []]);
		await t.pause();
		const { ops } = await t.read();
		const changes = ops.filter((o) => o.type === 'action' && /add|remove/.test(o.data.action));
		assert.equal(changes.length, 7);
		assert.deepEqual([changes[0].data.action, changes[0].data.input, changes[0].actor.seat, typeof changes[0].at], ['dimm-city/add', { kind: 'ability', ref: 'ab-9' }, 'host', 'string']);
		assert.deepEqual(changes[0].data.before, changes[0].data.result, 'values are untouched');
		const doc = JSON.parse((await getRaw(t.api, t.site.key, `/rooms/c12/export?sitting=${t.room.sitting}`)).text);
		assert.deepEqual(doc.targets.find((x) => x.id === 'hero').sheet.data, sheet);
	});

	test('refused: the owner, another seat, a card nobody prepared, a missing entry, a table with no prepared list; nothing changes', async (ctx) => {
		const t = await seated();
		ctx.after(() => t.close());
		const add = { kind: 'aug', ref: 'eye' };
		assert.equal((await t.act('hero', 'dimm-city/add', { op: opId(), input: add }, t.asAna())).status, 403, 'the owner');
		assert.equal((await t.act('hero', 'dimm-city/remove', { op: opId(), input: { kind: 'gear', ref: 'Radio' } }, t.asBo())).status, 404, 'another seat: the participation is not visible to it');
		assert.equal((await t.host('dimm-city/add', { kind: 'aug', ref: 'nope' })).status, 404);
		assert.equal((await t.host('dimm-city/remove', { kind: 'aug', ref: 'eye' })).status, 404);
		assert.equal((await t.host('dimm-city/add', { kind: 'ability', ref: 'eye' })).status, 409);
		const gearAsAug = await t.host('dimm-city/add', { kind: 'aug', ref: 'lamp' });
		assert.deepEqual([gearAsAug.status, gearAsAug.body?.error], [409, 'Choose the matching kind of prepared card.'], 'a gear card is no aug');
		assert.deepEqual(await t.sheet(), dc.sheet.data);
		const bare = await table(dc);
		ctx.after(() => bare.close());
		await bare.register();
		assert.equal((await bare.act('hero', 'dimm-city/add', { op: opId(), input: add }, bare.asHost())).status, 404, 'no gifts were sent');
	});

	test('the same operation twice changes the sheet once', async (ctx) => {
		const t = await seated();
		ctx.after(() => t.close());
		const body = { op: opId(), input: { kind: 'aug', ref: 'eye' } };
		const first = await t.act('hero', 'dimm-city/add', body, t.asHost());
		assert.deepEqual(await t.act('hero', 'dimm-city/add', body, t.asHost()), first);
		assert.equal((await t.sheet()).augs.length, 1);
	});

	test('a table with no rule set, and the plain action path, are unchanged', async (ctx) => {
		const t = await table(dc, { settings: {} });
		ctx.after(() => t.close());
		await t.register();
		assert.equal((await t.act('hero', 'dimm-city/add', { op: opId(), input: { kind: 'effect', ref: 'x' } }, t.asHost())).status, 409);
		assert.deepEqual((await t.view()).targets[0].sheet.data, dc.sheet.data);
	});
});
