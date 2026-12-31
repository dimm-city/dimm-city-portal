import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dimmCity } from './index.js';

const act = (name, args) => dimmCity.actions[name].act({ rolls: [], input: {}, ...args });
const BEFORE = { hp: 6, ap: 4, dreamCredits: 3 };
const SHEET = {
	type: 'dimm-city/citizen-file',
	revision: 41,
	files: [],
	data: {
		cards: [
			{
				abilityId: 'ab-207',
				revision: 3,
				name: 'Ghost Step',
				actions: [
					{ actionId: 'act-1', label: 'Step through', cost: { ap: 2 } },
					{ actionId: 'act-2', label: 'Carry another', cost: null },
					{ actionId: 'act-3', label: 'Push', cost: { ap: { min: 1, max: 3 } } },
					{ actionId: 'act-4', label: 'Odd', cost: 'two' }
				]
			}
		]
	}
};
const ref = (actionId, revision = 3) => ({ abilityId: 'ab-207', revision, actionId });

test('it declares a name, a version that is the package\u2019s, dice, actions and views', () => {
	assert.equal(dimmCity.name, 'dimm-city');
	assert.equal(dimmCity.version, JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version);
	for (const fn of ['resolve', 'read', 'after', 'label']) assert.equal(typeof dimmCity.dice[fn], 'function');
	assert.deepEqual(Object.keys(dimmCity.actions).sort(), ['dimm-city/add', 'dimm-city/adjust', 'dimm-city/adjust-spend', 'dimm-city/award', 'dimm-city/damage', 'dimm-city/remove', 'dimm-city/spend', 'dimm-city/use', 'dimm-city/write']);
	for (const a of Object.values(dimmCity.actions)) assert.ok((a.browser ?? a.who).length && [...a.who, ...(a.browser ?? [])].every((w) => ['owner', 'host'].includes(w)));
});

test('it imports nothing: it can be read alone', () => {
	for (const file of ['index.js', 'actions.js', 'dice.js', 'limits.js', 'views.js']) {
		const imports = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8').match(/^(?:import|export) .* from '([^']+)'/gm) ?? [];
		for (const line of imports) assert.match(line, /from '\.\/[a-z]+\.js'/, `${file}: ${line}`);
	}
});

test('its refusals are in plain words: a value by its label, never a field name or a shape (M21)', () => {
	const said = (name, args) => act(name, { before: BEFORE, ...args }).error;
	assert.equal(said('dimm-city/use', { sheet: SHEET, ref: ref('act-1'), before: { ...BEFORE, ap: 1 } }), 'Not enough AP: Step through costs 2 and the character has 1.');
	assert.equal(said('dimm-city/spend', { input: { dreamCredits: 5 } }), 'Not enough Dream Credits: this spends 5 and the character has 3.');
	assert.equal(said('dimm-city/spend', { input: { ap: 1.5 } }), 'Enter a whole number, 0 or more.');
	assert.equal(said('dimm-city/spend', { input: {} }), 'Enter an amount.');
	assert.equal(said('dimm-city/use', { sheet: SHEET, ref: ref('act-3'), input: { ap: 9 } }), 'Enter 1 to 3.');
	assert.equal(said('dimm-city/award', { input: { xp: 1 } }), 'This character has no xp.');
	assert.equal(said('dimm-city/use', { sheet: SHEET, ref: ref('act-1', 2) }), 'That card has changed since this page showed it. Reload the page to see it as it is now.');
	assert.equal(said('dimm-city/use', { sheet: SHEET }), 'Choose the card and its action.');
	const words = [];
	for (const [name, args] of [['dimm-city/adjust', { input: { debit: { ap: 1 } } }], ['dimm-city/add', { sheet: SHEET, input: { kind: 'spell', ref: 'x' }, gifts: [] }], ['dimm-city/remove', { sheet: SHEET, input: { kind: 'aug', ref: 'none' } }]]) words.push(said(name, args));
	assert.deepEqual(words, ['Say why in the note.', 'Choose an ability, an aug, gear or an effect.', 'That is not on the sheet.']);
	for (const w of words) assert.doesNotMatch(w, /[{}]|abilityId|participation|dreamCredits/);
});

test('a refusal about one input names it by the path it is sent at, so the page says it at that input', () => {
	const field = (name, input) => act(name, { before: BEFORE, input }).field;
	assert.equal(field('dimm-city/adjust', { debit: { ap: 1 } }), 'note');
	assert.equal(field('dimm-city/award', { dreamCredits: 0 }), 'dreamCredits');
	assert.equal(field('dimm-city/award', {}), 'hp');
	assert.equal(field('dimm-city/award', { note: 'why' }), 'hp');
	assert.equal(field('dimm-city/spend', {}), 'hp');
	assert.equal(field('dimm-city/spend', { ap: 9 }), 'ap');
	assert.equal(field('dimm-city/damage', { amount: 0 }), 'amount');
	assert.equal(field('dimm-city/adjust', { debit: { ap: 9 }, note: 'why' }), 'debit.ap');
	assert.equal(field('dimm-city/spend', { xp: 1 }), undefined, 'a refusal about no one input names none');
});

describe('use', () => {
	test('pays the card\u2019s cost from an empty input; an input that names anything is refused', () => {
		assert.deepEqual(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-1') }), { result: { hp: 6, ap: 2, dreamCredits: 3 }, notice: 'Used Step through.' });
		assert.match(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-1'), input: { ap: 1 } }).error, /does not take AP/);
	});
	test('a cost of null is use by hand: recorded, no debit', () => {
		assert.deepEqual(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-2') }), { result: BEFORE, notice: 'Used Carry another.' });
		assert.ok(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-2'), input: { ap: 3 } }).error, 'it takes nothing');
	});
	test('a range takes the amount from the input, and nothing else', () => {
		assert.deepEqual(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-3'), input: { ap: 3 } }), { result: { hp: 6, ap: 1, dreamCredits: 3 }, notice: 'Used Push.' });
		assert.ok(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-3'), input: { ap: 3, hp: 1 } }).error);
		for (const ap of [0, 4, 1.5, '2', undefined]) assert.ok(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-3'), input: { ap } }).error, String(ap));
	});
	test('a ref to another revision than the sheet\u2019s, or to nothing it has, is refused', () => {
		assert.equal(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-1', 2) }).status, 409);
		assert.equal(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-9') }).status, 404);
		assert.equal(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: { ...ref('act-1'), abilityId: 'ab-1' } }).status, 404);
		assert.equal(act('dimm-city/use', { before: BEFORE, sheet: null, ref: ref('act-1') }).status, 404);
		assert.equal(act('dimm-city/use', { before: BEFORE, sheet: SHEET }).status, 400);
	});
	test('an overdraft is refused, and a cost it cannot read', () => {
		const done = act('dimm-city/use', { before: { ...BEFORE, ap: 1 }, sheet: SHEET, ref: ref('act-1') });
		assert.equal(done.status, 409);
		assert.equal(act('dimm-city/use', { before: BEFORE, sheet: SHEET, ref: ref('act-4') }).status, 409);
	});
});

describe('adjust-spend, spend, award and adjust', () => {
	test('the owner adjusts a spend with a reason: { debit, reason } and nothing else', () => {
		const input = { debit: { ap: 1 }, reason: 'carried Ben too' };
		assert.deepEqual(act('dimm-city/adjust-spend', { before: BEFORE, sheet: SHEET, ref: ref('act-2'), input }), { result: { hp: 6, ap: 3, dreamCredits: 3 }, notice: 'Used Carry another at another cost. Reason: carried Ben too' });
		assert.ok(act('dimm-city/adjust-spend', { before: BEFORE, sheet: SHEET, ref: ref('act-2'), input: { ...input, note: 'x' } }).error, 'an unasked key');
		assert.ok(act('dimm-city/adjust-spend', { before: BEFORE, sheet: SHEET, ref: ref('act-2'), input: { debit: { ap: 1 } } }).error, 'no reason');
		assert.ok(act('dimm-city/adjust-spend', { before: BEFORE, sheet: SHEET, ref: ref('act-2'), input: { debit: { ap: 1 }, reason: '  ' } }).error, 'a blank reason');
		assert.equal(act('dimm-city/adjust-spend', { before: BEFORE, sheet: SHEET, ref: ref('act-2', 9), input }).status, 409, 'the revision is checked here too');
		assert.equal(act('dimm-city/adjust-spend', { before: BEFORE, sheet: SHEET, ref: ref('act-2'), input: { debit: { ap: 5 }, reason: 'x' } }).status, 409, 'no overdraft');
	});
	test('spend takes what is named, whole, and never below zero', () => {
		assert.deepEqual(act('dimm-city/spend', { before: BEFORE, input: { ap: 3, dreamCredits: 1 } }), { result: { hp: 6, ap: 1, dreamCredits: 2 } });
		assert.equal(act('dimm-city/spend', { before: BEFORE, input: { dreamCredits: 4 } }).status, 409);
		for (const input of [{}, { ap: -1 }, { ap: 1.5 }, { ap: '1' }, { xp: 1 }, null, []]) assert.ok(act('dimm-city/spend', { before: BEFORE, input }).error, JSON.stringify(input));
	});
	test('the host awards by name, with a note', () => {
		const input = { dreamCredits: 2, note: 'a clever plan' };
		assert.deepEqual(act('dimm-city/award', { before: BEFORE, input }), { result: { hp: 6, ap: 4, dreamCredits: 5 }, notice: 'Awarded 2 Dream Credits. Note: a clever plan' });
		for (const bad of [{}, { note: 'x' }, { dreamCredits: 0 }, { dreamCredits: -1 }, { xp: 1 }, { dreamCredits: 1, note: 5 }]) assert.ok(act('dimm-city/award', { before: BEFORE, input: bad }).error, JSON.stringify(bad));
	});
	test('the host adjusts with a note, no overdraft', () => {
		const input = { debit: { hp: 2 }, note: 'house rule' };
		assert.deepEqual(act('dimm-city/adjust', { before: BEFORE, input }), { result: { hp: 4, ap: 4, dreamCredits: 3 }, notice: '2 HP taken away. Note: house rule' });
		assert.ok(act('dimm-city/adjust', { before: BEFORE, input: { debit: { hp: 2 } } }).error);
		assert.ok(act('dimm-city/adjust', { before: BEFORE, input: { ...input, reason: 'x' } }).error, 'an unasked key');
		assert.equal(act('dimm-city/adjust', { before: BEFORE, input: { debit: { hp: 7 }, note: 'x' } }).status, 409);
	});
	test('damage takes HP: { amount }, a whole amount from 1; more than is left takes it to 0, and the character is down', () => {
		assert.deepEqual(act('dimm-city/damage', { before: { hp: 7, ap: 2, dreamCredits: 1 }, input: { amount: 3 } }), { result: { hp: 4, ap: 2, dreamCredits: 1 }, notice: 'Took 3 HP of damage.' });
		for (const amount of [6, 20]) assert.deepEqual(act('dimm-city/damage', { before: BEFORE, input: { amount } }), { result: { ...BEFORE, hp: 0 }, notice: `Took ${amount} HP of damage and is down.` });
		for (const input of [{}, { amount: 0 }, { amount: 1.5 }, { amount: 1, note: 'x' }]) assert.ok(act('dimm-city/damage', { before: BEFORE, input }).error, JSON.stringify(input));
	});
	test('who may run each action', () => {
		const who = Object.fromEntries(Object.entries(dimmCity.actions).map(([n, a]) => [n, a.who]));
		assert.deepEqual(who, { 'dimm-city/use': ['owner'], 'dimm-city/adjust-spend': ['owner'], 'dimm-city/spend': ['owner'], 'dimm-city/damage': ['owner', 'host'], 'dimm-city/award': ['host'], 'dimm-city/adjust': ['host'], 'dimm-city/add': ['host'], 'dimm-city/remove': ['host'], 'dimm-city/write': [] });
		// At a table opened in the browser the player writes their own sheet, and the host anyone's
		assert.deepEqual(Object.entries(dimmCity.actions).filter(([, a]) => a.browser).map(([n, a]) => [n, a.browser]), ['add', 'write', 'remove'].map((n) => [`dimm-city/${n}`, ['owner', 'host']]));
	});
	test('every action is pure: the same arguments give the same answer and change nothing they were given', () => {
		const args = { before: { ...BEFORE }, sheet: structuredClone(SHEET), ref: ref('act-3'), input: { ap: 2 } };
		const copy = structuredClone(args);
		assert.deepEqual(act('dimm-city/use', args), act('dimm-city/use', args));
		assert.deepEqual(args, copy);
	});
});

describe('award limits', () => {
	test('a result at the most is accepted, one above it is refused for each value', () => {
		const words = 'Use whole values from 0 to 999 for HP or AP, and 0 to 999999 for Dream Credits.';
		assert.deepEqual(act('dimm-city/award', { before: { hp: 990, ap: 4, dreamCredits: 3 }, input: { hp: 9 } }).result, { hp: 999, ap: 4, dreamCredits: 3 });
		assert.deepEqual(act('dimm-city/award', { before: { hp: 6, ap: 990, dreamCredits: 3 }, input: { ap: 10 } }), { error: words, status: 400 });
		assert.deepEqual(act('dimm-city/award', { before: { hp: 6, ap: 4, dreamCredits: 999_990 }, input: { dreamCredits: 9 } }).result.dreamCredits, 999_999);
		assert.deepEqual(act('dimm-city/award', { before: { hp: 6, ap: 4, dreamCredits: 999_990 }, input: { dreamCredits: 10 } }), { error: words, status: 400 });
		assert.deepEqual(act('dimm-city/award', { before: { hp: 6, ap: 4, dreamCredits: 3 }, input: { hp: 1000 } }), { error: words, status: 400 });
	});
});

describe('views', () => {
	const view = dimmCity.views.participation;
	test('each tracked value states the limits the award check uses', () => {
		assert.deepEqual(view.values.map((v) => [v.field, v.min, v.max]), [['hp', 0, 999], ['ap', 0, 999], ['dreamCredits', 0, 999_999]]);
	});
	test('are data: they survive a JSON round trip and hold no function', () => {
		assert.deepEqual(JSON.parse(JSON.stringify(dimmCity.views)), dimmCity.views);
	});
	test('every seat sees the basics of a Dimm City character, and a site\u2019s Citizen File and personal play are lists', () => {
		assert.deepEqual(view.basics, [
			{ field: 'name', label: 'Name' },
			{ field: 'pronouns', label: 'Pronouns' },
			{ field: 'species', label: 'Species' },
			{ field: 'specialties.0', label: 'Specialty' },
			{ field: 'specialties.1', label: 'Second specialty' },
			{ field: 'vibe', label: 'Vibe' }
		]);
		const list = (path) => view.lists.find((l) => l.path === path);
		assert.deepEqual(list('profile'), { title: 'Citizen File', path: 'profile', label: 'line', picture: { field: 'portrait', alt: 'alt' } });
		assert.deepEqual(list('personalPlay'), { title: 'Custom abilities and gear', path: 'personalPlay', label: 'display' });
		assert.deepEqual(['cards', 'gear', 'augs'].map((p) => list(p).label), ['display', 'display', 'display']);
		assert.equal(list('effects').label, 'text');
	});
	test('a reveal is drawn by its title, picture and a link to the full text', () => {
		assert.deepEqual(dimmCity.views.items, { 'dimm-city/reveal': { title: 'title', picture: { field: 'picture', alt: 'alt' }, link: { field: 'href', label: 'Read full text' } } });
	});
	test('an entry written by hand has the field its list is drawn by, so it is not a blank row', () => {
		const run = (input) => act('dimm-city/write', { before: BEFORE, sheet: { data: {} }, input, op: 'op-1' });
		for (const [kind, path] of [['ability', 'cards'], ['gear', 'gear'], ['aug', 'augs']]) {
			const entry = run({ kind, name: 'Thing' }).data[path][0];
			assert.equal(entry[view.lists.find((l) => l.path === path).label], 'Thing', kind);
		}
	});
	test('every action a form or a list names is one of the rule set\u2019s', () => {
		const named = [...view.values.flatMap((v) => [v.less.action, v.more.action]), ...view.forms.flatMap((f) => f.actions.map((a) => a.action)), ...view.lists.flatMap((l) => [l.actions?.use, l.remove?.action].filter(Boolean))];
		for (const name of named) assert.ok(Object.hasOwn(dimmCity.actions, name), name);
		assert.deepEqual(new Set(named), new Set(Object.keys(dimmCity.actions)), 'and every action has a way to be taken');
	});
	test('the host\u2019s forms are few, one that adds to a list stands at it, and what a label leaves open is a full sentence; nothing asks for an id or a kind word typed by hand (M19, M20)', () => {
		const host = view.forms.filter((f) => f.actions.some((a) => dimmCity.actions[a.action].who.includes('host')));
		assert.deepEqual(host.map((f) => f.label), ['Add an effect', 'Change values', 'Add a card']);
		for (const said of view.forms.flatMap((f) => [f.about, ...(f.inputs ?? []).map((i) => i.hint)])) if (said !== undefined) assert.match(said, /^[A-Z].*\.$/);
		assert.deepEqual(view.forms.filter((f) => f.list).map((f) => [f.label, f.list]), [['Add an effect', 'effects'], ['Add an ability', 'cards'], ['Add gear', 'gear'], ['Add an aug', 'augs']]);
		const add = view.forms.find((f) => f.label === 'Add a card');
		assert.deepEqual(add.inputs.map((i) => [i.name, i.kind]), [['kind', 'choice'], ['ref', 'choice']]);
		assert.equal(add.inputs[1].from, 'gifts');
		// The lists the host edits have Remove; the site's Citizen File and personal play are read-only here
		for (const l of view.lists) assert.equal(l.remove?.action, ['profile', 'personalPlay'].includes(l.path) ? undefined : 'dimm-city/remove', l.title);
	});
	test('every input of a form is a tracked value of the view, a note, a reason, an amount, a kind, a name, a reference or the card\u2019s action', () => {
		const tracked = new Set(view.values.map((v) => v.field));
		for (const f of view.forms) for (const i of f.inputs ?? []) assert.ok(['note', 'reason', 'amount', 'kind', 'name', 'ref', 'action'].includes(i.name) || tracked.has(i.name), i.name);
	});
});

test('give puts a prepared gift at the end of the sheet’s gear, under the Give’s operation id, and changes nothing else', () => {
	const gift = { id: 'lantern', name: 'Lantern', data: { name: 'Lantern', codex: 'item/lantern' } };
	const once = dimmCity.give({ data: SHEET.data, gift, entryId: 'op-1' });
	assert.deepEqual(once.data.gear, [{ name: 'Lantern', codex: 'item/lantern', entryId: 'op-1', gift: 'lantern' }]);
	assert.deepEqual(once.data.cards, SHEET.data.cards);
	const twice = dimmCity.give({ data: once.data, gift, entryId: 'op-2' });
	assert.deepEqual(twice.data.gear.map((g) => g.entryId), ['op-1', 'op-2']);
	assert.equal(SHEET.data.gear, undefined, 'pure: the sheet it was given is unchanged');
});

describe('give', () => {
	const give = (data) => dimmCity.give({ data: { gear: [] }, gift: { id: 'g', name: 'G', data }, entryId: 'op-1' });
	test('hands out gear only: an ability or an aug card is told to use Add to sheet', () => {
		assert.deepEqual(give({ abilityId: 'ab-9', name: 'Ping' }), { error: 'Use Add to sheet for ability.', status: 409 });
		assert.deepEqual(give({ cyberneticId: 4, name: 'Eye' }), { error: 'Use Add to sheet for aug.', status: 409 });
		assert.equal(give({ id: 7, name: 'Rope' }).data.gear.length, 1);
	});
});

describe('add and remove', () => {
	const GIFTS = [
		{ id: 'ab-9', name: 'Ping', data: { abilityId: 'ab-9', revision: 1, name: 'Ping', actions: [] } },
		{ id: 'ab-207', name: 'Ghost Step', data: { abilityId: 'ab-207', revision: 3, name: 'Ghost Step', actions: [] } },
		{ id: 'aug-1', name: 'Eye', data: { cyberneticId: 4, name: 'Eye' } },
		{ id: 'rope', name: 'Rope', data: { id: 7, kind: 'gear', name: 'Rope' } }
	];
	const run = (name, input, sheet = SHEET) => act(name, { before: BEFORE, sheet, input, op: 'op-1', gifts: GIFTS });

	test('are the host\u2019s alone, and ask for the prepared cards', () => {
		for (const name of ['dimm-city/add', 'dimm-city/remove']) assert.deepEqual(dimmCity.actions[name].who, ['host'], 'where a site sends the sheets');
		assert.equal(dimmCity.actions['dimm-city/add'].gifts, true);
	});
	test('an ability, an aug and a piece of gear go on as a Give puts them, values unchanged', () => {
		const ability = run('dimm-city/add', { kind: 'ability', ref: 'ab-9' });
		assert.deepEqual(ability.result, BEFORE);
		assert.deepEqual(ability.data.cards.at(-1), { ...GIFTS[0].data, entryId: 'op-1', gift: 'ab-9' });
		assert.equal(ability.data.cards.length, 2);
		assert.deepEqual(run('dimm-city/add', { kind: 'aug', ref: 'aug-1' }).data.augs, [{ cyberneticId: 4, name: 'Eye', entryId: 'op-1', gift: 'aug-1' }]);
		assert.equal(run('dimm-city/add', { kind: 'gear', ref: 'aug-1' }).status, 409, 'gear is handed out with Give');
		assert.equal(SHEET.data.cards.length, 1, 'the sheet it was given is not touched');
	});
	test('a prepared card must be of the kind chosen: an ability card is no aug, an aug card no ability, gear neither', () => {
		const wrong = 'Choose the matching kind of prepared card.';
		for (const [kind, ref] of [['aug', 'ab-9'], ['ability', 'aug-1'], ['aug', 'rope'], ['ability', 'rope']]) {
			assert.deepEqual(run('dimm-city/add', { kind, ref }), { error: wrong, status: 409 }, `${kind} ${ref}`);
		}
		assert.ok(run('dimm-city/add', { kind: 'ability', ref: 'ab-9' }).data, 'the matching kind goes on');
		assert.equal(run('dimm-city/add', { kind: 'effect', ref: 'ab-9' }).data.effects[0].text, 'ab-9', 'an effect names no card');
	});
	test('the owner is told what was added or taken off, by the entry\u2019s name (M18)', () => {
		assert.equal(run('dimm-city/add', { kind: 'ability', ref: 'ab-9' }).notice, 'Ability added: Ping.');
		assert.equal(run('dimm-city/add', { kind: 'effect', ref: 'Bleeding' }).notice, 'Effect added: Bleeding.');
		assert.equal(run('dimm-city/remove', { kind: 'ability', ref: 'ab-207' }).notice, 'Ability removed: Ghost Step.');
	});
	test('an effect is plain text', () => {
		assert.deepEqual(run('dimm-city/add', { kind: 'effect', ref: 'Bleeding' }).data.effects, [{ text: 'Bleeding', entryId: 'op-1' }]);
	});
	test('an unknown card, an ability the sheet has, a kind it does not know and extra input are refused', () => {
		assert.equal(run('dimm-city/add', { kind: 'aug', ref: 'nope' }).status, 404);
		assert.equal(run('dimm-city/add', { kind: 'ability', ref: 'ab-207' }).status, 409);
		for (const input of [{ kind: 'spell', ref: 'x' }, { kind: 'aug' }, { kind: 'aug', ref: ' ' }, { kind: 'aug', ref: 'aug-1', note: 'x' }, null]) assert.ok(run('dimm-city/add', input).error, JSON.stringify(input));
		assert.ok(run('dimm-city/add', { kind: 'aug', ref: 'aug-1' }, null).error, 'no sheet');
	});
	test('an ability, gear and an aug are written by hand; the ability is used at its cost, and each is taken off again', () => {
		const written = run('dimm-city/write', { kind: 'ability', name: ' Veil ', cost: { ap: 2 } }, { data: {} });
		assert.deepEqual(written, { result: BEFORE, data: { cards: [{ abilityId: 'op-1', revision: 1, name: 'Veil', display: 'Veil', actions: [{ actionId: 'use', label: 'Veil', cost: { ap: 2 } }] }] }, notice: 'Ability added: Veil.' });
		assert.deepEqual(act('dimm-city/use', { before: BEFORE, sheet: written, ref: { abilityId: 'op-1', revision: 1, actionId: 'use' } }).result, { ...BEFORE, ap: 2 });
		assert.deepEqual(run('dimm-city/write', { kind: 'ability', name: 'Listen' }).data.cards[1].actions[0].cost, {}, 'without a cost it takes nothing');
		assert.deepEqual(run('dimm-city/write', { kind: 'gear', name: 'Rope' }).data.gear, [{ id: 'op-1', name: 'Rope', display: 'Rope' }]);
		const augs = run('dimm-city/write', { kind: 'aug', name: 'Eye' }).data;
		assert.deepEqual(augs.augs, [{ id: 'op-1', name: 'Eye', display: 'Eye' }]);
		assert.deepEqual(run('dimm-city/remove', { kind: 'aug', ref: 'op-1' }, { ...SHEET, data: augs }).data.augs, []);
		assert.equal(run('dimm-city/write', { kind: 'gear', name: ' ' }).field, 'name');
		assert.equal(run('dimm-city/write', { kind: 'ability', name: 'Veil', cost: { ap: -1 } }).field, 'cost.ap');
		for (const input of [null, { kind: 'effect', name: 'x' }, { kind: 'gear', name: 'x', cost: { ap: 1 } }, { kind: 'ability', name: 'x', cost: { xp: 1 } }, { kind: 'gear', name: 'x', note: 'y' }]) assert.ok(run('dimm-city/write', input).error, JSON.stringify(input));
	});
	test('remove takes one entry by the card\u2019s reference, an effect by its text', () => {
		assert.deepEqual(run('dimm-city/remove', { kind: 'ability', ref: 'ab-207' }).data.cards, []);
		const sheet = { ...SHEET, data: { ...SHEET.data, augs: [{ id: 'a1', name: 'Eye' }], gear: [{ name: 'Lamp', gift: 'g' }, { name: 'Lamp', gift: 'g' }], effects: [{ text: 'Bleeding' }] } };
		assert.deepEqual(run('dimm-city/remove', { kind: 'aug', ref: 'a1' }, sheet).data.augs, []);
		assert.equal(run('dimm-city/remove', { kind: 'gear', ref: 'g' }, sheet).data.gear.length, 1, 'one of two');
		assert.deepEqual(run('dimm-city/remove', { kind: 'effect', ref: 'Bleeding' }, sheet).data.effects, []);
		assert.equal(run('dimm-city/remove', { kind: 'aug', ref: 'zzz' }, sheet).status, 404);
		assert.equal(run('dimm-city/remove', { kind: 'effect', ref: 'bleeding' }, sheet).status, 404);
	});
});
