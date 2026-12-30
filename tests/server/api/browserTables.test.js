// The operator sees every table (docs/contract-design.md, "An operator can see and manage every table"): the ones opened in a browser
// too, with where each stands, and reads, closes and deletes them by the same commands as any other.
import { test, after } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startApi, newSite, openTable, opId } from '../apiFixtures.js';
import { addElement, createSession, emitAck, fenceOf, joinSession, post, received, settle, strokeElem } from '../fixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

after(removeTmpDirs);

test('GET /rooms lists browser tables for the operator, not for a site; the operator reads, closes and deletes one', async (ctx) => {
	const api = await startApi();
	ctx.after(() => api.close());
	const site = await newSite(api);
	await openTable(api, site, 'c12');
	const created = await createSession(await api.connect(), 'Friday Game');
	const list = (await api.call(api.operator, 'GET', '/rooms')).body.rooms;
	const { active, seats, ...friday } = list.find((r) => r.room === created.sessionId);
	assert.deepEqual(friday, { room: created.sessionId, name: 'Friday Game', state: 'active', owner: null });
	assert.deepEqual(seats.map((s) => [s.host, s.connected]), [[true, true]], 'who has a seat, and that they are there');
	assert.ok(Math.abs(Date.now() - Date.parse(active)) < 60_000, 'when it was last used: now');
	assert.ok(list.some((r) => r.room === 'c12'), 'the API table is still listed');
	assert.deepEqual((await api.call(site.key, 'GET', '/rooms')).body.rooms.map((r) => r.room), ['c12'], 'a site sees its own only');

	const read = await api.call(api.operator, 'GET', `/rooms/${created.sessionId}`);
	assert.equal(read.status, 200);
	assert.equal(read.body.kept, false, 'it has no sessions to start and end');
	assert.equal((await api.call(api.operator, 'PATCH', `/rooms/${created.sessionId}`, { op: opId(), state: 'closed' })).status, 200);
	assert.equal((await api.call(api.operator, 'GET', '/rooms')).body.rooms.find((r) => r.room === created.sessionId)?.state, 'closed');
	assert.equal((await api.call(api.operator, 'DELETE', `/rooms/${created.sessionId}`)).status, 200);
	assert.ok(!(await api.call(api.operator, 'GET', '/rooms')).body.rooms.some((r) => r.room === created.sessionId), 'gone from the list');
});

test('a browser table played with board commands only, then unloaded, is kept by the sweep: the last seat leaving is its activity', async (ctx) => {
	const DAY = 24 * 60 * 60 * 1000;
	const dir = await tmpDir();
	const first = await startApi({ storage: createFileStorage(dir) });
	const host = await first.connect();
	const created = await createSession(host, 'Board only');
	await first.hub.flush();
	// The table's creation is stored at `made` or before; what follows is stored after it (the clock has ticked).
	const made = Date.now();
	while (Date.now() <= made);
	assert.equal((await post(host, addElement(strokeElem('s1')))).ok, true);
	await first.close();
	const again = await startApi({ storage: createFileStorage(dir) });
	ctx.after(() => again.close());
	const autoDelete = 180 * DAY;
	assert.deepEqual((await again.hub.sweep(made + autoDelete + 1)).deleted, [], 'counted from the seat leaving, not from the table being made');
	assert.deepEqual((await again.hub.sweep(Date.now() + autoDelete + 1)).deleted, [created.sessionId]);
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
	assert.deepEqual(listed[0].seats.map((s) => [s.host, s.connected]), [[true, false]], 'its seats are read from the files too');
	assert.ok(Date.parse(listed[0].active) <= Date.now(), 'and when it was last used');

	// The list read the files: the table is not loaded, and the hub's sweep removes it once nobody has used it for its
	// autoDeleteDays, through the hub's own removal: its folder goes, and its id is not kept as gone.
	assert.deepEqual((await again.hub.sweep(Date.now() + 179 * 24 * 60 * 60 * 1000)).deleted, []);
	assert.deepEqual((await again.hub.sweep(Date.now() + 181 * 24 * 60 * 60 * 1000)).deleted, [created.sessionId]);
	await again.hub.flush();
	assert.deepEqual((await again.call(again.operator, 'GET', '/rooms')).body.rooms, [], 'swept');
	assert.ok(!(await readdir(dir)).includes(created.sessionId), 'its folder is gone');
	assert.ok(!JSON.parse(await readFile(path.join(dir, 'admin.json'), 'utf8')).gone?.some(([id]) => id === created.sessionId), 'no id is kept for it');
});

const seatKey = (/** @type {any} */ payload) => `Seat ${payload.sessionId}:${payload.player.id}:${payload.secret}`;

test('the host changes the name and the rule set of their own table, and everyone at it is told; nothing else, and nobody else', async (ctx) => {
	const api = await startApi({ ruleSets: [dimmCity] });
	ctx.after(() => api.close());
	const created = await createSession(await api.connect(), 'Friday Game');
	const player = await api.connect();
	const ari = await joinSession(player, created.sessionId, 'Ari');
	const room = `/rooms/${created.sessionId}`;

	const changed = await api.call(seatKey(created), 'PUT', room, { name: ' Saturday Game ', settings: { ruleset: 'dimm-city' } });
	assert.equal(changed.status, 200, JSON.stringify(changed.body));
	assert.deepEqual([changed.body.name, changed.body.settings.ruleset], ['Saturday Game', 'dimm-city']);
	await until(() => received(player, 'tableChanged').length, 'the change told');
	const [told] = received(player, 'tableChanged')[0];
	assert.deepEqual([told.sessionId, told.name, told.ruleset.name], [created.sessionId, 'Saturday Game', 'dimm-city']);
	assert.equal((await joinSession(await api.connect(), created.sessionId, 'Bo')).ruleset.name, 'dimm-city');

	assert.equal((await api.call(seatKey(ari), 'PUT', room, { name: 'Mine' })).status, 403, 'a player');
	assert.equal((await api.call(seatKey(created), 'PUT', room, { settings: { autoDeleteDays: null } })).status, 403, 'how long it is kept is the operator\u2019s');
	assert.equal((await api.call(seatKey(created), 'PUT', room, { settings: { ruleset: 'chess' } })).status, 409, 'not one of this Portal\u2019s');
	assert.equal((await api.call(seatKey(created), 'PUT', room, { name: '  ' })).status, 400);

	// Back to none, and once a character is there the rule set stays
	assert.equal((await api.call(seatKey(created), 'PUT', room, { settings: { ruleset: null } })).body.settings.ruleset, null);
	assert.equal((await api.call(seatKey(created), 'PUT', room, { settings: { ruleset: 'dimm-city' } })).status, 200);
	const { sitting, generation, seats } = (await api.call(api.operator, 'GET', room)).body;
	const { incarnation } = seats.find((s) => s.id === ari.player.id);
	const placed = await api.call(api.operator, 'PUT', `${room}/targets/vex`, { op: opId(), sitting, generation, seat: ari.player.id, incarnation, basics: { name: 'Vex' } });
	assert.equal(placed.status, 200, JSON.stringify(placed.body));
	const refused = await api.call(seatKey(created), 'PUT', room, { settings: { ruleset: null } });
	assert.deepEqual([refused.status, refused.body.error], [409, 'The characters at this table are made for its rule set. Remove them first.']);
	assert.equal((await api.call(seatKey(created), 'PUT', room, { name: 'Sunday Game' })).status, 200, 'its name still changes');
});

test('the host of a site\u2019s table changes neither', async (ctx) => {
	const api = await startApi();
	ctx.after(() => api.close());
	const site = await newSite(api);
	const table = await openTable(api, site, 'c12');
	const { body: invite } = await table.send('POST', '/seats/host/invite');
	const answer = await api.call(`Seat c12:host:${invite.secret}`, 'PUT', '/rooms/c12', { name: 'Mine now' });
	assert.equal(answer.status, 403);
	assert.equal((await api.call(site.key, 'GET', '/rooms/c12')).body.name, 'A table');
});

test('a table says whether this Portal stores it, and the day it is deleted if nobody plays', async (ctx) => {
	const DAY = 24 * 60 * 60 * 1000;
	const [stored, memory] = [await startApi({ storage: createFileStorage(await tmpDir()) }), await startApi()];
	ctx.after(() => Promise.all([stored.close(), memory.close()]));
	const read = async (/** @type {any} */ api) => {
		const created = await createSession(await api.connect());
		return (await api.call(seatKey(created), 'GET', `/rooms/${created.sessionId}`)).body;
	};
	const kept = await read(stored);
	assert.equal(kept.stored, true);
	assert.ok(Math.abs(Date.parse(kept.deletes) - (Date.now() + 180 * DAY)) < 60_000, kept.deletes);
	assert.equal((await read(memory)).stored, false);
	assert.equal((await stored.call(stored.operator, 'PUT', '/rooms/ever', { name: 'Ever', settings: { autoDeleteDays: null } })).body.deletes, null);
});

test('a seat is told when its table was last used: the last thing stored of it, the last seat leaving included', async (ctx) => {
	const api = await startApi({ storage: createFileStorage(await tmpDir()) });
	ctx.after(() => api.close());
	const host = await api.connect();
	const created = await createSession(host);
	const read = async (/** @type {string} */ as) => (await api.call(as, 'GET', `/rooms/${created.sessionId}`)).body;
	await settle(60);
	const first = (await read(seatKey(created))).active;
	assert.ok(Math.abs(Date.now() - Date.parse(first)) < 60_000);
	assert.equal((await read(seatKey(created))).active, first, 'reading it is no use of it');
	host.disconnect();
	await until(async () => Date.parse((await read(seatKey(created))).active) > Date.parse(first), 'the leaving to count');
	assert.equal('active' in (await read(api.operator)), false, 'a site and the operator are answered as before');
});

test('the host makes a player a new link: it takes the seat on another device, and the browser that had it is out once it goes', async (ctx) => {
	const api = await startApi();
	ctx.after(() => api.close());
	const host = await api.connect();
	const created = await createSession(host, 'Friday Game');
	const player = await api.connect();
	const ari = await joinSession(player, created.sessionId, 'Ari');
	const ask = (/** @type {any} */ from) => emitAck(from, 'seatInvite', { op: crypto.randomUUID(), ...fenceOf(host), seat: ari.player.id });
	assert.equal((await ask(player)).ok, false, 'a player makes no links');
	const made = await ask(host);
	assert.equal(made.ok, true, JSON.stringify(made));

	const enter = async (/** @type {string} */ secret) => {
		const socket = await api.connect({ sessionId: created.sessionId, playerId: ari.player.id, secret });
		await until(() => received(socket, 'sessionJoined').length || received(socket, 'rejoinFailed').length, 'an answer');
		return received(socket, 'sessionJoined')[0]?.[0].player.name ?? 'refused';
	};
	assert.equal(await enter(made.secret), 'Ari');
	assert.equal(await enter(ari.secret), 'refused');
	await settle();
	assert.equal(received(host, 'playersUpdated').at(-1)[0].players.length, 1, 'one seat');
});
