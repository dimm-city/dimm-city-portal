import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assetUrl, setAssetsBase } from '../../src/lib/components/assets.js';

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

/** Run `registerFonts` against a fake FontFace; `fail` makes every load reject. */
async function register({ fail = false } = {}) {
	// A copy of the module of its own: registration happens once per module.
	const { registerFonts, setAssetsBase } = await import(`../../src/lib/components/assets.js?${Math.random()}`);
	const added = [];
	globalThis.FontFace = class {
		constructor(family, source, descriptors = {}) {
			this.family = family;
			this.source = source;
			this.descriptors = descriptors;
		}
		load() {
			return fail ? Promise.reject(new Error('no such file')) : Promise.resolve(this);
		}
	};
	globalThis.document = { fonts: { add: (face) => added.push(face) } };
	try {
		setAssetsBase('/portal');
		registerFonts();
		registerFonts();
		await new Promise((resolve) => setTimeout(resolve));
		return added;
	} finally {
		delete globalThis.FontFace;
		delete globalThis.document;
		setAssetsBase('');
	}
}

test('registerFonts registers the heading font and the body font from the assets base, once', async () => {
	const added = await register();
	assert.equal(added.length, 7, 'lixdu and three weights in two subsets');
	assert.equal(added[0].family, 'lixdu');
	assert.equal(added[0].source, 'url(/portal/assets/lixdu.woff)');
	const body = added.slice(1);
	assert.ok(body.every((f) => f.family === 'Titillium Web' && f.descriptors.style === 'normal'));
	assert.deepEqual(
		body.map((f) => [f.source, f.descriptors.weight]).sort(),
		['400', '600', '700'].flatMap((w) =>
			['latin', 'latin-ext'].map((subset) => [
				`url(/portal/assets/titillium-web-${subset}-${w}-normal.woff2) format('woff2')`,
				w
			])
		).sort()
	);
	const ranges = new Set(body.map((f) => f.descriptors.unicodeRange));
	assert.equal(ranges.size, 2, 'one range per subset');
	for (const range of ranges) assert.match(range, /^U\+[0-9A-F-]+(,U\+[0-9A-F-]+)+$/);
});

test('every font file registerFonts names is in the package, with the licence', () => {
	const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
	const src = readFileSync(new URL('../../src/lib/components/assets.js', import.meta.url), 'utf8');
	assert.match(src, /titillium-web-\$\{subset\}-\$\{weight\}-normal\.woff2/);
	for (const weight of [400, 600, 700]) {
		for (const subset of ['latin', 'latin-ext']) {
			const file = `static/assets/titillium-web-${subset}-${weight}-normal.woff2`;
			assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), file);
			assert.ok(pkg.files.includes('static/assets/titillium-web-*.woff2'));
		}
	}
	assert.ok(existsSync(new URL('../../static/assets/titillium-web-LICENSE.txt', import.meta.url)));
	assert.match(
		readFileSync(new URL('../../static/assets/titillium-web-LICENSE.txt', import.meta.url), 'utf8'),
		/SIL Open Font License, Version 1\.1/
	);
	assert.ok(pkg.files.includes('static/assets/titillium-web-LICENSE.txt'));
});

test('a font that fails to load warns, and registration goes on', async (t) => {
	const warn = t.mock.method(console, 'warn', () => {});
	const added = await register({ fail: true });
	assert.equal(added.length, 7);
	assert.equal(warn.mock.callCount(), 7);
	assert.match(String(warn.mock.calls[0].arguments[0]), /could not be loaded/);
});
