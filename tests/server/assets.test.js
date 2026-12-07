import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assetUrl, registerFonts, setAssetsBase } from '../../src/lib/components/assets.js';

test('assetUrl puts the base in front of an asset path', () => {
	setAssetsBase('/portal');
	assert.equal(assetUrl('/assets/lixdu.woff'), '/portal/assets/lixdu.woff');
	setAssetsBase('/portal/');
	assert.equal(assetUrl('/dice/'), '/portal/dice/', 'a trailing slash is not doubled');
	setAssetsBase('https://example.com/p');
	assert.equal(assetUrl('/assets/x.png'), 'https://example.com/p/assets/x.png');
	setAssetsBase('');
	assert.equal(assetUrl('/assets/x.png'), '/assets/x.png', 'the default is the site root');
	setAssetsBase(undefined);
	assert.equal(assetUrl('/dice/'), '/dice/');
	setAssetsBase(42);
	assert.equal(assetUrl('/dice/'), '/dice/', 'a base that is not a string is ignored');
});

test('registerFonts registers the heading font from the assets base, once', async () => {
	const added = [];
	const faces = [];
	globalThis.FontFace = class {
		constructor(family, source) {
			this.family = family;
			this.source = source;
			faces.push(this);
		}
		load() {
			return Promise.resolve(this);
		}
	};
	globalThis.document = { fonts: { add: (face) => added.push(face) } };
	try {
		setAssetsBase('/portal');
		registerFonts();
		registerFonts();
		assert.equal(added.length, 1);
		assert.equal(added[0].family, 'lixdu');
		assert.equal(added[0].source, 'url(/portal/assets/lixdu.woff)');
	} finally {
		delete globalThis.FontFace;
		delete globalThis.document;
		setAssetsBase('');
	}
});
