import { test, describe, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable, opId } from '../apiFixtures.js';
import { received, createSession } from '../fixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';

/** @type {Array<{ close: () => Promise<void> }>} */
const started = [];
after(async () => {
	for (const api of started) await api.close();
	await removeTmpDirs();
});
/** A hub with its API, closed when the file is done. @param {Record<string, any>} [options] */
async function open(options) {
	const api = await startApi(options);
	started.push(api);
	return api;
}

const BASE = '/api';
const ORIGIN = 'http://portal.test';

/**
 * One request as a browser makes it: a cookie and an Origin, or neither. `answer.cookie` is the cookie a response sets. `headers`
 * adds any other (a proxy's `x-forwarded-proto`); `address` is the client's,
 * as the Node mount passes them.
 */
async function browser(api, method, path, { body, cookie, origin = ORIGIN, authorization, headers: more = {}, address } = {}) {
	const headers = { 'content-type': 'application/json', ...more };
	if (cookie) headers.cookie = cookie;
	if (origin) headers.origin = origin;
	if (authorization) headers.authorization = authorization;
	const response = await api.hub.handler(new Request(`${ORIGIN}${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { base: BASE, address });
	const set = response.headers.get('set-cookie');
	return { status: response.status, body: await response.json(), set, cookie: set ? set.split(';')[0] : undefined };
}

/** The host link of a table the operator opened, as its page sends it. */
async function hostLink(api, room) {
	await api.call(api.operator, 'PUT', `/rooms/${room}`, { name: 'A table' });
	const made = await api.call(api.operator, 'POST', `/rooms/${room}/seats/host/invite`, { op: opId() });
	return `${room}:host:${made.body.secret}`;
}
const signIn = (api, credential, more) => browser(api, 'POST', '/session', { body: { credential }, ...more });

describe('operator and host browser sessions', () => {
	test('the operator key starts an opaque session, and signing out revokes it', async () => {
		const api = await open();
		const signedIn = await signIn(api, api.operator);
		const { cookie } = signedIn;
		assert.match(signedIn.set, /^portal_operator=.*; Path=\/;.*HttpOnly.*SameSite=Strict/);
		assert.ok(!signedIn.set.includes(api.operator));
		assert.deepEqual((await browser(api, 'GET', '/session', { cookie })).body, { ok: true, role: 'operator', rooms: [] });
		assert.equal((await browser(api, 'PUT', '/rooms/t1', { body: { name: 'A table' }, cookie })).status, 200);
		assert.equal((await browser(api, 'GET', '/rooms', { cookie })).body.rooms.length, 1);
		assert.equal((await browser(api, 'DELETE', '/session', { cookie, origin: 'https://other.test' })).status, 403);
		await browser(api, 'DELETE', '/session', { cookie });
		assert.equal((await browser(api, 'GET', '/rooms', { cookie })).status, 401);
		assert.equal((await browser(api, 'GET', '/session')).status, 401);
		assert.equal((await browser(api, 'GET', '/rooms')).status, 401);
	});

	test('a wrong key, a site key, a player\u2019s link and an unknown credential sign nobody in', async () => {
		const api = await open();
		const site = await newSite(api);
		const table = await openTable(api, site, 'c12');
		await table.seat('ana');
		const player = await table.send('POST', '/seats/ana/invite', {});
		for (const credential of ['dco_wrong', site.key, `c12:ana:${player.body.secret}`, 'nonsense', '']) {
			const refused = await signIn(api, credential);
			assert.equal(refused.status, 401, credential);
			assert.equal(refused.set, null);
		}
		assert.equal((await browser(api, 'POST', '/session', { body: {} })).status, 401);
	});

	test('a host link becomes an HttpOnly, SameSite=Strict cookie that holds nothing of it, and ends by signing out', async () => {
		const api = await open();
		const link = await hostLink(api, 't1');
		const signedIn = await signIn(api, link);
		assert.equal(signedIn.status, 200);
		assert.match(signedIn.set, /HttpOnly/);
		assert.match(signedIn.set, /SameSite=Strict/);
		assert.match(signedIn.set, new RegExp(`Path=${BASE}(;|$)`));
		assert.ok(!signedIn.set.includes(link.split(':')[2]), 'the secret is not in the cookie');
		assert.ok(!JSON.stringify(signedIn.body).includes(link.split(':')[2]));
		assert.deepEqual((await browser(api, 'GET', '/session', { cookie: signedIn.cookie })).body, { ok: true, role: 'host', rooms: ['t1'] });
		const admin = await signIn(api, api.operator);
		assert.deepEqual((await browser(api, 'GET', '/session', { cookie: `${admin.cookie}; ${signedIn.cookie}` })).body, { ok: true, role: 'operator', rooms: ['t1'] });
		await browser(api, 'DELETE', '/session', { cookie: signedIn.cookie });
		assert.equal((await browser(api, 'GET', '/rooms/t1', { cookie: signedIn.cookie })).status, 401);
	});

	test('a browser signed in to several tables manages each of them, and a sign-in to one leaves the others alone', async () => {
		const api = await open();
		const [one, two] = [await hostLink(api, 't1'), await hostLink(api, 't2')];
		const first = (await signIn(api, one)).cookie;
		const second = (await signIn(api, two, { cookie: first })).cookie;
		assert.notEqual(first.split('=')[0], second.split('=')[0], 'a cookie for each table');
		const both = `${first}; ${second}`;
		assert.deepEqual((await browser(api, 'GET', '/session', { cookie: both })).body, { ok: true, role: 'host', rooms: ['t1', 't2'] });
		for (const room of ['t1', 't2']) {
			assert.equal((await browser(api, 'GET', `/rooms/${room}`, { cookie: both })).status, 200);
			assert.equal((await browser(api, 'POST', `/rooms/${room}/sittings`, { cookie: both, body: { op: opId() } })).status, 200, `${room} is written to`);
		}
		// Signed in again to one: its old token ends, the other table's stays
		const again = (await signIn(api, one, { cookie: both })).cookie;
		assert.equal((await browser(api, 'GET', '/rooms/t1', { cookie: both })).status, 401);
		assert.equal((await browser(api, 'GET', '/rooms/t1', { cookie: `${again}; ${second}` })).status, 200);
		assert.equal((await browser(api, 'GET', '/rooms/t2', { cookie: `${again}; ${second}` })).status, 200);
		// A token opens its own table, whatever the cookie is called
		const [name] = second.split('=');
		const renamed = `${name}=${again.split('=')[1]}`;
		assert.equal((await browser(api, 'GET', '/rooms/t2', { cookie: renamed })).status, 404);
		assert.equal((await browser(api, 'GET', '/session', { cookie: renamed })).status, 401);
		// Signing out ends them all, and takes every cookie off the browser
		const out = await api.hub.handler(new Request(`${ORIGIN}${BASE}/session`, { method: 'DELETE', headers: { cookie: `${again}; ${second}`, origin: ORIGIN } }), { base: BASE });
		assert.deepEqual(out.headers.getSetCookie().map((c) => c.split(';')[0]), [`${again.split('=')[0]}=`, `${name}=`]);
		for (const room of ['t1', 't2']) assert.equal((await browser(api, 'GET', `/rooms/${room}`, { cookie: `${again}; ${second}` })).status, 401);
	});

	test('a browser writes only from the Portal\u2019s own origin; an Authorization header does not need one', async () => {
		const api = await open();
		const put = { name: 'A table' };
		const admin = await signIn(api, api.operator);
		for (const origin of ['https://evil.test', null]) {
			assert.equal((await browser(api, 'PUT', '/rooms/t1', { body: put, cookie: admin.cookie, origin })).status, 403);
			assert.equal((await signIn(api, 'c12:host:x', { origin })).status, 403);
		}
		assert.equal((await browser(api, 'GET', '/rooms', { cookie: admin.cookie, origin: null })).status, 200);
		assert.equal((await browser(api, 'PUT', '/rooms/t2', { body: put, origin: null, authorization: `Bearer ${api.operator}` })).status, 200);
		const { cookie } = await signIn(api, await hostLink(api, 't3'));
		const start = (origin) => browser(api, 'POST', '/rooms/t3/sittings', { cookie, origin, body: { op: opId() } });
		assert.equal((await start('https://evil.test')).status, 403);
		assert.equal((await start(ORIGIN)).status, 200);
	});

	test('a host link signs in as that table\u2019s host and reaches nothing of the operator\u2019s', async () => {
		const api = await open();
		const site = await newSite(api);
		const table = await openTable(api, site, 'c12');
		const made = await table.send('POST', '/seats/host/invite', {});
		const login = await browser(api, 'POST', '/session', { body: { credential: `c12:host:${made.body.secret}` } });
		assert.deepEqual(login.body, { ok: true, role: 'host', room: 'c12' });
		const { cookie } = login;
		assert.equal((await browser(api, 'GET', '/rooms/c12', { cookie })).status, 200);
		// Away from its own table the cookie stands for nobody
		assert.equal((await browser(api, 'GET', '/rooms', { cookie })).status, 401);
		assert.equal((await browser(api, 'GET', '/sites', { cookie })).status, 401);
		assert.equal((await browser(api, 'POST', '/sites', { cookie, body: { name: 'x' } })).status, 401);
		assert.equal((await browser(api, 'PATCH', '/rooms/c12', { cookie, body: { op: opId(), state: 'closed' } })).status, 403);
		assert.equal((await browser(api, 'DELETE', '/rooms/c12', { cookie })).status, 403);
		const paused = await browser(api, 'PATCH', `/rooms/c12/sittings/${table.sitting}`, { cookie, body: { op: opId(), ...table.fence, state: 'paused' } });
		assert.equal(paused.status, 200);
		// A new invite for the host makes the old link, and so the cookie made from it, worthless.
		const again = await table.send('POST', '/seats/host/invite', {}).catch(() => null);
		assert.equal(again?.status, 409, 'a paused sitting takes no invite');
		// On a table a site runs, the site resumes the sitting: the host's Resume is refused.
		assert.equal((await browser(api, 'PATCH', `/rooms/c12/sittings/${table.sitting}`, { cookie, body: { op: opId(), ...table.fence, state: 'active' } })).status, 403);
		const resumed = await browser(api, 'PATCH', `/rooms/c12/sittings/${table.sitting}`, { authorization: `Bearer ${site.key}`, body: { op: opId(), ...table.fence, state: 'active' } });
		assert.equal(resumed.status, 200);
		const next = { sitting: table.sitting, generation: resumed.body.generation };
		const fresh = await browser(api, 'POST', '/rooms/c12/seats/host/invite', { authorization: `Bearer ${site.key}`, body: { op: opId(), ...next } });
		assert.equal(fresh.status, 200);
		assert.equal((await browser(api, 'GET', '/rooms/c12', { cookie })).status, 401);
	});
});

describe('section 8: settings of a table', () => {
	test('a table opens with the defaults, a site\u2019s without auto-delete, and each setting changes by PUT', async () => {
		const api = await open();
		const site = await newSite(api);
		const mine = await api.call(api.operator, 'PUT', '/rooms/mine', { name: 'Mine' });
		assert.deepEqual(mine.body.settings, { invites: true, privateForGuests: true, autoEndDays: 30, autoDeleteDays: 180, ruleset: null });
		const theirs = await api.call(site.key, 'PUT', '/rooms/theirs', { name: 'Theirs' });
		assert.deepEqual(theirs.body.settings, { invites: true, privateForGuests: true, autoEndDays: 30, autoDeleteDays: null, ruleset: null });
		const changed = await api.call(api.operator, 'PUT', '/rooms/mine', { settings: { autoEndDays: null, autoDeleteDays: 7, privateForGuests: false, invites: false } });
		assert.deepEqual(changed.body.settings, { invites: false, privateForGuests: false, autoEndDays: null, autoDeleteDays: 7, ruleset: null });
		assert.deepEqual((await api.call(api.operator, 'GET', '/rooms/mine')).body.settings, changed.body.settings);
		for (const bad of [{ autoEndDays: 0 }, { autoEndDays: 1.5 }, { autoDeleteDays: '30' }, { autoEndDays: 99999 }, { privateForGuests: 'no' }, { other: true }]) {
			assert.equal((await api.call(api.operator, 'PUT', '/rooms/mine', { settings: bad })).status, 400, JSON.stringify(bad));
		}
	});

	test('the server\u2019s defaults are options; they are whole days or null', async () => {
		const api = await open({ autoEndDays: 3, autoDeleteDays: null });
		const opened = await api.call(api.operator, 'PUT', '/rooms/t1', { name: 'T' });
		assert.equal(opened.body.settings.autoEndDays, 3);
		assert.equal(opened.body.settings.autoDeleteDays, null);
		await assert.rejects(startApi({ autoEndDays: 0 }), /whole days or null/);
	});

	test('a sitting with no activity ends by itself, a table with no change is deleted, and a site\u2019s record is kept', async () => {
		const api = await open();
		const site = await newSite(api);
		const mine = await openTable(api, { key: api.operator, id: null }, 'mine');
		const theirs = await openTable(api, site, 'theirs', { settings: { autoDeleteDays: 45 } });
		const day = 24 * 60 * 60 * 1000;
		const now = Date.now();
		assert.deepEqual(await api.hub.sweep(now + 29 * day), { ended: [], deleted: [] });
		const first = await api.hub.sweep(now + 31 * day);
		assert.deepEqual(first.ended.sort(), ['mine', 'theirs']);
		assert.equal((await api.call(api.operator, 'GET', '/rooms/mine')).body.state, 'ended');
		assert.equal((await api.call(api.operator, 'GET', `/rooms/mine/sittings/${mine.sitting}/record`)).body.state, 'ended');
		// Ending was activity: the delete counts its days from then. A site's ended sitting whose record is not acknowledged keeps
		// its table (section 4); the operator's table has no site to take its record, and is deleted all the same.
		assert.deepEqual((await api.hub.sweep(now + 20 * day)).deleted, []);
		assert.deepEqual((await api.hub.sweep(Date.now() + 44 * day)).deleted, []);
		assert.deepEqual((await api.hub.sweep(Date.now() + 181 * day)).deleted, ['mine']);
		assert.equal((await api.call(api.operator, 'GET', '/rooms/mine')).status, 410);
		// The site's ended sitting is not acknowledged: the table stays however old, until it is.
		assert.deepEqual((await api.hub.sweep(Date.now() + 190 * day)).deleted, []);
		const header = (await api.call(site.key, 'GET', `/rooms/theirs/sittings/${theirs.sitting}/record`)).body;
		await api.call(site.key, 'POST', `/rooms/theirs/sittings/${theirs.sitting}/ack`, { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest });
		assert.deepEqual((await api.hub.sweep(Date.now() + 46 * day)).deleted, ['theirs']);
	});

	test('the sweep and the list load no table that is not due: a stored table stays out of memory and out of the limits', async () => {
		const dir = await tmpDir();
		const first = await startApi({ storage: createFileStorage(dir) });
		await openTable(first, { key: first.operator, id: null }, 'one');
		await openTable(first, { key: first.operator, id: null }, 'two');
		await first.hub.flush();
		await first.close();
		const api = await open({ storage: createFileStorage(dir), limits: { sessions: 1, addressShare: 1 } });
		assert.deepEqual(await api.hub.sweep(), { ended: [], deleted: [] });
		const listed = await api.call(api.operator, 'GET', '/rooms');
		assert.deepEqual(listed.body.rooms.map((/** @type {any} */ r) => [r.room, r.state]).sort(), [['one', 'active'], ['two', 'active']], 'each with where it stands');
		// Neither is held: a browser may still open the one table this hub allows.
		const created = await createSession(await api.connect());
		assert.ok(created.sessionId);
	});

	test('private messages and rolls follow the table\u2019s own setting', async () => {
		const api = await open();
		const opened = await api.call(api.operator, 'PUT', '/rooms/t1', { name: 'T', settings: { privateForGuests: false } });
		assert.equal(opened.body.settings.privateForGuests, false);
		const table = await openTable(api, { key: api.operator, id: null }, 't2');
		await table.seat('ana');
		const [host, ana] = await Promise.all(['host', 'ana'].map((seat) => sit(api, table, seat)));
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'only to Ana', to: ['ana'] });
		await until(() => received(ana, 'chatMessage').length, 'the private message');
		await api.call(api.operator, 'PUT', '/rooms/t2', { settings: { privateForGuests: false } });
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'again only to Ana', to: ['ana'] });
		await until(() => received(host, 'error').length, 'the refusal');
		assert.match(received(host, 'error')[0][0].message, /off for guests/);
		assert.equal(received(ana, 'chatMessage').length, 1);
	});

	test('a table that needs a newer contract than this Portal keeps is refused before anyone joins', async () => {
		const api = await open();
		assert.equal((await api.call(null, 'GET', '/portal')).body.contract, 1);
		const refused = await api.call(api.operator, 'PUT', '/rooms/future', { name: 'F', settings: { contract: 2 } });
		assert.equal(refused.status, 409);
		assert.match(refused.body.error, /contract version 2/);
		assert.equal((await api.call(api.operator, 'GET', '/rooms/future')).status, 404, 'no table was opened');
		assert.equal((await api.call(api.operator, 'PUT', '/rooms/future', { name: 'F', settings: { contract: 1 } })).status, 200);
		assert.equal((await api.call(api.operator, 'PUT', '/rooms/future', { settings: { contract: 3 } })).status, 409);
		assert.equal((await api.call(api.operator, 'PUT', '/rooms/future', { settings: { contract: 0 } })).status, 400);
		const imported = await api.call(api.operator, 'PUT', '/rooms/later/export', { settings: { contract: 2 } });
		assert.ok([400, 409].includes(imported.status));
		assert.equal((await api.call(api.operator, 'GET', '/rooms/later')).status, 404);
	});

	test('people playing keep a sitting going, also across a restart: messages and a seat leaving are activity', async () => {
		const dir = await tmpDir();
		const start = () => startApi({ storage: createFileStorage(dir) });
		let api = await start();
		const table = await openTable(api, { key: api.operator, id: null }, 'played');
		await table.seat('ana');
		const lastWrite = Date.now();
		const ana = await sit(api, table, 'ana');
		await new Promise((r) => setTimeout(r, 150));
		ana.emit('sendChat', { op: crypto.randomUUID(), text: 'still here' });
		await until(() => received(ana, 'chatMessage').length, 'the message');
		ana.disconnect();
		await api.hub.flush();
		await api.close();
		api = await start();
		const day = 24 * 60 * 60 * 1000;
		// No write for thirty days and a little more, but people were at the table after the last one.
		assert.deepEqual((await api.hub.sweep(lastWrite + 30 * day + 50)).ended, []);
		assert.deepEqual((await api.hub.sweep(Date.now() + 31 * day)).ended, ['played']);
		await api.close();
	});
});

/** Sit at an API table with the seat's invite link, as the Portal page does with the link's fragment. */
async function sit(api, table, seat) {
	const made = await table.api.call(api.operator, 'POST', `/rooms/${table.room}/seats/${seat}/invite`, { op: opId(), ...table.fence });
	const socket = await api.connect({ sessionId: table.room, playerId: seat, secret: made.body.secret });
	await until(() => received(socket, 'sessionJoined').length, 'the seat');
	return socket;
}

describe('the sign-in, hardened', () => {
	test('behind a proxy that ends TLS, the page\u2019s https origin signs in and writes, and the cookie is Secure', async () => {
		const api = await open();
		const proxied = { 'x-forwarded-proto': 'https' };
		const signedIn = await signIn(api, await hostLink(api, 't1'), { origin: 'https://portal.test', headers: proxied });
		assert.equal(signedIn.status, 200);
		assert.match(signedIn.set, /; Secure/);
		const start = (origin, headers) => browser(api, 'POST', '/rooms/t1/sittings', { body: { op: opId() }, cookie: signedIn.cookie, origin, headers });
		// Without the proxy's word the request is plain http, and an https origin is another one.
		assert.equal((await start('https://portal.test')).status, 403);
		assert.equal((await start('https://evil.test', proxied)).status, 403);
		assert.equal((await start('https://portal.test', proxied)).status, 200);
	});

	test('a sign-in ends the one the browser had before: an old token never carries over', async () => {
		const api = await open();
		const link = await hostLink(api, 't1');
		const first = await signIn(api, link);
		const second = await signIn(api, link, { cookie: first.cookie });
		assert.equal(second.status, 200);
		assert.notEqual(second.cookie, first.cookie);
		assert.equal((await browser(api, 'GET', '/rooms/t1', { cookie: first.cookie })).status, 401);
		assert.equal((await browser(api, 'GET', '/rooms/t1', { cookie: second.cookie })).status, 200);
	});

	test('sign-ins are limited by address, as joins are', async () => {
		const api = await open({ limits: { joinSession: { burst: 2, perSecond: 0.001 } } });
		const link = await hostLink(api, 't1');
		assert.equal((await signIn(api, link, { address: '10.0.0.1' })).status, 200);
		assert.equal((await signIn(api, link, { address: '10.0.0.1' })).status, 200);
		const third = await signIn(api, link, { address: '10.0.0.1' });
		assert.equal(third.status, 429);
		assert.equal(third.set, null);
		assert.equal((await signIn(api, link, { address: '10.0.0.2' })).status, 200);
	});

	test('the operator hands a host link before the first Start, and between sittings', async () => {
		const api = await open();
		await api.call(api.operator, 'PUT', '/rooms/early', { name: 'Early' });
		const made = await api.call(api.operator, 'POST', '/rooms/early/seats/host/invite', { op: opId() });
		assert.equal(made.status, 200, JSON.stringify(made.body));
		const login = await browser(api, 'POST', '/session', { body: { credential: `early:host:${made.body.secret}` } });
		assert.deepEqual(login.body, { ok: true, role: 'host', room: 'early' });
		// The host starts the first sitting from the link.
		const started = await browser(api, 'POST', '/rooms/early/sittings', { cookie: login.cookie, body: { op: opId() } });
		assert.equal(started.status, 200);
		// During a sitting a link names it, also while it is paused
		assert.equal((await api.call(api.operator, 'POST', '/rooms/early/seats/host/invite', { op: opId() })).status, 400);
		const fence = { sitting: started.body.sitting, generation: started.body.generation };
		await api.call(api.operator, 'PATCH', `/rooms/early/sittings/${fence.sitting}`, { op: opId(), ...fence, state: 'paused' });
		assert.equal((await api.call(api.operator, 'POST', '/rooms/early/seats/host/invite', { op: opId(), ...fence })).status, 200);
		await api.call(api.operator, 'PATCH', `/rooms/early/sittings/${fence.sitting}`, { op: opId(), ...fence, state: 'ended' });
		assert.equal((await api.call(api.operator, 'POST', '/rooms/early/seats/host/invite', { op: opId() })).status, 200);
	});
});

describe('the events feed: what was said and rolled, as each reader may see it', () => {
	test('a seat reads the public ones and its own private ones; the operator the public ones; after=n reads on', async () => {
		const api = await open();
		const site = await newSite(api);
		const table = await openTable(api, site, 'talk');
		await table.seat('ana');
		await table.seat('bo');
		const [host, ana, bo] = await Promise.all(['host', 'ana', 'bo'].map((seat) => sit(api, table, seat)));
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'welcome' });
		await until(() => received(bo, 'chatMessage').length === 1, 'the public message');
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'MK_SECRET for Ana', to: ['ana'] });
		await until(() => received(ana, 'chatMessage').length === 2, 'the private message');
		bo.emit('requestDiceRoll', { expression: '1d6' });
		await until(() => received(ana, 'diceRollResult').length === 1, 'the public roll');
		host.emit('requestDiceRoll', { expression: '1d20', to: ['bo'] });
		await until(() => received(bo, 'diceRollResult').length === 2, 'the private roll');
		const seatKey = async (seat) => `Seat talk:${seat}:${(await table.send('POST', `/seats/${seat}/invite`)).body.secret}`;
		const read = async (key, after) => (await api.call(key, 'GET', `/rooms/talk/events${after === undefined ? '' : `?after=${after}`}`)).body;

		const asAna = await read(await seatKey('ana'));
		assert.deepEqual(asAna.events.map((e) => [e.type, e.seat, e.data.text ?? e.data.expression]), [['chat', 'host', 'welcome'], ['chat', 'host', 'MK_SECRET for Ana'], ['roll', 'bo', '1d6']]);
		const asBo = await read(await seatKey('bo'));
		assert.deepEqual(asBo.events.map((e) => [e.type, e.data.text ?? e.data.expression]), [['chat', 'welcome'], ['roll', '1d6'], ['roll', '1d20']]);
		assert.ok(!JSON.stringify(asBo).includes('MK_SECRET'), 'a private message is never served outside its audience');
		const asSite = await read(site.key);
		assert.ok(!JSON.stringify(asSite).includes('MK_SECRET'));
		assert.deepEqual(asSite.events.map((e) => [e.type, e.data.text ?? e.data.expression]), [['chat', 'welcome'], ['roll', '1d6']]);
		assert.equal((await read(await seatKey('host'))).events.length, 4);
		// Numbers rise and are unique; after=n gives what came later.
		const ids = asAna.events.map((e) => e.id);
		assert.deepEqual([...ids].sort((a, b) => a - b), ids);
		assert.equal(new Set(ids).size, ids.length);
		assert.deepEqual((await read(site.key, asSite.events[0].id)).events.map((e) => e.type), ['roll']);
		assert.equal((await api.call(site.key, 'GET', '/rooms/talk/events?after=soon')).status, 400);
		const other = await newSite(api, 'Other');
		assert.equal((await api.call(other.key, 'GET', '/rooms/talk/events')).status, 404);
		assert.equal((await api.call(null, 'GET', '/rooms/talk/events')).status, 401);
	});
});

describe('a table the sweep loads', () => {
	test('is let go once its sitting has ended, not held until the empty timer', async () => {
		const dir = await tmpDir();
		const first = await open({ storage: createFileStorage(dir) });
		const site = await newSite(first);
		await openTable(first, site, 'due1');
		await first.hub.flush();
		await first.close();
		started.splice(started.indexOf(first), 1);
		const real = createFileStorage(dir);
		let loads = 0;
		const api = await open({ storage: { ...real, load: (/** @type {string} */ id) => ((loads += 1), real.load(id)) } });
		assert.deepEqual((await api.hub.sweep(Date.now() + 31 * 24 * 60 * 60 * 1000)).ended, ['due1']);
		await api.hub.flush();
		const before = loads;
		assert.equal((await api.call(site.key, 'GET', '/rooms/due1')).body.state, 'ended');
		assert.equal(loads, before + 1, 'read from storage again: the sweep did not keep it');
	});
});

describe('activity is what was stored', () => {
	test('a write that could not be stored is no activity: the sitting still ends by itself', async () => {
		const real = createFileStorage(await tmpDir());
		let failing = false;
		const storage = { ...real, saveMeta: (...a) => (failing ? Promise.reject(new Error('disk full')) : real.saveMeta(...a)) };
		const api = await startApi({ storage });
		const site = await newSite(api);
		const table = await openTable(api, site, 'idle');
		await api.hub.flush();
		const day = 24 * 60 * 60 * 1000;
		mock.timers.enable({ apis: ['Date'], now: Date.now() + 31 * day });
		try {
			failing = true;
			assert.equal((await table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: {} })).status, 503);
			failing = false;
			assert.deepEqual((await api.hub.sweep(Date.now())).ended, ['idle']);
		} finally {
			mock.timers.reset();
		}
		await api.close();
	});
});

describe('a settings change in its turn', () => {
	test('a write queued behind a rename stores the new name, so a restart keeps it', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		/** @type {Promise<void>|null} */
		let held = null;
		let release = () => {};
		let entered = false;
		const storage = { ...real, saveMeta: async (...a) => { if (held) { entered = true; const h = held; held = null; await h; } return real.saveMeta(...a); } };
		const api = await startApi({ storage });
		const site = await newSite(api);
		const table = await openTable(api, site, 'named', { name: 'Old' });
		await api.hub.flush();
		held = new Promise((r) => (release = r));
		const renamed = api.call(site.key, 'PUT', '/rooms/named', { name: 'New' });
		await until(() => entered, 'the rename to be storing');
		const written = table.send('PUT', '/items/note', { type: 'handout', audience: 'host', data: {} });
		release();
		assert.equal((await renamed).status, 200);
		assert.equal((await written).status, 200);
		await api.hub.flush();
		await api.close();
		const again = await startApi({ storage: createFileStorage(dir) });
		assert.equal((await again.call(again.operator, 'GET', '/rooms/named')).body.name, 'New');
		await again.close();
	});
});
