// The record lines of the Dimm City host's actions, pinned: the Console projects a character's changes from these lines, so the
// forms that send them may change how they look and never what they send. Each line is checked through the real path (the hub's
// action route, the record).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, SAMPLES, opId } from './rulesetFixtures.js';

const dc = SAMPLES['dimm-city'];
const GIFTS = [
	{ id: 'ab-9', name: 'Ping', data: { abilityId: 'ab-9', revision: 1, name: 'Ping', actions: [] } },
	{ id: 'eye', name: 'Eye', data: { name: 'Eye' } }
];

/** Each host action, the command it is sent with and the line the record keeps of it (without the operation's own envelope). */
const LINES = [
	{ action: 'dimm-city/damage', input: { amount: 2 }, before: { hp: 9, ap: 4, dreamCredits: 1 }, result: { hp: 7, ap: 4, dreamCredits: 1 } },
	{ action: 'dimm-city/award', input: { dreamCredits: 2, note: 'a clever plan' }, before: { hp: 7, ap: 4, dreamCredits: 1 }, result: { hp: 7, ap: 4, dreamCredits: 3 } },
	{ action: 'dimm-city/adjust', input: { debit: { ap: 1 }, note: 'house rule' }, before: { hp: 7, ap: 4, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } },
	{ action: 'dimm-city/add', input: { kind: 'ability', ref: 'ab-9' }, before: { hp: 7, ap: 3, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } },
	{ action: 'dimm-city/add', input: { kind: 'aug', ref: 'eye' }, before: { hp: 7, ap: 3, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } },
	{ action: 'dimm-city/add', input: { kind: 'effect', ref: 'Bleeding' }, before: { hp: 7, ap: 3, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } },
	{ action: 'dimm-city/remove', input: { kind: 'ability', ref: 'ab-207' }, before: { hp: 7, ap: 3, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } },
	{ action: 'dimm-city/remove', input: { kind: 'aug', ref: 'eye' }, before: { hp: 7, ap: 3, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } },
	{ action: 'dimm-city/remove', input: { kind: 'effect', ref: 'Bleeding' }, before: { hp: 7, ap: 3, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } }
];

test('the host’s actions are recorded as these lines: action, input, rolls and values, nothing else', async (ctx) => {
	const t = await table(dc);
	ctx.after(() => t.close());
	await t.register();
	assert.equal((await t.room.send('PUT', `/sittings/${t.room.sitting}/gifts`, { gifts: GIFTS }, t.site.key)).status, 200);
	for (const { action, input } of LINES) assert.equal((await t.act('hero', action, { op: opId(), input }, t.asHost())).status, 200, action);
	await t.pause();
	const lines = (await t.read()).ops.filter((o) => o.type === 'action');
	assert.deepEqual(
		lines.map((o) => [o.actor.seat, Object.keys(o.data).sort()]),
		LINES.map(() => ['host', ['action', 'before', 'input', 'result', 'rev', 'rolls']])
	);
	assert.deepEqual(
		lines.map(({ data: { action, input, rolls, before, result } }) => ({ action, input, rolls, before, result })),
		LINES.map((l) => ({ ...l, rolls: [] }))
	);
});
