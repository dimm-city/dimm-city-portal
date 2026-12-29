// Whether fog hides a place: what a token given to a player is placed by.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hiddenAt } from '../../../src/lib/components/editor/fogAt.js';

const stroke = (op, width, ...points) => ({ op, width, points });

test('a place is hidden by the last fog that reaches it, and shown where the host revealed it', () => {
	assert.equal(hiddenAt([], 0, 0), false);
	assert.equal(hiddenAt([{ op: 'cover' }], 0, 0), true);
	const revealed = [{ op: 'cover' }, stroke('erase', 20, [0, 0], [100, 0])];
	assert.equal(hiddenAt(revealed, 50, 9), false, 'inside the stroke, between its points');
	assert.equal(hiddenAt(revealed, 50, 11), true, 'beside it');
	assert.equal(hiddenAt([...revealed, stroke('paint', 10, [50, 0])], 50, 0), true, 'hidden again');
	assert.equal(hiddenAt([...revealed, { op: 'cover' }], 50, 0), true, 'covered again');
});
