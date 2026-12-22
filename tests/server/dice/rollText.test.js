// The one line a roll is told in (src/lib/components/rolls.js): a modifier is added to the total and said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rollParts, rollText } from '../../../src/lib/components/rolls.js';

test('a roll with a modifier says it and adds it to the total (M28)', () => {
	const said = (roll) => rollText(rollParts({ playerName: 'Morgan', ...roll }));
	assert.equal(said({ expression: '2d6+3', result: '2d6@4,5', modifier: 3 }), 'Morgan rolled 2d6+3: 4 + 5 + 3 = 12.');
	assert.equal(said({ expression: '1d20-1', result: '1d20@13', modifier: -1 }), 'Morgan rolled 1d20-1: 13 - 1 = 12.');
	assert.equal(said({ expression: '2d20', result: '2d20@4,13' }), 'Morgan rolled 2d20: 4 + 13 = 17.');
	assert.equal(said({ expression: '1d20', result: '1d20@13' }), 'Morgan rolled 1d20: 13.');
});
