// `GET /rooms/{room}?view=access`: the room without what grows through a sitting (items, the gift list, sheets, basics).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable } from '../apiFixtures.js';
import { removeTmpDirs } from '../storeFixtures.js';

after(removeTmpDirs);

test('view=access is the whole read without items, gifts, sheets and basics, with the seats taken away; any other view is refused', async (t) => {
	const api = await startApi();
	// Closed however the test ends: a failed assertion must not leave the hub listening and the file never ending.
	t.after(() => api.close());
	const site = await newSite(api, 'Site A');
	const table = await openTable(api, site, 'c12');
	const ana = await table.seat('ana');
	const sheet = { type: 'dimm-city', revision: 1, files: [], data: { note: 'MK_SHEET_DATA'.repeat(500) } };
	const put = await table.send('PUT', '/targets/hero', { seat: 'ana', incarnation: ana.incarnation, basics: { name: 'MK_BASICS' }, values: { hp: 8 }, sheet });
	assert.equal(put.status, 200, JSON.stringify(put));

	const whole = (await api.call(site.key, 'GET', '/rooms/c12')).body;
	const compact = await api.call(site.key, 'GET', '/rooms/c12?view=access');
	assert.equal(compact.status, 200, JSON.stringify(compact));
	const text = JSON.stringify(compact.body);
	assert.ok(!text.includes('MK_SHEET_DATA') && !text.includes('MK_BASICS'));
	assert.ok(!('items' in compact.body));

	const { items: _items, gifts: _gifts, targets, ...rest } = whole;
	const { targets: lean, retiredSeats, hostRemovedSeats, ...compactRest } = compact.body;
	assert.deepEqual(compactRest, rest, 'everything else is the same read');
	assert.deepEqual(retiredSeats, [], 'and the seats taken away, none here');
	assert.deepEqual(hostRemovedSeats, [], 'and the seats the host removed, none here');
	assert.deepEqual(
		lean,
		targets.map(({ sheet: _sheet, basics: _basics, ...t }) => t),
		'each participation keeps its id, seat, incarnation, state, audience, version and values'
	);
	for (const key of ['id', 'seat', 'incarnation', 'state', 'audience', 'audienceVersion', 'values']) assert.ok(key in lean[0], key);

	assert.equal((await api.call(site.key, 'GET', '/rooms/c12?view=other')).status, 400);
});
