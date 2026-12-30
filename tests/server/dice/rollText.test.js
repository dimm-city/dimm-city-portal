// A roll in words and as the 3D dice throw it (src/lib/components/rolls.js): a modifier is added to the total and said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rollParts, rollText, thrown } from '../../../src/lib/components/rolls.js';

test('a roll with a modifier says it and adds it to the total (M28)', () => {
	const said = (roll) => rollText(rollParts({ playerName: 'Morgan', ...roll }));
	assert.equal(said({ expression: '2d6+3', result: '2d6@4,5', modifier: 3 }), 'Morgan rolled 2d6+3: (4 + 5) + 3 = 12.');
	assert.equal(said({ expression: '1d20-1', result: '1d20@13', modifier: -1 }), 'Morgan rolled 1d20-1: 13 - 1 = 12.');
	assert.equal(said({ expression: '2d20', result: '2d20@4,13' }), 'Morgan rolled 2d20: 4 + 13 = 17.');
	assert.equal(said({ expression: '1d20', result: '1d20@13' }), 'Morgan rolled 1d20: 13.');
});

test('a hundred-sided roll is thrown as the die that counts tens and a d10 for the ones, and shows the number rolled', () => {
	assert.equal(thrown('1d100@57'), '1d100+1d10@50,7');
	assert.equal(thrown('1d100@7'), '1d100+1d10@0,7');
	assert.equal(thrown('1d100@40'), '1d100+1d10@40,0');
	assert.equal(thrown('1d100@100'), '1d100+1d10@0,0', '00 and 0 are 100');
	assert.equal(thrown('2d100@57,100'), '2d100+2d10@50,0,7,0');
	for (const other of ['1d20@13', '2d6@4,5', '1d10@10']) assert.equal(thrown(other), other);
});
