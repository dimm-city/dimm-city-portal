import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LADDER, isCheck, judgeKept, describeKept, dimmCityDice as rules } from '../../../src/lib/server/dimmCityDice.js';

const PLAIN = '1d20{success}';
const LUCID = '2d20{success}{l}';
const SURREAL = '2d20{success}{s}';
const player = { host: false };
const host = { host: true };

test('the ruleset has the interface the hub needs', () => {
	assert.equal(rules.id, 'dimm-city');
	for (const fn of ['resolve', 'read', 'after', 'label']) assert.equal(typeof rules[fn], 'function', fn);
});

test('the ladder has the five outcomes, with their names and ranges', () => {
	assert.deepEqual(
		LADDER.map((s) => [s.name, s.min, s.max]),
		[
			['Triumph', 20, 20],
			['Success', 11, 19],
			['Hard Choice', 6, 10],
			['Failure', 2, 5],
			['Catastrophe', 1, 1]
		]
	);
});

test('every ladder boundary lands in the right outcome, with its description', () => {
	const expected = {
		20: ['Triumph', 'Best-case outcome, extra impact'],
		19: ['Success', 'You do it'],
		11: ['Success', 'You do it'],
		10: ['Hard Choice', 'You succeed, but it costs you'],
		6: ['Hard Choice', 'You succeed, but it costs you'],
		5: ['Failure', "You don't get what you wanted"],
		2: ['Failure', "You don't get what you wanted"],
		1: ['Catastrophe', 'It goes bad, and then worse']
	};
	for (const [die, [name, text]] of Object.entries(expected)) {
		assert.equal(judgeKept(Number(die)), name, `die ${die}`);
		assert.equal(describeKept(Number(die)), text, `die ${die}`);
		const summary = rules.read(`${PLAIN}@${die}`);
		assert.equal(summary.outcome, name);
		assert.equal(summary.description, text);
	}
	for (const out of [0, 21, -1, NaN]) {
		assert.equal(judgeKept(out), '');
		assert.equal(describeKept(out), '');
	}
});

test('only 1d20{success}, or 2d20{success} with {l} or {s}, is a check', () => {
	for (const yes of [PLAIN, LUCID, SURREAL, '1D20{SUCCESS}']) assert.ok(isCheck(yes), yes);
	for (const no of ['2d20{success}', '1d20{success}{l}', '1d20{success}{s}', '3d6{success}', '2d10{success}', '2d20{success}{l}{s}', '1d20', '2d20{l}', '', null, 7]) {
		assert.ok(!isCheck(no), String(no));
	}
});

test('read: Lucid keeps the higher die and Surreal the lower; names have no braces', () => {
	assert.deepEqual(rules.read(`${LUCID}@4,17`), { name: 'Lucid', dice: [4, 17], kept: 17, picked: true, outcome: 'Success', description: 'You do it' });
	assert.deepEqual(rules.read(`${SURREAL}@4,17`), { name: 'Surreal', dice: [4, 17], kept: 4, picked: true, outcome: 'Failure', description: "You don't get what you wanted" });
	assert.equal(rules.read(`${LUCID}@20,1`).outcome, 'Triumph');
	assert.equal(rules.read(`${SURREAL}@20,1`).outcome, 'Catastrophe');
	assert.equal(rules.read(`${PLAIN}@12`).name, '1d20');
});

test('read: a roll that is not a check has no outcome and is read by its dice', () => {
	assert.deepEqual(rules.read('2d20@13,3'), { name: '2d20', dice: [13, 3], kept: 16, picked: false, outcome: '', description: '' });
	assert.equal(rules.read('2d20{l}@13,3').kept, 13);
	assert.equal(rules.read('2d20{s}@13,3').kept, 3);
	assert.equal(rules.read('4d6@1,2,3,4').kept, 10);
	for (const [result, kept, name] of [
		['2d20{success}@8,12', 20, '2d20'],
		['2d10{success}@10,10', 20, '2d10'],
		['3d6{success}@6,6,6', 18, '3d6'],
		['1d20{success}{l}@20', 20, '1d20'],
		['1d20{success}{s}@1', 1, '1d20'],
		['2d20{l}@13,3', 13, '2d20']
	]) {
		const summary = rules.read(result);
		assert.equal(summary.outcome, '', result);
		assert.equal(summary.description, '', result);
		assert.equal(summary.kept, kept, result);
		assert.equal(summary.name, name, result);
		assert.ok(!/[{}]/.test(summary.name));
	}
});

test('the resolve matrix', () => {
	const cancel = 'Lucid and Surreal cancel';
	const cases = [
		// asked, state, expression, note
		[PLAIN, '', PLAIN, undefined],
		[LUCID, '', LUCID, undefined],
		[SURREAL, '', SURREAL, undefined],
		[PLAIN, 'lucid', LUCID, 'Lucid carried over'],
		[PLAIN, 'surreal', SURREAL, 'Surreal carried over'],
		[LUCID, 'lucid', LUCID, undefined],
		[SURREAL, 'surreal', SURREAL, undefined],
		[LUCID, 'surreal', PLAIN, cancel],
		[SURREAL, 'lucid', PLAIN, cancel]
	];
	for (const [asked, state, expression, note] of cases) {
		const got = rules.resolve(asked, state, player);
		assert.equal(got.expression, expression, `${asked} with ${state || 'nothing'}`);
		assert.equal(got.note, note, `${asked} with ${state || 'nothing'}`);
	}
});

test('expressions that are not standard checks are rolled as asked', () => {
	for (const expression of ['2d20', '1d20', '4d6', '2d20{l}', '3d6{success}', '1d20{success}{l}', '2d20{success}{l}{s}', 'nonsense']) {
		for (const state of ['', 'lucid', 'surreal']) {
			assert.deepEqual(rules.resolve(expression, state, player), { expression }, `${expression} / ${state}`);
		}
	}
});

test('the host is exempt: rolled as asked, and no state', () => {
	for (const state of ['', 'lucid', 'surreal']) {
		for (const asked of [PLAIN, LUCID, SURREAL]) assert.deepEqual(rules.resolve(asked, state, host), { expression: asked });
	}
	for (const kept of [20, 1, 9]) assert.equal(rules.after(rules.read(`${PLAIN}@${kept}`), 'lucid', host), '');
});

test('after: a kept 20 makes Lucid, a kept 1 Surreal, any other check clears, a non-check changes nothing', () => {
	const afterRoll = (result, state = '') => rules.after(rules.read(result), state, player);
	assert.equal(afterRoll(`${PLAIN}@20`), 'lucid');
	assert.equal(afterRoll(`${PLAIN}@1`), 'surreal');
	assert.equal(afterRoll(`${PLAIN}@12`), '');
	assert.equal(afterRoll(`${LUCID}@20,3`), 'lucid', 'a kept 20 on a Lucid roll starts another');
	assert.equal(afterRoll(`${SURREAL}@20,1`), 'surreal');
	assert.equal(afterRoll(`${LUCID}@1,1`), 'surreal', 'a kept 1 on a Lucid roll flips');
	assert.equal(afterRoll(`${LUCID}@5,9`, 'lucid'), '', 'used up');
	for (const state of ['', 'lucid', 'surreal']) {
		for (const result of ['2d20@20,20', '3d6{success}@1,1,1', '1d20@20', '1d6@1', '1d20{success}{l}@20']) {
			assert.equal(afterRoll(result, state), state, `${result} with ${state}`);
		}
	}
});

test('label names a pending state and is empty otherwise', () => {
	assert.equal(rules.label('lucid'), 'Lucid');
	assert.equal(rules.label('surreal'), 'Surreal');
	for (const none of ['', undefined, null, 5, {}, 'other']) assert.equal(rules.label(none), '');
});

test('garbage input does not throw', () => {
	for (const bad of [undefined, null, 42, {}, [], '', '@', '@@@', 'd@x,y', '1d20{success}@', '1d20{success}@a,b']) {
		assert.doesNotThrow(() => rules.read(bad));
		assert.doesNotThrow(() => rules.resolve(bad, 'lucid', player));
		assert.doesNotThrow(() => rules.after(rules.read(bad), 'lucid', player));
	}
	assert.doesNotThrow(() => rules.after(undefined, 'lucid', player));
	assert.doesNotThrow(() => rules.after(null, null, undefined));
	assert.equal(rules.resolve(PLAIN, { a: 1 }, player).expression, PLAIN);
});

test('read: picked says whether kept is one of the dice', () => {
	assert.equal(rules.read(`${PLAIN}@12`).picked, true);
	assert.equal(rules.read(`${LUCID}@4,17`).picked, true);
	assert.equal(rules.read(`${SURREAL}@4,17`).picked, true);
	assert.equal(rules.read('1d6@3').picked, true);
	assert.equal(rules.read('2d20@4,17').picked, false);
	assert.equal(rules.read('2d20{l}@4,17').picked, true);
	assert.equal(rules.read('2d20{s}@4,17').picked, true);
	assert.equal(rules.read('2d20{success}@4,17').picked, false);
	assert.equal(rules.read('3d6@1,2,3').picked, false);
	assert.equal(rules.read('1d20{success}{l}@20').picked, true);
	assert.equal(rules.read('garbage').picked, false);
});

test('read: {l} and {s} together cancel, so nothing is picked and the dice add up', () => {
	// not a check ({success} with both modifiers): the dice just add up
	assert.deepEqual(rules.read('2d20{success}{l}{s}@1,20'), { name: '2d20', dice: [1, 20], kept: 21, picked: false, outcome: '', description: '' });
	assert.deepEqual(rules.read('2d20{success}{s}{l}@7,3'), { name: '2d20', dice: [7, 3], kept: 10, picked: false, outcome: '', description: '' });
	// the same without {success}
	assert.deepEqual(rules.read('2d20{l}{s}@1,20'), { name: '2d20', dice: [1, 20], kept: 21, picked: false, outcome: '', description: '' });
	// a `{success}` roll that is not a check is never read by {l} or {s}, even one of them with two dice
	assert.equal(rules.read('2d10{success}{l}@3,9').kept, 12);
	assert.equal(rules.read('2d10{success}{s}@3,9').picked, false);
});
