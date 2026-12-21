import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomId } from '../../../src/lib/id.js';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('randomId uses randomUUID where the browser has it', () => {
	assert.equal(randomId({ randomUUID: () => 'fixed' }), 'fixed');
});

test('without randomUUID (plain http) it is a version 4 UUID from getRandomValues, and ids differ', () => {
	const c = { getRandomValues: (a) => globalThis.crypto.getRandomValues(a) };
	const ids = new Set(Array.from({ length: 200 }, () => randomId(c)));
	assert.equal(ids.size, 200);
	for (const id of ids) assert.match(id, V4);
});
