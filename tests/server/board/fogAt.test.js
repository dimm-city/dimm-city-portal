// Whether fog hides a place: what a token given to a player is placed by.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allHidden, hiddenAt, shownOf } from '../../../src/lib/components/editor/fogAt.js';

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

test('a board is all hidden when nothing of it shows, however it was covered', () => {
	const board = { x: 0, y: 0, w: 1000, h: 600 };
	assert.equal(allHidden([], board), false);
	assert.equal(allHidden([{ op: 'cover' }], board), true);
	assert.equal(allHidden([{ op: 'cover' }, stroke('erase', 10, [503, 301])], board), false, 'a dot of it shows');
	assert.equal(allHidden([{ op: 'cover' }, stroke('erase', 10, [2000, 301])], board), true, 'what was revealed is beside the board');
	assert.equal(allHidden([stroke('paint', 700, [0, 300], [1000, 300])], board), true, 'by the brush alone');
	assert.equal(allHidden([stroke('paint', 700, [0, 300], [500, 300])], board), false, 'half of it');
});

test('what shows of a board is the box round what fog leaves of it', () => {
	const board = { x: 0, y: 0, w: 1200, h: 600 };
	assert.equal(shownOf([], board), board);
	assert.equal(shownOf([{ op: 'cover' }], board), board, 'nothing shows: all of it');
	const { x, y, w, h } = shownOf([{ op: 'cover' }, stroke('erase', 100, [200, 100], [500, 100])], board);
	assert.ok(x <= 150 && y <= 50 && x + w >= 550 && y + h >= 150, 'all that shows is in it');
	assert.ok(x >= 110 && y >= 10 && x + w <= 590 && y + h <= 190, 'and little more');
});
