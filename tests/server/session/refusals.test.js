// The words the screens use for the server's refusals (src/lib/components/refusals.js): each is found by the server's own text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { WORDS, inWords } from '../../../src/lib/components/refusals.js';

const SERVER = new URL('../../../src/lib/server/', import.meta.url);
/** Every text of the server's source, with its escapes read. */
const TEXTS = new Set(
	readdirSync(SERVER, { recursive: true, encoding: 'utf8' })
		.filter((file) => file.endsWith('.js'))
		.flatMap((file) => [...readFileSync(new URL(file, SERVER), 'utf8').matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)])
		.map(([, single, double]) => (single ?? double).replace(/\\u([0-9a-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16))).replace(/\\(.)/g, '$1'))
);

test('every refusal the screens put in their own words is one the server gives', () => {
	for (const refusal of WORDS.keys()) assert.ok(TEXTS.has(refusal), `the server says this no more: ${refusal}`);
});

test('a refusal is shown in the screens\u2019 words, and one without them as it came', () => {
	assert.equal(inWords('No such participation.'), 'That character is no longer at this table.');
	assert.equal(inWords('Say why in the note.'), 'Say why in the note.');
});
