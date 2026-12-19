import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { startHub } from '../fixtures.js';

test('the hub reports the version in package.json and in the lock file', async () => {
	const read = (file) => JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'));
	const pkg = read('package.json');
	const lock = read('package-lock.json');
	const hub = await startHub();
	try {
		assert.equal(hub.hub.version, pkg.version);
		assert.equal(lock.version, pkg.version);
		assert.equal(lock.packages[''].version, pkg.version);
	} finally {
		await hub.close();
	}
});
