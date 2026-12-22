// The operator sees every table (docs/contract-design.md, "An operator can see and manage every table"): the ones opened in a browser
// too, with where each stands, and reads, closes and deletes them by the same commands as any other.
import { test, after } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startApi, newSite, openTable, opId } from '../apiFixtures.js';
import { createSession } from '../fixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';

after(removeTmpDirs);

test('GET /rooms lists browser tables for the operator, not for a site; the operator reads, closes and deletes one', async (ctx) => {
	const api = await startApi();
	ctx.after(() => api.close());
	const site = await newSite(api);
	await openTable(api, site, 'c12');
	const created = await createSession(await api.connect(), 'Friday Game');
	const list = (await api.call(api.operator, 'GET', '/rooms')).body.rooms;
	assert.deepEqual(list.find((r) => r.room === created.sessionId), { room: created.sessionId, name: 'Friday Game', state: 'active', owner: null });
	assert.ok(list.some((r) => r.room === 'c12'), 'the API table is still listed');
	assert.deepEqual((await api.call(site.key, 'GET', '/rooms')).body.rooms.map((r) => r.room), ['c12'], 'a site sees its own only');

	assert.equal((await api.call(api.operator, 'GET', `/rooms/${created.sessionId}`)).status, 200);
	assert.equal((await api.call(api.operator, 'PATCH', `/rooms/${created.sessionId}`, { op: opId(), state: 'closed' })).status, 200);
	assert.equal((await api.call(api.operator, 'GET', '/rooms')).body.rooms.find((r) => r.room === created.sessionId)?.state, 'closed');
	assert.equal((await api.call(api.operator, 'DELETE', `/rooms/${created.sessionId}`)).status, 200);
	assert.ok(!(await api.call(api.operator, 'GET', '/rooms')).body.rooms.some((r) => r.room === created.sessionId), 'gone from the list');
});

test('a browser table kept in storage is listed after a restart, before anyone opens it again, without loading it, and the sweep still removes it when it expires', async (ctx) => {
	const dir = await tmpDir();
	const first = await startApi({ storage: createFileStorage(dir) });
	const created = await createSession(await first.connect(), 'Kept Game');
	await first.hub.flush();
	await first.close();
	const again = await startApi({ storage: createFileStorage(dir) });
	ctx.after(() => again.close());
	const listed = (await again.call(again.operator, 'GET', '/rooms')).body.rooms;
	assert.deepEqual(listed.map((r) => [r.room, r.name]), [[created.sessionId, 'Kept Game']]);

	// The list read the files: the table is not loaded, and the hub's sweep removes it once nobody has used it for its
	// autoDeleteDays, through the hub's own removal: its folder goes, and its id is not kept as gone.
	assert.deepEqual((await again.hub.sweep(Date.now() + 29 * 24 * 60 * 60 * 1000)).deleted, []);
	assert.deepEqual((await again.hub.sweep(Date.now() + 31 * 24 * 60 * 60 * 1000)).deleted, [created.sessionId]);
	await again.hub.flush();
	assert.deepEqual((await again.call(again.operator, 'GET', '/rooms')).body.rooms, [], 'swept');
	assert.ok(!(await readdir(dir)).includes(created.sessionId), 'its folder is gone');
	assert.ok(!JSON.parse(await readFile(path.join(dir, 'admin.json'), 'utf8')).gone?.some(([id]) => id === created.sessionId), 'no id is kept for it');
});
