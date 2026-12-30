// The record lines of the Dimm City host's actions, pinned: the Console projects a character's changes from these lines, so the
// forms that send them may change how they look and never what they send. Each line is checked through the real path (the hub's
// action route, the record), and each form the rule set declares is checked to send exactly the command of its line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { table, SAMPLES, opId } from './rulesetFixtures.js';
import { commandOf, optionsOf, removalOf, stepOf } from '../../../src/lib/components/participationView.js';

const dc = SAMPLES['dimm-city'];
const GIFTS = [
	{ id: 'ab-9', name: 'Ping', data: { abilityId: 'ab-9', revision: 1, name: 'Ping', actions: [] } },
	{ id: 'eye', name: 'Eye', data: { cyberneticId: 4, name: 'Eye' } }
];

const LAMP = { name: 'Lamp', id: 'p-1' };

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
	{ action: 'dimm-city/remove', input: { kind: 'effect', ref: 'Bleeding' }, before: { hp: 7, ap: 3, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } },
	{ action: 'dimm-city/remove', input: { kind: 'gear', ref: 'p-1' }, before: { hp: 7, ap: 3, dreamCredits: 3 }, result: { hp: 7, ap: 3, dreamCredits: 3 } }
];

test('the host’s actions are recorded as these lines: action, input, rolls and values, nothing else', async (ctx) => {
	const t = await table(dc);
	ctx.after(() => t.close());
	// Gear the site sent with its own id has a Remove (the forms' test below)
	await t.register('hero', { sheet: { ...dc.sheet, data: { ...dc.sheet.data, gear: [...dc.sheet.data.gear, LAMP] } } });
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

test('the forms the Dimm City rule set declares send exactly those commands', () => {
	const view = dc.set.views.participation;
	const form = (label) => view.forms.find((f) => f.label === label);
	const sheet = { data: { ...dc.sheet.data, augs: [{ name: 'Eye', entryId: 'op-2', gift: 'eye' }], effects: [{ text: 'Bleeding', entryId: 'op-3' }] } };
	const options = (f) => Object.fromEntries((f.inputs ?? []).map((i) => [i.name, optionsOf(i, { sheet, gifts: GIFTS, lists: view.lists })]));
	const send = (label, typed, chosen = 0) => commandOf(form(label), chosen, typed, options(form(label)));
	const removeFrom = (path, entry) => removalOf(view.lists.find((l) => l.path === path).remove, entry);
	const sent = [
		stepOf(view.values.find((v) => v.field === 'hp').less, 2),
		send('Change values', { dreamCredits: '2', note: 'a clever plan' }, 0),
		send('Change values', { ap: '1', note: 'house rule' }, 1),
		send('Add a card', { kind: 'ability', ref: 'ab-9' }),
		send('Add a card', { kind: 'aug', ref: 'eye' }),
		send('Add an effect', { ref: 'Bleeding' }),
		removeFrom('cards', dc.sheet.data.cards[0]),
		removeFrom('augs', sheet.data.augs[0]),
		removeFrom('effects', sheet.data.effects[0]),
		removeFrom('gear', LAMP)
	];
	assert.deepEqual(sent, LINES.map(({ action, input }) => ({ action, input })));
	// The cards offered for an addition are the prepared ones, by name; the kinds a fixed list; nothing is typed by hand
	assert.deepEqual(options(form('Add a card')), {
		kind: [{ value: 'ability', label: 'Ability' }, { value: 'aug', label: 'Aug' }],
		ref: [{ value: 'ab-9', label: 'Ping' }, { value: 'eye', label: 'Eye' }]
	});
	// Gear the site sent is removed by its own id, gear given by its prepared card's
	assert.deepEqual(removeFrom('gear', { name: 'Lamp', id: 'p-1' }), { action: 'dimm-city/remove', input: { kind: 'gear', ref: 'p-1' } });
	assert.deepEqual(removeFrom('gear', { name: 'Lamp', id: 'x', gift: 'lamp', entryId: 'op-9' }), { action: 'dimm-city/remove', input: { kind: 'gear', ref: 'lamp' } });
	assert.equal(removeFrom('gear', { name: 'Radio' }), null, 'an entry with no reference has no Remove');
});

test('the owner’s forms send the commands the owner always sent', () => {
	const view = dc.set.views.participation;
	const form = view.forms.find((f) => f.label === 'Use at another cost');
	const options = { action: optionsOf(form.inputs[0], { sheet: dc.sheet, lists: view.lists }) };
	assert.deepEqual(options.action.map((o) => o.label), ['Ghost Step: Step through', 'Ghost Step: Carry another', 'Ghost Step: Push']);
	assert.deepEqual(commandOf(form, 0, { action: '0.1', ap: '1', reason: 'carried Ben too' }, options), {
		action: 'dimm-city/adjust-spend',
		input: { debit: { ap: 1 }, reason: 'carried Ben too' },
		ref: { abilityId: 'ab-207', revision: 3, actionId: 'act-2' }
	});
	const spend = view.forms.find((f) => f.label === 'Spend');
	assert.deepEqual(commandOf(spend, 0, { ap: '3', dreamCredits: '1' }), { action: 'dimm-city/spend', input: { ap: 3, dreamCredits: 1 } });
});

test('what the Portal can check is said at the field, before anything is sent', () => {
	const form = { label: 'F', inputs: [{ name: 'n', label: 'N', kind: 'whole', min: 1, max: 4 }, { name: 't', label: 'T', kind: 'text', max: 3 }, { name: 'c', label: 'C', kind: 'choice', from: 'gifts' }], actions: [{ action: 'g/x', label: 'X' }] };
	assert.deepEqual(commandOf(form, 0, { n: '5', t: 'long', c: '' }, { c: [] }), { errors: { n: 'Enter 1 to 4.', t: 'Up to 3 characters.', c: 'There is none to choose.' } });
	assert.deepEqual(commandOf(form, 0, { n: '1.5', c: 'nope' }, { c: [{ value: 'a', label: 'A' }] }).errors, { n: 'Enter a whole number, 1 to 4.', c: 'Choose one.' });
	assert.deepEqual(commandOf(form, 0, { n: ' 2 ', t: '', c: 'a' }, { c: [{ value: 'a', label: 'A' }] }), { action: 'g/x', input: { n: 2, c: 'a' } });
	assert.deepEqual(commandOf({ label: 'B', actions: [{ action: 'g/y', label: 'Y' }] }, 0, {}), { action: 'g/y', input: {} }, 'no inputs: the button alone');
});

const card = (actionId) => ({ abilityId: 'ab-207', revision: 3, actionId });

/** Each of the owner's actions, as LINES: a card's action names its `ref`, which the line keeps. */
const OWNER_LINES = [
	{ action: 'dimm-city/use', ref: card('act-1'), input: {}, before: { hp: 9, ap: 4, dreamCredits: 1 }, result: { hp: 9, ap: 2, dreamCredits: 1 } },
	{ action: 'dimm-city/use', ref: card('act-3'), input: { ap: 1 }, before: { hp: 9, ap: 2, dreamCredits: 1 }, result: { hp: 9, ap: 1, dreamCredits: 1 } },
	{ action: 'dimm-city/adjust-spend', ref: card('act-2'), input: { debit: { dreamCredits: 1 }, reason: 'carried Ben too' }, before: { hp: 9, ap: 1, dreamCredits: 1 }, result: { hp: 9, ap: 1, dreamCredits: 0 } },
	{ action: 'dimm-city/spend', input: { ap: 1 }, before: { hp: 9, ap: 1, dreamCredits: 0 }, result: { hp: 9, ap: 0, dreamCredits: 0 } },
	{ action: 'dimm-city/damage', input: { amount: 2 }, before: { hp: 9, ap: 0, dreamCredits: 0 }, result: { hp: 7, ap: 0, dreamCredits: 0 } }
];

test('the owner’s actions and a correction of a value are recorded as these lines, nothing else', async (ctx) => {
	const t = await table(dc);
	ctx.after(() => t.close());
	await t.register();
	for (const { action, ref, input } of OWNER_LINES) assert.equal((await t.act('hero', action, { op: opId(), ...(ref ? { ref } : {}), input })).status, 200, action);
	assert.equal((await t.room.send('POST', '/targets/hero/values', { expect: OWNER_LINES.length + 1, set: { ap: 3 } }, t.asAna())).status, 200);
	await t.pause();
	const ops = (await t.read()).ops;
	const lines = ops.filter((o) => o.type === 'action');
	assert.deepEqual(
		lines.map((o) => [o.actor.seat, Object.keys(o.data).sort()]),
		OWNER_LINES.map((l) => ['ana', ['action', 'before', 'input', ...(l.ref ? ['ref'] : []), 'result', 'rev', 'rolls']])
	);
	assert.deepEqual(
		lines.map(({ data: { action, ref, input, rolls, before, result } }) => ({ action, ...(ref ? { ref } : {}), input, rolls, before, result })),
		OWNER_LINES.map((l) => ({ ...l, rolls: [] }))
	);
	const corrections = ops.filter((o) => o.type === 'values.correct');
	assert.deepEqual(
		corrections.map((o) => [o.actor.seat, o.data]),
		[['ana', { expect: OWNER_LINES.length + 1, set: { ap: 3 }, rev: OWNER_LINES.length + 2, before: { hp: 7, ap: 0, dreamCredits: 0 }, result: { hp: 7, ap: 3, dreamCredits: 0 } }]]
	);
});
