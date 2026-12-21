// What a review of accounts on a standalone Portal found, each held here: the redirect after sign-in, a flow cookie the browser was
// given by someone else, a sign-in that leaves the old session alive, which credential a browser holding two asks with, seats that
// become a person's only when they say so, bound seats when the people file cannot be read, and the cap on one person's tables.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createSession, once, until, received } from '../fixtures.js';
import { openTable, apiOf } from '../apiFixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startAccounts } from './fixtures.js';
import * as itch from '../../../src/lib/server/accounts/itch.js';
import { DEFAULT_NEXT, encodeFlow, safeNext } from '../../../src/lib/server/accounts/oauth.js';
import { MAX_TABLES, cleanPersonName } from '../../../src/lib/server/accounts/people.js';

const open = [];
after(async () => {
	for (const t of open) await t.close();
	await removeTmpDirs();
});
async function accounts(options, stubs) {
	const t = await startAccounts(options, stubs);
	open.push(t);
	await t.turnOn();
	return t;
}
const as = async (t, name, subject = name) => {
	t.google.who = { subject, name };
	return (await t.signIn('google', { code: `code-${subject}` })).cookie;
};
const rooms = async (t, cookie) => (await t.http('GET', '/accounts/rooms', { cookie })).body.rooms;
/** A flow cookie as someone other than the Portal made it. */
const forged = (flow) => `portal_oauth=${encodeFlow({ provider: 'google', state: 'st-forged', verifier: 'v', next: '/tables', redirectUri: 'http://portal.test/api/accounts/google/callback', expires: Date.now() + 60_000, ...flow })}`;

describe('the redirect and the flow cookie', () => {
	test('a path that normalises to another host is not a path of ours', () => {
		for (const next of ['/.//evil.test', '/./\u002f/evil.test', '/a/..//evil.test', '/%2e//evil.test']) assert.equal(safeNext(next), DEFAULT_NEXT, next);
		assert.equal(safeNext('/tables/c12?x=1#y'), '/tables/c12?x=1#y');
	});

	test('the callback sends the person only to a path of ours, whatever the flow cookie says', async () => {
		const t = await accounts();
		const back = await t.http('GET', '/accounts/google/callback?code=c&state=st-forged', { cookie: forged({ next: '//evil.test/x' }) });
		assert.equal(back.status, 303);
		assert.equal(back.location, DEFAULT_NEXT);
	});

	test('the redirect address given to the provider is the Portal\u2019s own, not one the cookie names', async () => {
		const t = await accounts();
		await t.http('GET', '/accounts/google/callback?code=c&state=st-forged', { cookie: forged({ redirectUri: 'https://evil.test/cb' }) });
		assert.equal(t.google.finished.at(-1).redirectUri, 'http://portal.test/api/accounts/google/callback');
	});

	test('a flow that claims to last longer than a sign-in may is refused', async () => {
		const t = await accounts();
		const back = await t.http('GET', '/accounts/google/callback?code=c&state=st-forged', { cookie: forged({ expires: Date.now() + 365 * 24 * 3600_000 }) });
		assert.equal(back.location, '/account?signin=failed');
		assert.equal(t.google.finished.length, 0);
	});

	test('a new sign-in in a browser ends the session it had', async () => {
		const t = await accounts();
		const first = await as(t, 'Ana');
		const started = await t.http('GET', '/accounts/google/start');
		const state = new URL(started.location).searchParams.get('state');
		const back = await t.http('GET', `/accounts/google/callback?code=c2&state=${state}`, { cookie: `${started.cookies.portal_oauth}; ${first}` });
		assert.ok(back.cookies.portal_person);
		assert.equal((await t.http('GET', '/accounts/me', { cookie: first })).status, 401, 'the old token is dead');
		assert.equal((await t.http('GET', '/accounts/me', { cookie: back.cookies.portal_person })).status, 200);
	});

	test('a provider\u2019s name is cut to 60 characters, not thrown away', async () => {
		const t = await accounts();
		const cookie = await as(t, 'N'.repeat(80), 'long');
		assert.equal((await t.http('GET', '/accounts/me', { cookie })).body.name, 'N'.repeat(60));
		assert.equal(cleanPersonName('x'.repeat(61)), null, 'a name the person types is still refused');
	});
});

describe('itch.io', () => {
	test('the token is revoked once the profile is read, as the site does, and the revoke failing changes nothing', async () => {
		for (const revoked of [{ status: 200, body: {} }, { status: 500, body: {} }, new Error('down')]) {
			const asked = [];
			const answers = [{ body: { access_token: 'tok' } }, { body: { user: { id: 9, username: 'nine' } } }, revoked];
			const fetcher = async (url, init = {}) => {
				asked.push({ url: String(url), init });
				const next = answers.shift();
				if (next instanceof Error) throw next;
				return { ok: next.status === undefined || next.status < 400, status: next.status ?? 200, json: async () => next.body };
			};
			assert.deepEqual(await itch.finish({ settings: { clientId: 'iid' }, code: 'c', verifier: 'v', redirectUri: 'r' }, fetcher), { subject: '9', name: 'nine' });
			assert.equal(asked[2]?.url, 'https://api.itch.io/oauth/revoke');
			assert.equal(asked[2].init.method, 'POST');
			assert.deepEqual(Object.fromEntries(new URLSearchParams(asked[2].init.body)), { token: 'tok', client_id: 'iid' });
		}
	});
});

describe('which credential a browser holding two asks with', () => {
	/** The operator's (or a host's) screen sign-in, as the browser holds it. */
	const login = async (t, credential) => (await t.http('POST', '/session', { body: { credential } })).cookies.portal_session;

	test('X-Portal-As means nothing: a person cookie with the header is the person, and without it too', async () => {
		const t = await accounts();
		const ana = await as(t, 'Ana');
		const created = await createSession(await t.connect(ana));
		await until(async () => (await rooms(t, ana)).length === 1);
		assert.equal((await t.http('GET', `/rooms/${created.sessionId}`, { cookie: ana })).status, 200, 'no header needed');
		assert.equal((await t.http('GET', '/rooms', { cookie: ana, headers: { 'x-portal-as': 'operator' } })).body.rooms.length, 1, 'the person\u2019s list, not every table');
	});

	test('the operator\u2019s sign-in wins where the browser holds both; a person cookie never makes an operator', async () => {
		const t = await accounts();
		const ana = await as(t, 'Ana');
		const operator = await login(t, t.operator);
		assert.ok(operator);
		const guest = await createSession(await t.connect(), 'A guest\u2019s');
		// both: the operator, who sees every table
		assert.equal((await t.http('GET', `/rooms/${guest.sessionId}`, { cookie: `${operator}; ${ana}` })).status, 200);
		assert.equal((await t.http('GET', `/rooms/${guest.sessionId}`, { cookie: `${operator}; ${ana}`, headers: { 'x-portal-as': 'person' } })).status, 200, 'the header picks nothing');
		// the person alone: not the operator
		assert.equal((await t.http('GET', `/rooms/${guest.sessionId}`, { cookie: ana })).status, 404);
		assert.equal((await t.http('GET', '/accounts/providers', { cookie: ana })).status, 401);
		// the account's own addresses are the person's whatever else is held
		assert.equal((await t.http('GET', '/accounts/me', { cookie: `${operator}; ${ana}` })).body.name, 'Ana');
		assert.equal((await t.http('GET', '/accounts/providers', { cookie: `${operator}; ${ana}` })).status, 200);
	});

	test('a host link signed in for one table does not hide the person\u2019s own other table', async () => {
		const t = await accounts();
		const guestTable = await createSession(await t.connect(), 'Hosted by link');
		const ana = await as(t, 'Ana');
		const mine = await createSession(await t.connect(ana), 'Ana\u2019s');
		await until(async () => (await rooms(t, ana)).length === 1);
		const host = await login(t, `${guestTable.sessionId}:${guestTable.player.id}:${guestTable.secret}`);
		assert.ok(host);
		const both = `${host}; ${ana}`;
		assert.equal((await t.http('GET', `/rooms/${mine.sessionId}`, { cookie: both })).status, 200, 'the person at their table');
		assert.equal((await t.http('GET', `/rooms/${guestTable.sessionId}`, { cookie: both })).status, 200, 'the host link at its own');
		// a write from another origin is still refused, whichever is used
		assert.equal((await t.http('PUT', `/rooms/${mine.sessionId}/seats/s9`, { cookie: both, origin: 'http://evil.test', body: { op: 'o', name: 'x' } })).status, 403);
	});
});

describe('a seat becomes a person\u2019s only when they say so', () => {
	test('a signed-in person who comes back to a guest seat with its secret sits in it as a guest: it is not bound until they claim it', async () => {
		const t = await accounts();
		const api = apiOf(t.hub);
		const table = await openTable(api, { key: t.operator }, 't1');
		await table.seat('s1');
		const secret = (await table.send('POST', '/seats/s1/invite', {}, t.operator)).body.secret;
		const link = { sessionId: 't1', playerId: 's1', secret };
		const ana = await as(t, 'Ana');
		const first = await t.connect(ana, link);
		await until(() => received(first, 'sessionJoined').length === 1, 'Ana sits in it');
		assert.deepEqual(await rooms(t, ana), [], 'nothing was bound by coming back');
		assert.equal((await t.http('GET', '/rooms/t1', { authorization: `Seat t1:s1:${secret}` })).status, 200, 'the seat is still the link\u2019s');
		// she says so
		const claimed = await t.http('POST', '/accounts/claim', { cookie: ana, body: { seats: [{ room: 't1', seat: 's1', secret }] } });
		assert.equal(claimed.body.claimed, 1);
		assert.deepEqual((await rooms(t, ana)).map((r) => r.room), ['t1']);
		assert.equal((await t.http('GET', '/rooms/t1', { authorization: `Seat t1:s1:${secret}` })).status, 401);
	});

	test('a seat bound to a person stays bound when the file of people cannot be read', async () => {
		const directory = (await import('../storeFixtures.js')).tmpDir;
		const dir = await directory();
		const t = await startAccounts({}, { directory: dir });
		await t.turnOn();
		const api = apiOf(t.hub);
		const table = await openTable(api, { key: t.operator }, 't2');
		await table.seat('s1');
		const secret = (await table.send('POST', '/seats/s1/invite', {}, t.operator)).body.secret;
		const ana = await as(t, 'Ana');
		assert.equal((await t.http('POST', '/accounts/claim', { cookie: ana, body: { seats: [{ room: 't2', seat: 's1', secret }] } })).body.claimed, 1);
		await until(async () => JSON.stringify(JSON.parse(await fs.readFile(path.join(dir, 'people.json'), 'utf8')).tables).includes('t2'), 'the list is written');
		await t.close();
		await fs.writeFile(path.join(dir, 'people.json'), '{ damaged');
		const again = await startAccounts({}, { directory: dir });
		open.push(again);
		assert.equal((await again.asOperator('GET', '/accounts/providers')).body.why, 'unreadable', 'the people really are unreadable');
		assert.match((await again.asOperator('PUT', '/accounts/providers/itch', { clientId: 'x' })).body.error, /could not read/, 'the operator is told why, not that there is no data folder');
		assert.equal((await again.asOperator('GET', '/rooms/t2')).status, 200, 'the table is there');
		assert.equal((await again.http('GET', '/rooms/t2', { authorization: `Seat t2:s1:${secret}` })).status, 401, 'the old link is still no credential');
		const guest = await again.connect(undefined, { sessionId: 't2', playerId: 's1', secret });
		await until(() => received(guest, 'rejoinFailed').length === 1, 'refused at the socket too');
	});
});

describe('the cap on one person\u2019s tables', () => {
	test('a person whose list is full is told so, and opens or joins no table that would be missing from it', async () => {
		const t = await accounts();
		await as(t, 'Ana');
		const people = JSON.parse(await fs.readFile(path.join(t.directory, 'people.json'), 'utf8'));
		const id = people.people[0].id;
		const guestTable = await createSession(await t.connect(), 'Elsewhere');
		await t.close();
		open.splice(open.indexOf(t), 1);
		people.tables = { [id]: Array.from({ length: MAX_TABLES }, (_, i) => `full${i}`) };
		await fs.writeFile(path.join(t.directory, 'people.json'), JSON.stringify(people));
		const again = await startAccounts({}, { directory: t.directory, google: t.google });
		open.push(again);
		const socket = await again.connect(await as(again, 'Ana'));
		const refused = once(socket, 'error');
		socket.emit('createSession', { name: 'One more', player: { name: 'x' } });
		assert.match((await refused).message, /as many tables/);
		const joinRefused = once(socket, 'error');
		socket.emit('joinSession', { sessionId: guestTable.sessionId, player: { name: 'x' } });
		assert.match((await joinRefused).message, /as many tables/);
	});
});

describe('a sign-in whose old session cannot be ended', () => {
	test('is refused: no new token is given out and the old session still works', async () => {
		const directory = await tmpDir();
		const real = createFileStorage(directory);
		const control = { failSave: false, size: 0 };
		// Only the write that takes a sign-in away fails: the new one is stored first.
		const saveSignIns = (map) => {
			const shrinks = map.size < control.size;
			control.size = map.size;
			return control.failSave && shrinks ? Promise.reject(new Error('disk full')) : real.saveSignIns(map);
		};
		const t = await accounts({ storage: { ...real, saveSignIns } }, { directory });
		const first = await as(t, 'Ana');
		const started = await t.http('GET', '/accounts/google/start');
		const state = new URL(started.location).searchParams.get('state');
		control.failSave = true;
		const back = await t.http('GET', `/accounts/google/callback?code=c2&state=${state}`, { cookie: `${started.cookies.portal_oauth}; ${first}` });
		assert.equal(back.location, '/account?signin=failed');
		assert.equal(back.cookies.portal_person, undefined, 'no new token');
		control.failSave = false;
		assert.equal((await t.http('GET', '/accounts/me', { cookie: first })).status, 200, 'the old session is still the only one');
	});
});
