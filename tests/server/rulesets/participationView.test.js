import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeInWords, entriesAt, offeredOf, optionsOf, sheetHref } from '../../../src/lib/components/participationView.js';

test('a sheet link is a web address or a path of this site, and nothing a browser would read another way', () => {
	for (const ok of ['https://dimm.city/characters/7', 'http://example.test/a?b=c#d', 'HTTPS://dimm.city/x', '/characters/7', '/']) assert.equal(sheetHref(ok), ok);
	for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', '\u0001javascript:alert(1)', 'data:text/html,x', '//evil.test', '/\\evil.test', '\\\\evil.test', '/\t/evil.test', '/\n/evil.test', 'https:/\\evil.test', 'https:///evil.test', 'https://', 'characters/7', '', 7, null, {}, `/${'a'.repeat(2000)}`]) {
		assert.equal(sheetHref(bad), '', JSON.stringify(bad));
	}
});

test('a list of a copy is its plain objects, at an own path; anything else is left out', () => {
	assert.deepEqual(entriesAt({ cards: [{ a: 1 }, null, 'x', 3, [], { b: 2 }] }, 'cards'), [{ a: 1 }, { b: 2 }]);
	assert.deepEqual(entriesAt({ cards: 'no' }, 'cards'), []);
	assert.deepEqual(entriesAt(null, 'cards'), []);
	assert.deepEqual(entriesAt({}, '__proto__'), []);
	assert.deepEqual(entriesAt({ a: { b: [{ c: 1 }] } }, 'a.b'), [{ c: 1 }]);
});

test('a gifts choice with `match` offers the gifts whose data has the field the other input\u2019s value names, with the rule set\u2019s words for none', () => {
	const gifts = [
		{ id: 'ping', name: 'Ping', data: { abilityId: 'ab-9' } },
		{ id: 'eye', name: 'Eye', data: { cyberneticId: 4 } },
		{ id: 'rope', name: 'Rope', data: { kind: 'gear' } }
	];
	const when = { ability: { has: 'abilityId', none: 'No prepared ability cards.' }, aug: { has: 'cyberneticId', none: 'No prepared aug cards.' } };
	const input = { name: 'ref', label: 'Card', kind: 'choice', from: 'gifts', match: { input: 'kind', when } };
	const options = optionsOf(input, { gifts });
	assert.deepEqual(offeredOf(input, options, gifts, 'ability'), { options: [{ value: 'ping', label: 'Ping' }], none: 'No prepared ability cards.' });
	assert.deepEqual(offeredOf(input, options, gifts, 'aug'), { options: [{ value: 'eye', label: 'Eye' }], none: 'No prepared aug cards.' });
	const rope = gifts.slice(2);
	assert.deepEqual(offeredOf(input, optionsOf(input, { gifts: rope }), rope, 'ability'), { options: [], none: 'No prepared ability cards.' });
	const plain = { name: 'ref', label: 'Card', kind: 'choice', from: 'gifts' };
	assert.deepEqual(offeredOf(plain, options, gifts, ''), { options, none: '' }, 'without match, every gift');
});

test('what an action changed is said in words: what was lost, then what was gained, by the view\u2019s labels', () => {
	const values = [{ field: 'hp', label: 'HP' }, { field: 'ap', label: 'AP' }, { field: 'xp', label: 'XP' }];
	const said = (after) => changeInWords('Rook', values, { hp: 6, ap: 4, xp: 1 }, { hp: 6, ap: 4, xp: 1, ...after });
	assert.equal(said({ hp: 3 }), 'Rook lost 3 HP.');
	assert.equal(said({ xp: 3, hp: 4, ap: 1 }), 'Rook lost 2 HP and 3 AP and gained 2 XP.');
	assert.equal(said({}), 'Rook\u2019s sheet is updated.', 'the values are as they were: it was the sheet');
});
