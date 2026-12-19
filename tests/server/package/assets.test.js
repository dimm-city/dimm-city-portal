import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assetUrl, setAssetsBase } from '../../../src/lib/components/assets.js';

test('assetUrl puts the base in front of an asset path', () => {
	setAssetsBase('/portal');
	assert.equal(assetUrl('/assets/bootstrap-icons.svg'), '/portal/assets/bootstrap-icons.svg');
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

test('the package carries no font of its own: the fonts are the library\'s fonts.css', () => {
	const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
	assert.deepEqual(pkg.files.filter((f) => /lixdu|titillium|font/i.test(f)), []);
	for (const file of ['lixdu.woff', 'titillium-web-latin-400-normal.woff2', 'titillium-web-LICENSE.txt']) {
		assert.ok(!existsSync(new URL(`../../../static/assets/${file}`, import.meta.url)), file);
	}
	const assets = readFileSync(new URL('../../../src/lib/components/assets.js', import.meta.url), 'utf8');
	assert.doesNotMatch(assets, /registerFonts|FontFace/);
	const portal = readFileSync(new URL('../../../src/lib/components/Portal.svelte', import.meta.url), 'utf8');
	assert.match(portal, /import '@dimm-city\/ui\/fonts\.css'/);
});
