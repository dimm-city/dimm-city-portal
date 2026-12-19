// The browser's side of pictures as files (src/lib/components/pictureFit.js): a picture is made to fit the table's file limit or
// refused with the limit, the pictures a board command adds are found as the hub finds them, and a saved scene says what it left out.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { addedImages, fitPicture, inlinePictures } from '../../../src/lib/components/pictureFit.js';
import {
	addElement,
	erase,
	imageElem,
	inverse,
	strokeElem,
	union,
	transformElement
} from '../fixtures.js';

const blob = (size, type = 'image/png') => new Blob([new Uint8Array(size)], { type });

describe('a picture is made to fit the table', () => {
	test('one that fits is put as it is; a larger one is made smaller step by step until it fits', async () => {
		const small = blob(900_000);
		const asked = [];
		const encode = async (scale) => {
			asked.push(scale);
			return blob(Math.round(3_000_000 * scale * scale), 'image/webp');
		};
		assert.equal((await fitPicture(small, 1_000_000, encode)).blob, small);
		assert.deepEqual(asked, [], 'nothing is made again');
		const fitted = await fitPicture(blob(5_000_000), 1_000_000, encode);
		assert.equal(fitted.ok, true);
		assert.equal(fitted.blob.type, 'image/webp');
		assert.ok(fitted.blob.size <= 1_000_000);
		assert.deepEqual(asked, [1, 0.85, 0.7, 0.6, 0.5]);
		const other = await fitPicture(blob(10, 'image/bmp'), 1_000_000, async () =>
			blob(10, 'image/webp')
		);
		assert.equal(other.blob.type, 'image/webp', 'a type the table does not take is made again too');
	});

	test('one that does not fit even made small, or cannot be read, is refused with a message that says the limit', async () => {
		const huge = await fitPicture(blob(50_000_000), 1_000_000, async () =>
			blob(2_000_000, 'image/jpeg')
		);
		assert.equal(huge.ok, false);
		assert.match(huge.error, /at most 1000 KB/);
		const unread = await fitPicture(blob(5_000_000), 1_000_000, async () => {
			throw new Error('no decoder');
		});
		assert.equal(unread.ok, false);
		assert.match(unread.error, /could not be read/);
	});
});

describe('the pictures a board command adds', () => {
	test('an add, inside a union, and an undone delete; not a delete or a move', () => {
		const a = {
			...imageElem('a'),
			data: { ...imageElem('a').data, src: 'data:image/png;base64,AA' }
		};
		const b = imageElem('b');
		assert.deepEqual(addedImages(union(addElement(a), transformElement('a'))), [a]);
		assert.deepEqual(addedImages(inverse(erase(b))), [b]);
		assert.deepEqual(addedImages(erase(b)), []);
		assert.deepEqual(addedImages(inverse(addElement(a))), []);
		assert.deepEqual(addedImages(addElement(strokeElem('s'))), []);
		assert.equal(addedImages(addElement(a))[0], a, 'the element itself, so its src can be changed');
	});
});

describe('a saved scene', () => {
	test('has each picture of the table written into it, and counts the ones it could not read', async () => {
		const elements = [
			imageElem('a'),
			{ ...imageElem('b'), data: { ...imageElem('b').data, src: 'file:gone' } },
			strokeElem('s')
		];
		const saved = await inlinePictures(elements, async (file) => {
			if (file === 'gone') throw new Error('404');
			return 'data:image/png;base64,AA';
		});
		assert.equal(saved.missing, 1);
		assert.deepEqual(
			saved.elements.map((e) => [e.id, e.data.src ?? null]),
			[
				['a', 'data:image/png;base64,AA'],
				['s', null]
			]
		);
		assert.equal(
			elements[0].data.src,
			'file:pic',
			'the canvas\u2019s own elements are not changed'
		);
	});
});
