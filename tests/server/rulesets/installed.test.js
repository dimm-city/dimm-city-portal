import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

test('a site installs the Dimm City rule set from the package: dimm-city-portal/ruleset-dimm-city', async () => {
	const installed = await import('dimm-city-portal/ruleset-dimm-city');
	assert.equal(installed.dimmCity, dimmCity);
	assert.equal(installed.default, dimmCity);
});
