import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Server } from 'socket.io';
import { createPortalServer } from '../../../src/lib/server/PortalServer.js';
import { fileIdOf, itemParts } from '../../../src/lib/components/participationView.js';

const base = { name: 'g', version: '1', actions: {} };
const handout = { title: 'name', fields: [{ field: 'what.kind', label: 'Kind' }], picture: { field: 'image', alt: 'imageAlt' }, link: { label: 'Open', field: 'url' } };

describe('item views', () => {
	test('a view of another shape than the Portal draws is refused at startup; the shapes it draws are kept', () => {
		const bad = [
			{ items: [] },
			{ items: { handout: 'x' } },
			{ items: { handout: { html: '<b>' } } },
			{ items: { handout: { fields: [{ field: 'a' }] } } },
			{ items: { handout: { fields: [{ field: 'a', label: 'A' }, { field: 'a', label: 'B' }] } } },
			{ items: { handout: { picture: { field: 'image', alt: 7 } } } },
			{ items: { handout: { picture: { field: 'image', src: 'data:image/png;base64,AA' } } } },
			{ items: { handout: { link: { label: 'Open', field: 'url', href: 'javascript:alert(1)' } } } },
			{ items: { ['t'.repeat(65)]: {} } },
			{ items: {}, item: {} },
			{ participation: { lists: [{ title: 'T', path: 'p', label: 'l', picture: { field: 'f', extra: 1 } }] } }
		];
		for (const views of bad) assert.throws(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views }] }), TypeError, JSON.stringify(views));
		for (const views of [{ items: { handout } }, { items: { handout: {} } }, { items: {} }, { participation: { lists: [{ title: 'T', path: 'p', label: 'l', picture: { field: 'f', alt: 'a' } }] } }]) {
			assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views }] }), JSON.stringify(views));
		}
	});

	test('dice buttons are a list of { label, value }, each value once; any other shape is refused at startup', () => {
		for (const dice of [[], [{ label: 'A' }], [{ label: 'A', value: '1d6', x: 1 }], [{ label: 'A', value: '1d6' }, { label: 'B', value: '1d6' }], 'x']) {
			assert.throws(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views: { dice } }] }), TypeError, JSON.stringify(dice));
		}
		assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [{ ...base, views: { dice: [{ label: 'd6', value: '1d6' }, { label: '2d6', value: '2d6' }] } }] }));
	});

	test('an item is drawn through its view: fields by path, a picture by file id, a safe link; text, never markup', () => {
		const item = { type: 'handout', data: { name: 'The key', what: { kind: 'tool', note: '<b>x</b>' }, image: 'pic_1', imageAlt: 'A key', url: 'https://dimm.city/k', text: 'Old.' } };
		assert.deepEqual(itemParts(handout, item), {
			title: 'The key',
			text: 'Old.',
			fields: [{ label: 'Kind', value: 'tool' }],
			picture: { file: 'pic_1', alt: 'A key' },
			link: { label: 'Open', href: 'https://dimm.city/k' }
		});
	});

	test('a missing or malformed view, and data the view does not find, fall back to the plain entry', () => {
		const item = { type: 'note', data: { title: 'Hello', text: 'World', image: 'x y', url: 'javascript:alert(1)' } };
		const plain = { title: 'Hello', text: 'World', fields: [], picture: null, link: null };
		for (const view of [undefined, null, 'x', [], 7]) assert.deepEqual(itemParts(view, item), plain, JSON.stringify(view));
		assert.deepEqual(itemParts({ title: 'nope', fields: [{ field: 'nope', label: 'N' }], picture: { field: 'image' }, link: { label: 'Open', field: 'url' } }, item), plain);
		assert.deepEqual(itemParts(handout, { type: 'handout' }), { title: 'handout', text: '', fields: [], picture: null, link: null });
		assert.deepEqual(itemParts(undefined, { type: 'handout', data: { ...item.data, picture: 'pic_1' } }), { ...plain, picture: { file: 'pic_1', alt: 'Hello' } });
		assert.equal(fileIdOf('../x'), '');
		assert.equal(fileIdOf('data:image/png;base64,AA'), '');
		assert.equal(fileIdOf('a-b_1'), 'a-b_1');
	});
});
