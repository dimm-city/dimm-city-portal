import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	LADDER,
	judgeKept,
	describeKept,
	summarizeRoll,
	pendingState,
	pendingFor,
	remember,
	buildMemory,
	isCheck,
	resolveExpression,
	rollName,
	rollLine,
	nextAfter
} from '../../src/lib/components/dimmCityRules.js';

/** A hub roll as the roll list holds it: newest first when put in an array. */
const roll = (playerId, result) => ({ playerId, result });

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

test('every ladder boundary lands in the right outcome', () => {
	const expected = {
		1: 'Catastrophe',
		2: 'Failure',
		5: 'Failure',
		6: 'Hard Choice',
		10: 'Hard Choice',
		11: 'Success',
		19: 'Success',
		20: 'Triumph'
	};
	for (const [die, name] of Object.entries(expected)) {
		assert.equal(judgeKept(Number(die)), name, `die ${die}`);
		assert.equal(summarizeRoll(`1d20{success}@${die}`).outcome, name, `roll ${die}`);
	}
	assert.equal(judgeKept(0), '');
	assert.equal(judgeKept(21), '');
});

test('the old outcome names are gone', () => {
	const names = [20, 15, 8, 3, 1].map((d) => summarizeRoll(`1d20{success}@${d}`).outcome);
	for (const old of ['lucid success', 'success', 'success with cost', 'failure', 'surreal failure']) {
		assert.ok(!names.includes(old), old);
	}
});

test('Lucid keeps the higher die and Surreal the lower', () => {
	const lucid = summarizeRoll('2d20{success}{l}@4,17');
	assert.deepEqual([lucid.dice, lucid.kept, lucid.mode, lucid.outcome], [[4, 17], 17, 'lucid', 'Success']);
	const surreal = summarizeRoll('2d20{success}{s}@4,17');
	assert.deepEqual([surreal.dice, surreal.kept, surreal.mode, surreal.outcome], [[4, 17], 4, 'surreal', 'Failure']);
	assert.equal(summarizeRoll('2d20{success}{l}@20,1').outcome, 'Triumph');
	assert.equal(summarizeRoll('2d20{success}{s}@20,1').outcome, 'Catastrophe');
});

test('a roll that is not a check has no outcome and keeps its old reading', () => {
	assert.deepEqual(summarizeRoll('2d20@13,3'), { expression: '2d20', dice: [13, 3], kept: 16, mode: '', check: false, outcome: '', description: '' });
	assert.equal(summarizeRoll('2d20{l}@13,3').kept, 13);
	assert.equal(summarizeRoll('2d20{s}@13,3').kept, 3);
	assert.equal(summarizeRoll('2d20{s}@13,3').outcome, '');
	assert.equal(summarizeRoll('4d6@1,2,3,4').kept, 10);
});

test('pending state: a kept 20 means Lucid, a kept 1 means Surreal, anything else nothing', () => {
	assert.equal(pendingState([roll('a', '1d20{success}@20')], 'a'), 'lucid');
	assert.equal(pendingState([roll('a', '1d20{success}@1')], 'a'), 'surreal');
	assert.equal(pendingState([roll('a', '1d20{success}@12')], 'a'), '');
	assert.equal(pendingState([roll('a', '2d20{success}{l}@20,3')], 'a'), 'lucid');
	assert.equal(pendingState([roll('a', '2d20{success}{s}@20,1')], 'a'), 'surreal');
});

test('pending state uses only the most recent check by that player', () => {
	const rolls = [roll('a', '1d20{success}@9'), roll('a', '1d20{success}@20')]; // newest first
	assert.equal(pendingState(rolls, 'a'), '', 'the later ordinary check used it up');
	assert.equal(pendingState([...rolls].reverse(), 'a'), 'lucid');
});

test('pending state ignores other players', () => {
	const rolls = [roll('b', '1d20{success}@20'), roll('c', '1d20{success}@1')];
	assert.equal(pendingState(rolls, 'a'), '');
	assert.equal(pendingState(rolls, 'b'), 'lucid');
	assert.equal(pendingState(rolls, 'c'), 'surreal');
	assert.equal(pendingState([roll('b', '1d20{success}@20'), roll('a', '1d20{success}@7')], 'a'), '');
});

test('rolls that are not checks neither set nor use up the state', () => {
	assert.equal(pendingState([roll('a', '2d20@20,20')], 'a'), '');
	assert.equal(pendingState([roll('a', '2d20@3,4'), roll('a', '1d20{success}@20')], 'a'), 'lucid');
	assert.equal(pendingState([roll('a', '1d20{success}@20'), roll('a', '1d6@2')], 'a'), 'lucid');
});

test('a consumed state is gone, and a kept 20 on a Lucid roll starts another', () => {
	const used = [roll('a', '2d20{success}{l}@5,9'), roll('a', '1d20{success}@20')];
	assert.equal(pendingState(used, 'a'), '');
	const again = [roll('a', '2d20{success}{l}@20,9'), roll('a', '1d20{success}@20')];
	assert.equal(pendingState(again, 'a'), 'lucid');
	const flipped = [roll('a', '2d20{success}{l}@1,1'), roll('a', '1d20{success}@20')];
	assert.equal(pendingState(flipped, 'a'), 'surreal');
});

test('the resolve matrix', () => {
	const plain = '1d20{success}';
	const lucid = '2d20{success}{l}';
	const surreal = '2d20{success}{s}';
	const cases = [
		// asked, pending, sent
		[plain, '', plain],
		[lucid, '', lucid],
		[surreal, '', surreal],
		[plain, 'lucid', lucid],
		[plain, 'surreal', surreal],
		[lucid, 'lucid', lucid],
		[surreal, 'surreal', surreal],
		[lucid, 'surreal', plain],
		[surreal, 'lucid', plain]
	];
	for (const [asked, pending, sent] of cases) {
		assert.equal(resolveExpression(asked, pending), sent, `${asked} with ${pending || 'nothing'}`);
	}
});

test('expressions that are not standard checks are sent untouched', () => {
	for (const expression of ['2d20', '1d20', '4d6', '2d20{l}', '3d6{success}', '1d20{success}{l}', '2d20{success}{l}{s}', 'nonsense']) {
		for (const pending of ['', 'lucid', 'surreal']) {
			assert.equal(resolveExpression(expression, pending), expression, `${expression} / ${pending}`);
		}
	}
});

test('garbage input does not throw', () => {
	for (const bad of [undefined, null, 42, {}, [], '', '@', '@@@', 'd@x,y', '1d20{success}@', '1d20{success}@a,b']) {
		assert.doesNotThrow(() => summarizeRoll(bad));
		assert.doesNotThrow(() => resolveExpression(bad, 'lucid'));
		assert.doesNotThrow(() => rollName(bad));
	}
	for (const bad of [undefined, null, 'x', 7, [null, undefined, 5, {}], [{ playerId: 'a' }]]) {
		assert.doesNotThrow(() => pendingState(bad, 'a'));
		assert.equal(pendingState(bad, 'a'), '');
	}
	assert.equal(pendingState([roll('a', '1d20{success}@20')], undefined), '');
	assert.equal(nextAfter(summarizeRoll(undefined)), '');
});

test('people see check names, not braces', () => {
	assert.equal(rollName('1d20{success}'), '1d20');
	assert.equal(rollName('2d20{success}{l}'), 'Lucid');
	assert.equal(rollName('2d20{success}{s}'), 'Surreal');
	assert.equal(rollName('2d20'), '2d20');
	assert.equal(rollName('2d20{l}'), '2d20 Lucid');
	const line = rollLine('Ari', '2d20{success}{l}', summarizeRoll('2d20{success}{l}@16,4'));
	assert.equal(line, 'Ari rolled Lucid: Success (16), kept 16 of 16, 4. You do it.');
	assert.ok(!/[{}]/.test(line));
	assert.equal(rollLine('Bo', '1d20{success}', summarizeRoll('1d20{success}@3')), 'Bo rolled 1d20: Failure (3). You don\'t get what you wanted.');
	assert.equal(rollLine('Bo', '2d20', summarizeRoll('2d20@13,3')), 'Bo rolled 2d20: (16), from 13, 3');
});

test('only 1d20{success}, or 2d20{success} with {l} or {s}, is a check', () => {
	for (const yes of ['1d20{success}', '2d20{success}{l}', '2d20{success}{s}', '1D20{SUCCESS}']) assert.ok(isCheck(yes), yes);
	for (const no of ['2d20{success}', '1d20{success}{l}', '1d20{success}{s}', '3d6{success}', '2d10{success}', '2d20{success}{l}{s}', '1d20', '2d20{l}', '', null, 7]) {
		assert.ok(!isCheck(no), String(no));
	}
});

test('a {success} roll that is not a check is read by its dice: no outcome, no carry-over', () => {
	const cases = [
		['2d20{success}@8,12', 20],
		['2d10{success}@10,10', 20],
		['3d6{success}@6,6,6', 18],
		['2d20{success}@1,1', 2],
		['1d20{success}{l}@20', 20],
		['1d20{success}{s}@1', 1]
	];
	for (const [result, kept] of cases) {
		const summary = summarizeRoll(result);
		assert.equal(summary.check, false, result);
		assert.equal(summary.outcome, '', result);
		assert.equal(summary.kept, kept, result);
		assert.equal(summary.mode, '', result);
		assert.equal(nextAfter(summary, 'a'), '', result);
		assert.equal(pendingState([roll('a', result)], 'a'), '', result);
	}
	// and it neither uses up nor replaces a pending state
	assert.equal(pendingState([roll('a', '3d6{success}@1,1,1'), roll('a', '1d20{success}@20')], 'a'), 'lucid');
	assert.equal(rollName('1d20{success}{l}'), '1d20', 'one die is not called Lucid');
	assert.equal(rollName('2d20{success}'), '2d20');
	assert.equal(rollLine('Ari', '2d20{success}', summarizeRoll('2d20{success}@8,12')), 'Ari rolled 2d20: (20), from 8, 12');
});

test('the host has no carry-over', () => {
	const twenty = summarizeRoll('1d20{success}@20');
	assert.equal(nextAfter(twenty, 'p', 'h'), 'lucid');
	assert.equal(nextAfter(twenty, 'h', 'h'), '');
	assert.equal(pendingState([roll('h', '1d20{success}@20')], 'h', 'h'), '');
	assert.equal(pendingState([roll('h', '1d20{success}@1')], 'h', 'h'), '');
	assert.equal(pendingState([roll('p', '1d20{success}@20')], 'p', 'h'), 'lucid');
	assert.deepEqual(remember({}, roll('h', '1d20{success}@20'), 'h'), {});
	assert.equal(pendingFor({ h: { mode: 'lucid', seq: 1 } }, 'h', 'h'), '');
});

test('the memory keeps each player\'s last check however many rolls follow', () => {
	let memory = remember({}, roll('a', '1d20{success}@20'), 'h');
	for (let i = 0; i < 60; i++) memory = remember(memory, roll('b', '1d20{success}@9'), 'h');
	assert.equal(pendingFor(memory, 'a', 'h'), 'lucid');
	assert.equal(pendingFor(memory, 'b', 'h'), '');
	memory = remember(memory, roll('a', '2d20{success}{l}@4,5'), 'h');
	assert.equal(pendingFor(memory, 'a', 'h'), '', 'used up');
	// seeding from a list keeps what is already known about players who are not in it
	const seeded = buildMemory([roll('b', '1d20{success}@1')], 'h', { a: { mode: 'lucid', seq: 1 } });
	assert.equal(pendingFor(seeded, 'a', 'h'), 'lucid');
	assert.equal(pendingFor(seeded, 'b', 'h'), 'surreal');
});

test('a natural 20 or 1 adds the next-roll note to the one line', () => {
	assert.equal(rollLine('Ari', '1d20{success}', summarizeRoll('1d20{success}@1'), 'surreal'), 'Ari rolled 1d20: Catastrophe (1). It goes bad, and then worse. Next roll is Surreal.');
	assert.equal(rollLine('Ari', '1d20{success}', summarizeRoll('1d20{success}@20'), 'lucid'), 'Ari rolled 1d20: Triumph (20). Best-case outcome, extra impact. Next roll is Lucid.');
	assert.equal(rollLine('Ari', '1d20{success}', summarizeRoll('1d20{success}@7')), 'Ari rolled 1d20: Hard Choice (7). You succeed, but it costs you.');
});

test('the memory follows hub order, not the order rolls are revealed in', () => {
	const first = { playerId: 'a', result: '1d20{success}@1', seq: 1 };
	const second = { playerId: 'a', result: '1d20{success}@9', seq: 2 };
	// the later roll is revealed first; the earlier one, revealed afterwards, must not win
	let memory = remember({}, second, 'h');
	memory = remember(memory, first, 'h');
	assert.equal(pendingFor(memory, 'a', 'h'), '');
	// the other way round: revealed in hub order
	memory = remember(remember({}, first, 'h'), second, 'h');
	assert.equal(pendingFor(memory, 'a', 'h'), '');
	const reverse = remember(remember({}, { ...second, result: '1d20{success}@1' }, 'h'), { ...first, result: '1d20{success}@9' }, 'h');
	assert.equal(pendingFor(reverse, 'a', 'h'), 'surreal', 'the later roll (a 1) stays, the earlier 9 does not clear it');
	// a roll with an equal or lower seq never replaces
	assert.equal(pendingFor(remember(memory, { ...second, result: '1d20{success}@20' }, 'h'), 'a', 'h'), '');
	// a later non-check changes nothing, a later check does
	assert.equal(pendingFor(remember(reverse, { playerId: 'a', result: '2d20@3,3', seq: 3 }, 'h'), 'a', 'h'), 'surreal');
	assert.equal(pendingFor(remember(reverse, { playerId: 'a', result: '1d20{success}@7', seq: 3 }, 'h'), 'a', 'h'), '');
});

test('every ladder step has its description, and only checks show one', () => {
	const expected = {
		20: 'Best-case outcome, extra impact',
		19: 'You do it',
		11: 'You do it',
		10: 'You succeed, but it costs you',
		6: 'You succeed, but it costs you',
		5: "You don't get what you wanted",
		2: "You don't get what you wanted",
		1: 'It goes bad, and then worse'
	};
	for (const [die, text] of Object.entries(expected)) {
		assert.equal(describeKept(Number(die)), text, `die ${die}`);
		assert.equal(summarizeRoll(`1d20{success}@${die}`).description, text, `roll ${die}`);
	}
	assert.equal(describeKept(0), '');
	for (const nonCheck of ['2d20@13,3', '3d6{success}@6,6,6', '1d6@6', '2d20{l}@20,1']) {
		assert.equal(summarizeRoll(nonCheck).description, '', nonCheck);
		assert.ok(!/\.\s/.test(rollLine('Bo', nonCheck.split('@')[0], summarizeRoll(nonCheck))), nonCheck);
	}
	assert.equal(rollLine('Bo', '3d6', summarizeRoll('3d6@2,3,4')), 'Bo rolled 3d6: (9), from 2, 3, 4');
});
