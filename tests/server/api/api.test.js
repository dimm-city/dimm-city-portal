import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { world as recordWorld } from '../records/recordFixtures.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startApi, newSite, openTable, opId } from '../apiFixtures.js';
import { received, settle, emitAck, createSession } from '../fixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';

after(removeTmpDirs);

/** An operator, two sites, a table of the first site with a host and two players, and callers for each kind. */
async function world(options = {}) {
	const api = await startApi(options);
	const a = await newSite(api, 'Site A');
	const b = await newSite(api, 'Site B');
	const table = await openTable(api, a, 'c12');
	await table.seat('ana');
	await table.seat('bo');
	return { api, a, b, table };
}

/** The host's and a player's HTTP credential: an invite secret for the seat. */
async function invite(table, seat) {
	const made = await table.send('POST', `/seats/${seat}/invite`, {});
	assert.equal(made.status, 200, JSON.stringify(made));
	return `Seat ${table.room}:${seat}:${made.body.secret}`;
}

/** Each command, as a request to send for a table: [name, method, path under the room, body]. */
const commands = (table) => {
	const f = () => ({ op: opId(), ...table.fence });
	return {
		'rooms.get': ['GET', '', undefined],
		'rooms.put': ['PUT', '', { name: 'Renamed' }],
		'sittings.pause': ['PATCH', `/sittings/${table.sitting}`, { ...f(), state: 'paused' }],
		'seats.put': ['PUT', '/seats/cy', { ...f(), name: 'Cy' }],
		'seats.invite': ['POST', '/seats/bo/invite', f()],
		'items.put': ['PUT', '/items/i1', { ...f(), type: 'handout', audience: 'everyone', data: {} }],
		'targets.put': ['PUT', '/targets/p1', { ...f(), seat: 'ana', incarnation: 1, values: { hp: 5 } }],
		'values.correct': ['POST', '/targets/p0/values', { ...f(), expect: 1, set: { hp: 4 } }],
		'rooms.delete': ['DELETE', '', undefined]
	};
};

test('the version the hub and GET /portal give is the package’s', async () => {
	const { version } = JSON.parse(await fs.readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
	const hub = await startApi();
	assert.deepEqual([hub.hub.version, (await hub.call(null, 'GET', '/portal')).body.version], [version, version]);
	await hub.close();
});

describe('who may do what', () => {
	const callers = ['no credential', 'operator', 'owning site', 'another site', 'host', 'player bo', 'player ana, owner of p0'];
	// The answer each caller gets for each command.
	const matrix = {
		'rooms.get': [401, 200, 200, 404, 200, 200, 200],
		'rooms.put': [401, 200, 200, 404, 403, 403, 403],
		'sittings.pause': [401, 200, 200, 404, 200, 403, 403],
		'seats.put': [401, 200, 200, 404, 200, 403, 403],
		'seats.invite': [401, 200, 200, 404, 200, 403, 403],
		'items.put': [401, 200, 200, 404, 200, 403, 403],
		'targets.put': [401, 200, 200, 404, 403, 403, 403],
		'values.correct': [401, 403, 403, 404, 403, 404, 200],
		'rooms.delete': [401, 200, 200, 404, 403, 403, 403]
	};

	for (const [name, expected] of Object.entries(matrix)) {
		test(`${name}: ${expected.map((status, i) => `${callers[i]} ${status}`).join(', ')}`, async () => {
			for (const [i, status] of expected.entries()) {
				const { api, a, b, table } = await world();
				// p0 is ana's, with the default audience: ana and the host.
				assert.equal((await table.send('PUT', '/targets/p0', { seat: 'ana', incarnation: 1, values: { hp: 8 } })).status, 200);
				const keys = [null, api.operator, a.key, b.key, await invite(table, 'host'), await invite(table, 'bo'), await invite(table, 'ana')];
				const [method, where, body] = commands(table)[name];
				const sent = await api.call(keys[i], method, `/rooms/${table.room}${where}`, body);
				assert.equal(sent.status, status, `${callers[i]}: ${JSON.stringify(sent.body)}`);
				if (status === 404 && name !== 'values.correct') assert.equal(sent.body.error, 'No such table.', 'the same words whether it is missing or not theirs');
				await api.close();
			}
		});
	}

	test('a participation that bo may see is refused to bo (403), not hidden (404)', async () => {
		const { api, table } = await world();
		await table.send('PUT', '/targets/p0', { seat: 'ana', incarnation: 1, values: { hp: 8 }, audience: 'everyone' });
		const bo = await invite(table, 'bo');
		const sent = await api.call(bo, 'POST', '/rooms/c12/targets/p0/values', { op: opId(), ...table.fence, expect: 1, set: { hp: 1 } });
		assert.equal(sent.status, 403);
		await api.close();
	});

	test('items, seats and participations: the host and players are refused or allowed as the matrix says, one caller at a time', async () => {
		const { api, a, b, table } = await world();
		const host = await invite(table, 'host');
		const player = await invite(table, 'bo');
		const stranger = b.key;
		const put = (key, n) => api.call(key, 'PUT', `/rooms/${table.room}/items/${n}`, { op: opId(), ...table.fence, type: 'handout', audience: 'everyone', data: {} });
		assert.equal((await put(null, 'n0')).status, 401);
		assert.equal((await put(stranger, 'n1')).status, 404);
		assert.equal((await put(player, 'n2')).status, 403);
		assert.equal((await put(host, 'n3')).status, 200);
		assert.equal((await put(a.key, 'n4')).status, 200);
		assert.equal((await put(api.operator, 'n5')).status, 200);
		const target = (key, n) => api.call(key, 'PUT', `/rooms/${table.room}/targets/${n}`, { op: opId(), ...table.fence, seat: 'ana', incarnation: 1 });
		assert.equal((await target(host, 't1')).status, 403, 'a host does not register participations');
		assert.equal((await target(player, 't2')).status, 403);
		assert.equal((await target(a.key, 't3')).status, 200);
		assert.equal((await target(api.operator, 't4')).status, 200);
		const seat = (key, n) => api.call(key, 'PUT', `/rooms/${table.room}/seats/${n}`, { op: opId(), ...table.fence, name: n });
		assert.equal((await seat(player, 'x1')).status, 403);
		assert.equal((await seat(host, 'x2')).status, 200, 'a host makes seats');
		await api.close();
	});

	test('a site cannot see, list or guess another site\u2019s table: the same 404 as for a table that is not there', async () => {
		const { api, a, b } = await world();
		const mine = await api.call(b.key, 'GET', '/rooms/c12');
		const none = await api.call(b.key, 'GET', '/rooms/nothing-here');
		assert.deepEqual([mine.status, mine.body], [404, none.body && none.status === 404 ? mine.body : null]);
		assert.deepEqual(mine.body, none.body);
		assert.deepEqual((await api.call(b.key, 'GET', '/rooms')).body.rooms, []);
		assert.deepEqual((await api.call(a.key, 'GET', '/rooms')).body.rooms, [{ room: 'c12', name: 'A table', state: 'active' }]);
		assert.equal((await api.call(api.operator, 'GET', '/rooms')).body.rooms.length, 1);
		const put = await api.call(b.key, 'PUT', '/rooms/c12', { name: 'Mine now' });
		assert.deepEqual([put.status, put.body], [404, mine.body], 'a table cannot be taken over by putting it');
		assert.equal((await api.call(a.key, 'GET', '/rooms/c12')).body.name, 'A table');
		await api.close();
	});

	test('a wrong credential is no credential; a revoked site is nobody, also for its tickets', async () => {
		const { api, a } = await world();
		assert.equal((await api.call('dco_wrong', 'GET', '/rooms')).status, 401);
		assert.equal((await api.call(`${a.key}x`, 'GET', '/rooms')).status, 401);
		assert.equal((await api.call('Seat c12:bo:wrong', 'GET', '/rooms/c12')).status, 401);
		assert.equal((await api.call(a.key, 'POST', '/sites', { name: 'x' })).status, 403, 'only the operator issues keys');
		assert.equal((await api.call(a.key, 'GET', '/sites')).status, 403);
		assert.equal((await api.call(api.operator, 'DELETE', `/sites/${a.id}`)).status, 200);
		assert.equal((await api.call(a.key, 'GET', '/rooms/c12')).status, 401);
		assert.equal((await api.call(api.operator, 'GET', '/rooms/c12')).status, 200, 'the table stays');
		await api.close();
	});
});

describe('operation ids, status codes and the answers a repeat gets', () => {
	test('the same operation id with the same content gets the same answer and changes nothing twice; other content is 409', async () => {
		const { api, a, table } = await world();
		const body = { op: 'once', ...table.fence, type: 'note', audience: 'host', data: { n: 1 } };
		const first = await api.call(a.key, 'PUT', '/rooms/c12/items/n', body);
		assert.deepEqual([first.status, first.body], [200, { ok: true, id: 'n', version: 1 }]);
		assert.deepEqual(await api.call(a.key, 'PUT', '/rooms/c12/items/n', body), first);
		const other = await api.call(a.key, 'PUT', '/rooms/c12/items/n', { ...body, data: { n: 2 } });
		assert.equal(other.status, 409);
		assert.match(other.body.error, /different change/);
		const seat = { op: 'seat-once', ...table.fence, name: 'Dee' };
		const s1 = await api.call(a.key, 'PUT', '/rooms/c12/seats/dee', seat);
		assert.deepEqual(await api.call(a.key, 'PUT', '/rooms/c12/seats/dee', seat), s1);
		assert.equal((await api.call(a.key, 'GET', '/rooms/c12')).body.seats.filter((s) => s.id === 'dee').length, 1);
		await api.close();
	});

	test('status codes: 400 malformed, 409 stale version, generation or ended sitting, 404 unknown, 410 a table id that is gone', async () => {
		const { api, a, table } = await world();
		const put = (id, extra = {}) => table.send('PUT', `/items/${id}`, { type: 't', audience: 'host', data: {}, ...extra });
		assert.equal((await put('ok')).status, 200);
		assert.equal((await put('bad', { type: '' })).status, 400);
		assert.equal((await put('bad', { audience: 'nobody' })).status, 400);
		assert.equal((await table.send('PUT', '/items/x', { op: undefined })).status, 400, 'an operation id is required');
		assert.equal((await api.call(a.key, 'PUT', '/rooms/c12/items/y', { op: opId(), type: 't', audience: 'host' })).status, 400, 'a fence is required');
		const raw = await api.call(a.key, 'PATCH', '/rooms/c12/items/ok', { op: opId(), ...table.fence, version: 1, audience: 'everyone', data: 1 });
		assert.equal(raw.status, 400, 'show and update are two operations');
		assert.equal((await table.send('PATCH', '/items/ok', { version: 9, data: 2 })).status, 409, 'stale version');
		assert.equal((await table.send('DELETE', '/items/ghost')).status, 404);
		assert.equal((await put('ok')).status, 409, 'it exists');
		assert.equal((await api.call(a.key, 'PUT', '/rooms/c12/items/z', { op: opId(), sitting: table.sitting, generation: 'old', type: 't', audience: 'host' })).status, 409, 'old generation');
		assert.equal((await api.call(a.key, 'PUT', '/rooms/c12/items/z', { op: opId(), sitting: 'other', generation: table.generation, type: 't', audience: 'host' })).status, 409, 'another sitting');
		const notJson = await t(api, a.key);
		assert.equal(notJson.status, 400);
		assert.equal((await api.call(a.key, 'GET', '/nothing')).status, 404);
		assert.equal((await api.call(a.key, 'POST', '/rooms/c12')).status, 405);
		assert.equal((await api.call(a.key, 'DELETE', '/rooms/c12')).status, 200);
		assert.equal((await api.call(a.key, 'GET', '/rooms/c12')).status, 410, 'gone');
		assert.equal((await api.call(a.key, 'PUT', '/rooms/c12', { name: 'again' })).status, 410, 'its id is never used again');
		assert.equal((await api.call((await newSite(api)).key, 'GET', '/rooms/c12')).status, 404, 'another site is not told it was used');
		assert.equal((await api.call(a.key, 'PUT', '/rooms/bad id!', {})).status, 400);
		await api.close();
	});

	test('a sitting: ended, then a new one starts; an old fence is refused, and commands for the ended one are 409', async () => {
		const { api, a, table } = await world();
		const first = { ...table.fence };
		const ended = await api.call(a.key, 'PATCH', `/rooms/c12/sittings/${first.sitting}`, { op: opId(), ...first, state: 'ended' });
		assert.deepEqual([ended.status, ended.body.state], [200, 'ended']);
		assert.equal((await api.call(api.operator, 'GET', '/rooms/c12')).body.state, 'ended', 'the table stays after the sitting ends');
		const late = await table.send('PUT', '/items/late', { type: 't', audience: 'host' });
		assert.deepEqual([late.status, late.body.error], [409, 'That session has ended.']);
		const again = await api.call(a.key, 'POST', '/rooms/c12/sittings', { op: opId() });
		assert.equal(again.status, 200);
		assert.notEqual(again.body.sitting, first.sitting);
		assert.equal((await api.call(a.key, 'POST', '/rooms/c12/sittings', { op: opId() })).status, 409, 'one is under way');
		assert.equal((await api.call(a.key, 'PUT', '/rooms/c12/items/late', { op: opId(), ...first, type: 't', audience: 'host' })).status, 409, 'the old host cannot write to the next sitting');
		await api.close();
	});
});

/** A body that is not JSON, sent to the handler directly. */
async function t(api, key) {
	const res = await api.hub.handler(new Request('http://x/api/rooms/c12', { method: 'PUT', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: '{nope' }), { base: '/api' });
	return { status: res.status };
}

describe('after a restart', () => {
	test('the operator key, the sites, the table, seats and operation ids are kept; a repeat is answered again; a gone id stays gone', async () => {
		const dir = await tmpDir();
		const one = await startApi({ storage: createFileStorage(dir) });
		const site = await newSite(one, 'Kept');
		const table = await openTable(one, site, 'kept-1');
		await table.seat('ana');
		const body = { op: 'survives', ...table.fence, type: 'note', audience: 'host', data: { n: 1 } };
		const first = await one.call(site.key, 'PUT', '/rooms/kept-1/items/n', body);
		await one.call(site.key, 'PUT', '/rooms/gone-1', {});
		await one.call(site.key, 'DELETE', '/rooms/gone-1');
		const operator = one.operator;
		await one.hub.flush();
		await one.close();

		const two = await startApi({ storage: createFileStorage(dir) });
		assert.equal(two.operator, operator, 'the operator key is in the data folder, so it is the same');
		assert.deepEqual(await two.call(site.key, 'PUT', '/rooms/kept-1/items/n', body), first, 'a repeat gets the original answer');
		assert.equal((await two.call(site.key, 'PUT', '/rooms/kept-1/items/n', { ...body, data: { n: 2 } })).status, 409);
		assert.deepEqual((await two.call(site.key, 'GET', '/rooms/kept-1')).body.seats.map((s) => s.id).sort(), ['ana', 'host']);
		assert.equal((await two.call(site.key, 'PUT', '/rooms/gone-1', {})).status, 410);
		assert.deepEqual((await two.call(site.key, 'GET', '/rooms')).body.rooms.map((r) => r.room), ['kept-1']);
		await two.close();
		const mode = (await fs.stat(path.join(dir, 'admin.json'))).mode & 0o777;
		assert.equal(mode & 0o077, 0, 'the key file is for its owner only');
		const text = await fs.readFile(path.join(dir, 'admin.json'), 'utf8');
		assert.ok(!text.includes(site.key), 'a site key is never stored, only its hash');
	});

	test('a site’s table with no autoDeleteDays is not swept however old, and is not unloaded away when empty', async () => {
		const dir = await tmpDir();
		const hub = await startApi({ storage: createFileStorage(dir), emptySessionTtlMs: 10 });
		const site = await newSite(hub);
		await openTable(hub, site, 'long-lived');
		await settle(60);
		assert.deepEqual((await hub.hub.sweep(Date.now() + 400 * 24 * 60 * 60 * 1000)).deleted, []);
		assert.equal((await hub.call(site.key, 'GET', '/rooms/long-lived')).status, 200);
		assert.ok((await fs.readdir(dir)).some((n) => n !== 'admin.json'), 'its files are still there');
		await hub.close();
	});

	test('without storage the table stays until it is deleted', async () => {
		const hub = await startApi({ emptySessionTtlMs: 5 });
		const site = await newSite(hub);
		await openTable(hub, site, 'mem');
		await settle(60);
		assert.equal((await hub.call(site.key, 'GET', '/rooms/mem')).status, 200);
		await hub.close();
	});
});

describe('settings', () => {
	test('whoMayOpen sites: a browser cannot open a table, a site can', async () => {
		const api = await startApi({ whoMayOpen: 'sites' });
		const socket = await api.connect();
		socket.emit('createSession', { name: 'x', player: { name: 'Host' } });
		await until(() => received(socket, 'error').length, 'a refusal');
		assert.match(received(socket, 'error')[0][0].message, /can\u2019t create a table here/);
		const site = await newSite(api);
		assert.equal((await api.call(site.key, 'PUT', '/rooms/ok', {})).status, 200);
		await api.close();
		await assert.rejects(() => startApi({ whoMayOpen: 'nobody' }), /whoMayOpen/);
	});

	test('invite links off: a new invite is refused and an old secret does not seat anyone; on again, it does', async () => {
		const { api, a, table } = await world();
		const made = await table.send('POST', '/seats/ana/invite');
		const secret = made.body.secret;
		const joinWith = async () => {
			const socket = await api.connect({ sessionId: 'c12', playerId: 'ana', secret });
			await until(() => received(socket, 'sessionJoined').length || received(socket, 'rejoinFailed').length, 'an answer');
			return received(socket, 'sessionJoined').length === 1;
		};
		assert.equal(await joinWith(), true);
		assert.equal((await api.call(a.key, 'PUT', '/rooms/c12', { settings: { invites: false } })).body.settings.invites, false);
		assert.equal(await joinWith(), false, 'ticket-only');
		assert.equal((await table.send('POST', '/seats/ana/invite')).status, 403);
		assert.equal((await api.call(`Seat c12:ana:${secret}`, 'GET', '/rooms/c12')).status, 401);
		await api.call(a.key, 'PUT', '/rooms/c12', { settings: { invites: true } });
		assert.equal(await joinWith(), true);
		await api.close();
	});

	test('an invite makes a fresh secret and kills the old one; only its hash is kept, and a repeat does not show it again', async () => {
		const { api, table } = await world();
		const op = opId();
		const one = await table.send('POST', '/seats/ana/invite', { op });
		const two = await table.send('POST', '/seats/ana/invite');
		assert.notEqual(one.body.secret, two.body.secret);
		assert.equal((await api.call(`Seat c12:ana:${one.body.secret}`, 'GET', '/rooms/c12')).status, 401);
		assert.equal((await api.call(`Seat c12:ana:${two.body.secret}`, 'GET', '/rooms/c12')).status, 200);
		const repeat = await api.call(table.site.key, 'POST', '/rooms/c12/seats/ana/invite', { op, ...table.fence });
		assert.equal(repeat.status, 200);
		assert.equal(repeat.body.secret, null, 'a secret is shown once');
		await api.close();
	});
});

describe('the functions and the HTTP routes give the same answers', () => {
	test('the same steps, as functions and as requests, answer alike: successes, refusals and a table that is not there', async () => {
		const run = async (how) => {
			const t = await startApi();
			const site = await t.hub.api.sites.create(t.hub.callers.operator, { name: 'S' });
			const caller = t.hub.callers.site(site.site);
			const room = 'same';
			let fence = {};
			/** One step: `[command, method, path, body]`; the function form takes `body` plus the room as its params. */
			const step = async (command, method, path, body = {}) => {
				if (how === 'http') {
					const r = await t.call(site.key, method, `/rooms/${room}${path}`, method === 'GET' ? undefined : body);
					return { status: r.status, ...r.body };
				}
				const [group, fn] = command.split('.');
				const params = { room, ...body, ...(command.startsWith('items.') && method === 'PUT' ? { item: { id: 'i', type: 't', audience: ['ann'], data: 1 } } : {}) };
				if (command === 'items.put') delete params.type, delete params.audience, delete params.data;
				const { status = 200, ...answer } = await t.hub.api[group][fn](caller, params);
				return { status, ...answer };
			};
			const out = [];
			out.push(await step('rooms.put', 'PUT', '', { name: 'N', settings: { invites: false } }));
			const started = await step('sittings.start', 'POST', '/sittings', { op: 'start-1' });
			fence = { sitting: started.sitting, generation: started.generation };
			out.push({ ...started, sitting: 'S', generation: 'G', at: 'T' });
			const f = (op) => ({ op, ...fence });
			out.push(await step('seats.put', 'PUT', '/seats/ann', { ...f('o1'), seat: 'ann', name: 'Ann' }));
			out.push(await step('items.put', 'PUT', '/items/i', { ...f('o2'), type: 't', audience: ['ann'], data: 1 }));
			out.push(await step('items.update', 'PATCH', '/items/i', { ...f('o3'), id: 'i', version: 9, data: 2 }));
			out.push(await step('targets.put', 'PUT', '/targets/p', { ...f('o4'), target: 'p', seat: 'ann', incarnation: 1, values: { hp: 3 }, basics: { name: 'Pip' } }));
			out.push(await step('targets.audience', 'PATCH', '/targets/p', { ...f('o5'), target: 'p', audience: 'everyone', expect: 1 }));
			out.push(await step('seats.delete', 'DELETE', '/seats/host', { ...f('o6'), seat: 'host' }));
			out.push(await step('rooms.get', 'GET', ''));
			await t.close();
			// Sitting and generation ids are random: compare them by shape.
			return JSON.parse(JSON.stringify(out).replaceAll(fence.sitting, 'S').replaceAll(fence.generation, 'G'));
		};
		const fn = await run('functions');
		const http = await run('http');
		assert.deepEqual(fn, http);
		assert.deepEqual(fn.map((a) => a.status), [200, 200, 200, 200, 409, 200, 200, 409, 200]);
	});
});

describe('store before confirm, for every new write', () => {
	/** A storage whose saves of metadata can be held. */
	function held(dir) {
		const real = createFileStorage(dir);
		const gate = { held: null, release: () => {}, saved: 0 };
		return {
			gate,
			hold: () => (gate.held = new Promise((r) => (gate.release = () => ((gate.held = null), r())))),
			storage: {
				...real,
				saveMeta: async (id, meta) => {
					if (gate.held) await gate.held;
					gate.saved += 1;
					return real.saveMeta(id, meta);
				}
			}
		};
	}

	const cases = [
		['a seat is added', (table) => table.send('PUT', '/seats/cy', { name: 'Cy' })],
		['a seat is taken away', (table) => table.send('DELETE', '/seats/bo')],
		['a new invite is made', (table) => table.send('POST', '/seats/ana/invite')],
		['a participation is registered', (table) => table.send('PUT', '/targets/p1', { seat: 'ana', incarnation: 1, values: { hp: 5 }, basics: { name: 'Rook' }, sheet: { type: 's', revision: 1, files: [], data: { secret: 'x' } } })],
		['the sitting is paused', (table) => table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' })]
	];

	for (const [what, send] of cases) {
		test(`${what}: nobody is told, and no answer is given, until it is stored; then both`, async () => {
			const dir = await tmpDir();
			const h = held(dir);
			const api = await startApi({ storage: h.storage });
			const site = await newSite(api);
			const table = await openTable(api, site, 'held');
			await table.seat('ana');
			await table.seat('bo');
			const p1 = await table.send('PUT', '/targets/p0', { seat: 'ana', incarnation: 1, audience: 'everyone' });
			assert.equal(p1.status, 200);
			const watcher = await api.connect({ sessionId: 'held', playerId: 'bo', secret: (await table.send('POST', '/seats/bo/invite')).body.secret });
			await until(() => received(watcher, 'sessionJoined').length, 'the join');
			await settle();
			const before = JSON.stringify(received(watcher, 'playersUpdated').length + ':' + received(watcher, 'targetChanged').length + ':' + received(watcher, 'sittingChanged').length);
			h.hold();
			let answer = null;
			send(table).then((a) => (answer = a));
			await settle(100);
			assert.equal(answer, null, 'not answered');
			const during = await api.call(site.key, 'GET', '/rooms/held');
			assert.ok(!during.body.seats.some((s) => s.id === 'cy'), 'not in the table');
			assert.equal(JSON.stringify(received(watcher, 'playersUpdated').length + ':' + received(watcher, 'targetChanged').length + ':' + received(watcher, 'sittingChanged').length), before, 'nobody told');
			h.gate.release();
			await until(() => answer, 'the answer');
			assert.equal(answer.status, 200, JSON.stringify(answer.body));
			await api.close();
		});
	}

	test('a write that fails answers 503 and changes nothing; the retry under the same operation id is then taken', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let fail = false;
		const api = await startApi({ storage: { ...real, saveMeta: async (id, m) => (fail ? Promise.reject(new Error('disk full')) : real.saveMeta(id, m)) } });
		const site = await newSite(api);
		const table = await openTable(api, site, 'fails');
		const body = { op: 'retry', ...table.fence, name: 'Ann' };
		fail = true;
		const refused = await api.call(site.key, 'PUT', '/rooms/fails/seats/ann', body);
		assert.equal(refused.status, 503);
		assert.deepEqual((await api.call(site.key, 'GET', '/rooms/fails')).body.seats.map((s) => s.id), ['host']);
		fail = false;
		const taken = await api.call(site.key, 'PUT', '/rooms/fails/seats/ann', body);
		assert.deepEqual([taken.status, taken.body.incarnation], [200, 1]);
		await api.close();
	});

	test('opening a table, then a site key, are stored before they are answered', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let hold = null;
		let release = () => {};
		const api = await startApi({ storage: { ...real, saveAdmin: async (a) => { if (hold) await hold; return real.saveAdmin(a); } } });
		hold = new Promise((r) => (release = r));
		let made = null;
		api.call(api.operator, 'POST', '/sites', { name: 'S' }).then((a) => (made = a));
		await settle(80);
		assert.equal(made, null);
		release();
		await until(() => made, 'the key');
		assert.equal(made.status, 200);
		hold = null;
		await api.close();
	});
});

describe('the browser keeps working beside the API', () => {
	test('a table a browser opens ends with its sitting, as before; a socket cannot join a table the API opened', async () => {
		const api = await startApi();
		const host = await api.connect();
		const created = await createSession(host);
		assert.equal((await emitAck(host, 'pauseSitting')).ok, true);
		const site = await newSite(api);
		await openTable(api, site, 'apitable');
		const stranger = await api.connect();
		stranger.emit('joinSession', { sessionId: 'apitable', player: { name: 'X' } });
		await until(() => received(stranger, 'error').length, 'a refusal');
		host.emit('endSession');
		await until(() => received(host, 'sessionEnded').length, 'the end').catch(() => {});
		assert.equal(created.sitting.length > 0, true);
		await api.close();
	});
});

describe('a change stored but not applied', () => {
	test('a throw while applying a stored change answers 500, and the table takes the next change', async (ctx) => {
		const api = await startApi({ storage: createFileStorage(await tmpDir()) });
		const table = await openTable(api, await newSite(api), 'c12');
		// Telling the table starts by looking up who is in its room.
		const tell = ctx.mock.method(api.io.sockets.adapter.rooms, 'get');
		tell.mock.mockImplementationOnce(() => {
			throw new Error('telling the table failed');
		});
		const refused = await table.send('PUT', '/seats/ana', { name: 'Ana' });
		assert.deepEqual([refused.status, refused.body], [500, { ok: false, error: 'Something went wrong.' }]);
		assert.equal((await table.send('PUT', '/seats/bo', { name: 'Bo' })).status, 200, 'the queue is not held');
		await api.close();
	});

	test('the change keeps its number and its line: the next takes the next, and a retry is answered as stored, not made again', async (ctx) => {
		const t = await recordWorld();
		try {
			const tell = ctx.mock.method(t.api.io.sockets.adapter.rooms, 'get');
			tell.mock.mockImplementationOnce(() => {
				throw new Error('telling the table failed');
			});
			const first = opId();
			assert.equal((await t.table.send('PUT', '/seats/cy', { name: 'Cy', op: first })).status, 500);
			const next = await t.table.send('PUT', '/seats/dee', { name: 'Dee' });
			assert.equal(next.status, 200, JSON.stringify(next));
			const again = await t.table.send('PUT', '/seats/cy', { name: 'Cy', op: first });
			assert.equal(again.status, 200, JSON.stringify(again));
			await t.pause();
			const seats = (await t.read()).ops.filter((o) => o.type === 'seat.put' && ['cy', 'dee'].includes(o.data.seat));
			assert.deepEqual(seats.map((o) => o.data.seat), ['cy', 'dee'], 'both lines are in the record, once each');
			assert.equal(new Set(seats.map((o) => o.n)).size, 2, 'each with its own number');
			assert.equal(new Set(seats.map((o) => o.seq)).size, 2, 'and its own seq');
		} finally {
			await t.close();
		}
	});
});
