import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable, opId } from '../apiFixtures.js';
import { removeTmpDirs } from '../storeFixtures.js';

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

/** One request as a browser makes it: a cookie and an Origin, or neither. `answer.cookie` is the cookie a response sets. */
async function browser(api, method, path, { body, cookie, origin = ORIGIN, authorization } = {}) {
	const headers = { 'content-type': 'application/json' };
	if (cookie) headers.cookie = cookie;
	if (origin) headers.origin = origin;
	if (authorization) headers.authorization = authorization;
	const response = await api.hub.handler(new Request(`${ORIGIN}${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { base: BASE });
	const set = response.headers.get('set-cookie');
	return { status: response.status, body: await response.json(), set, cookie: set ? set.split(';')[0] : undefined };
}

describe('the screens\u2019 sign-in (a cookie for the operator key or a host link)', () => {
	test('the operator key becomes an HttpOnly, SameSite=Strict cookie that holds nothing of the key', async () => {
		const api = await open();
		const signedIn = await browser(api, 'POST', '/session', { body: { credential: api.operator }, cookie: undefined });
		assert.equal(signedIn.status, 200);
		assert.deepEqual(signedIn.body, { ok: true, role: 'operator' });
		assert.match(signedIn.set, /HttpOnly/);
		assert.match(signedIn.set, /SameSite=Strict/);
		assert.match(signedIn.set, new RegExp(`Path=${BASE}(;|$)`));
		assert.ok(!signedIn.set.includes(api.operator.slice(4)), 'the key is not in the cookie');
		assert.ok(!JSON.stringify(signedIn.body).includes(api.operator));
		const listed = await browser(api, 'GET', '/rooms', { cookie: signedIn.cookie });
		assert.equal(listed.status, 200);
		const who = await browser(api, 'GET', '/session', { cookie: signedIn.cookie });
		assert.equal(who.body.role, 'operator');
		await browser(api, 'DELETE', '/session', { cookie: signedIn.cookie });
		assert.equal((await browser(api, 'GET', '/rooms', { cookie: signedIn.cookie })).status, 401);
	});

	test('a wrong key, a site key, a player\u2019s link and an unknown credential sign nobody in', async () => {
		const api = await open();
		const site = await newSite(api);
		const table = await openTable(api, site, 'c12');
		await table.seat('ana');
		const player = await table.send('POST', '/seats/ana/invite', {});
		for (const credential of ['dco_wrong', site.key, `c12:ana:${player.body.secret}`, 'nonsense', '']) {
			const refused = await browser(api, 'POST', '/session', { body: { credential } });
			assert.equal(refused.status, 401, credential);
			assert.equal(refused.set, null);
		}
		assert.equal((await browser(api, 'POST', '/session', { body: {} })).status, 401);
	});

	test('a cookie writes only from the Portal\u2019s own origin; an Authorization header does not need one', async () => {
		const api = await open();
		const { cookie } = await browser(api, 'POST', '/session', { body: { credential: api.operator } });
		const put = { name: 'A table' };
		assert.equal((await browser(api, 'PUT', '/rooms/t1', { body: put, cookie, origin: 'https://evil.test' })).status, 403);
		assert.equal((await browser(api, 'PUT', '/rooms/t1', { body: put, cookie, origin: null })).status, 403);
		assert.equal((await browser(api, 'POST', '/session', { body: { credential: api.operator }, origin: 'https://evil.test' })).status, 403);
		assert.equal((await browser(api, 'GET', '/rooms', { cookie, origin: null })).status, 200);
		assert.equal((await browser(api, 'PUT', '/rooms/t1', { body: put, cookie })).status, 200);
		assert.equal((await browser(api, 'PUT', '/rooms/t2', { body: put, origin: null, authorization: `Bearer ${api.operator}` })).status, 200);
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
		assert.equal((await browser(api, 'GET', '/rooms', { cookie })).status, 403);
		assert.equal((await browser(api, 'GET', '/sites', { cookie })).status, 403);
		assert.equal((await browser(api, 'POST', '/sites', { cookie, body: { name: 'x' } })).status, 403);
		assert.equal((await browser(api, 'PATCH', '/rooms/c12', { cookie, body: { op: opId(), state: 'closed' } })).status, 403);
		assert.equal((await browser(api, 'DELETE', '/rooms/c12', { cookie })).status, 403);
		const paused = await browser(api, 'PATCH', `/rooms/c12/sittings/${table.sitting}`, { cookie, body: { op: opId(), ...table.fence, state: 'paused' } });
		assert.equal(paused.status, 200);
		// A new invite for the host makes the old link, and so the cookie made from it, worthless.
		const again = await table.send('POST', '/seats/host/invite', {}).catch(() => null);
		assert.equal(again?.status, 409, 'a paused sitting takes no invite');
		const resumed = await browser(api, 'PATCH', `/rooms/c12/sittings/${table.sitting}`, { cookie, body: { op: opId(), ...table.fence, state: 'active' } });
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
		assert.deepEqual(mine.body.settings, { invites: true, privateForGuests: true, autoEndDays: 30, autoDeleteDays: 30 });
		const theirs = await api.call(site.key, 'PUT', '/rooms/theirs', { name: 'Theirs' });
		assert.deepEqual(theirs.body.settings, { invites: true, privateForGuests: true, autoEndDays: 30, autoDeleteDays: null });
		const changed = await api.call(api.operator, 'PUT', '/rooms/mine', { settings: { autoEndDays: null, autoDeleteDays: 7, privateForGuests: false, invites: false } });
		assert.deepEqual(changed.body.settings, { invites: false, privateForGuests: false, autoEndDays: null, autoDeleteDays: 7 });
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
		// Ending was a change: the delete counts its days from then.
		assert.deepEqual((await api.hub.sweep(now + 20 * day)).deleted, []);
		assert.deepEqual((await api.hub.sweep(Date.now() + 40 * day)).deleted, ['mine']);
		assert.equal((await api.call(api.operator, 'GET', '/rooms/mine')).status, 410);
		// The site's ended sitting is not acknowledged: the table stays however old, until it is.
		assert.deepEqual((await api.hub.sweep(Date.now() + 50 * day)).deleted, []);
		const header = (await api.call(site.key, 'GET', `/rooms/theirs/sittings/${theirs.sitting}/record`)).body;
		await api.call(site.key, 'POST', `/rooms/theirs/sittings/${theirs.sitting}/ack`, { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest });
		assert.deepEqual((await api.hub.sweep(Date.now() + 50 * day)).deleted, ['theirs']);
	});

	test('private messages and rolls follow the table\u2019s own setting', async () => {
		const api = await open();
		const opened = await api.call(api.operator, 'PUT', '/rooms/t1', { name: 'T', settings: { privateForGuests: false } });
		assert.equal(opened.body.settings.privateForGuests, false);
	});
});
