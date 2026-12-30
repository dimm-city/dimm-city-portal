import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createSession, once, settle, until, received, emitAck } from '../fixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { newSite, openTable, apiOf } from '../apiFixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { startAccounts } from './fixtures.js';
import { MAX_TABLES } from '../../../src/lib/server/accounts/people.js';
import { LIST_FULL } from '../../../src/lib/server/limits.js';

const open = [];
after(async () => {
	for (const t of open) await t.close();
	await removeTmpDirs();
});
async function accounts(options, stubs) {
	const t = await startAccounts(options, stubs);
	open.push(t);
	await t.turnOn();
	await t.turnOn('itch');
	return t;
}
/** A person who is somebody else: the provider says so. */
const as = async (t, name, subject = name, provider = 'google') => {
	t[provider].who = { subject, name };
	return (await t.signIn(provider, { code: `code-${subject}` })).cookie;
};
const mine = (cookie) => ({ cookie });
const rooms = async (t, cookie) => (await t.http('GET', '/accounts/rooms', { cookie })).body.rooms;
/** The credential a guest's browser keeps for a seat. */
const secretOf = (payload) => `Seat ${payload.sessionId}:${payload.player.id}:${payload.secret}`;

describe('what a signed-in person gets', () => {
	test('a table a person opens is theirs: listed wherever they sign in, hosted without a host link', async () => {
		const t = await accounts();
		const cookie = await as(t, 'Ana');
		const socket = await t.connect(cookie);
		const created = await createSession(socket, 'Ana\u2019s table', 'ignored');
		assert.equal(created.player.name, 'Ana', 'the seat is the person\u2019s name');
		await until(async () => (await rooms(t, cookie)).length === 1, 'the table is listed');
		assert.deepEqual((await rooms(t, cookie))[0], { room: created.sessionId, name: 'Ana\u2019s table', state: 'active', role: 'host' });
		// another device: a second sign-in, no browser-held seat
		const elsewhere = await as(t, 'Ana');
		assert.notEqual(elsewhere, cookie);
		assert.equal((await rooms(t, elsewhere)).length, 1);
		// hosting with the API, with the cookie alone
		const view = await t.http('GET', `/rooms/${created.sessionId}`, mine(elsewhere));
		assert.equal(view.status, 200);
		assert.equal(view.body.seats.find((s) => s.host).name, 'Ana');
		const paused = await t.http('PATCH', `/rooms/${created.sessionId}/sittings/${view.body.sitting}`, { ...mine(elsewhere), body: { op: 'op-1', sitting: view.body.sitting, generation: view.body.generation, state: 'paused' } });
		assert.equal(paused.status, 200, JSON.stringify(paused.body));
		assert.equal((await rooms(t, cookie))[0].state, 'paused');
		// and rejoining on the other device needs no secret
		const again = await t.connect(elsewhere, { sessionId: created.sessionId });
		await until(() => received(again, 'sessionJoined').length === 1, 'back at the table');
	});

	test('nobody else is the host: another person, a guest with the old host secret, and a person who is not at the table', async () => {
		const t = await accounts();
		const ana = await as(t, 'Ana');
		const bo = await as(t, 'Bo');
		const created = await createSession(await t.connect(ana));
		await until(async () => (await rooms(t, ana)).length === 1);
		for (const probe of [mine(bo), { cookie: undefined, authorization: secretOf(created) }, {}]) {
			const r = await t.http('GET', `/rooms/${created.sessionId}`, probe);
			assert.ok([401, 404].includes(r.status), `${r.status} for ${JSON.stringify(Object.keys(probe))}`);
		}
		const boHosts = await t.http('PATCH', `/rooms/${created.sessionId}/sittings/${created.sitting}`, { ...mine(bo), body: { op: 'o', sitting: created.sitting, generation: created.generation, state: 'ended' } });
		assert.equal(boHosts.status, 404, 'not even told it exists');
		assert.deepEqual(await rooms(t, bo), []);
		// the guest who still holds the host secret is held back at the socket too
		const guest = await t.connect(undefined, { sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
		await until(() => received(guest, 'rejoinFailed').length === 1, 'refused');
		assert.equal(received(guest, 'sessionJoined').length, 0);
	});

	test('a seat taken by an invite link, and kept by the person on their account page, is bound to them: any device, and nobody else with the same link', async () => {
		const t = await accounts();
		const api = apiOf(t.hub);
		const key = t.operator;
		const table = await openTable(api, { key }, 't1');
		await table.seat('s1');
		const secret = (await table.send('POST', '/seats/s1/invite', {}, key)).body.secret;
		assert.ok(secret);
		const link = { sessionId: 't1', playerId: 's1', secret };
		const ana = await as(t, 'Ana');
		const bo = await as(t, 'Bo');
		const first = await t.connect(ana, link);
		await until(() => received(first, 'sessionJoined').length === 1, 'Ana takes it');
		// coming back with the link binds nothing; she keeps it by saying so
		assert.deepEqual(await rooms(t, ana), []);
		assert.equal((await t.http('POST', '/accounts/claim', { cookie: ana, body: { seats: [link].map((l) => ({ room: l.sessionId, seat: l.playerId, secret: l.secret })) } })).body.claimed, 1);
		assert.deepEqual((await rooms(t, ana)).map((r) => [r.room, r.role]), [['t1', 'player']]);
		// the same link: a guest, and another person
		for (const cookie of [undefined, bo]) {
			const other = await t.connect(cookie, link);
			await until(() => received(other, 'rejoinFailed').length === 1, 'refused');
			assert.equal(received(other, 'sessionJoined').length, 0);
		}
		assert.equal((await t.http('GET', '/rooms/t1', { authorization: `Seat t1:s1:${secret}` })).status, 401, 'the secret alone is no credential for a bound seat');
		assert.equal((await t.http('GET', '/rooms/t1', mine(bo))).status, 404);
		// back from another device with no link at all
		const elsewhere = await as(t, 'Ana');
		const back = await t.connect(elsewhere, { sessionId: 't1' });
		await until(() => received(back, 'sessionJoined').length === 1, 'back on another device');
		// as a player: sees the table, may not do the host's work
		assert.equal((await t.http('GET', '/rooms/t1', mine(elsewhere))).status, 200);
		assert.equal((await t.http('PUT', '/rooms/t1/seats/s2', { ...mine(elsewhere), body: { op: 'o', name: 'x' } })).status, 403);
		// still the operator's
		assert.equal((await api.call(key, 'GET', '/rooms/t1')).status, 200);
	});

	test('a guest\u2019s secret is not enough for a seat once a person has signed in on a different table: other tables are untouched', async () => {
		const t = await accounts();
		const guest = await t.connect();
		const gTable = await createSession(guest, 'Guest table');
		const ana = await as(t, 'Ana');
		await createSession(await t.connect(ana), 'Ana table');
		await until(async () => (await rooms(t, ana)).length === 1);
		assert.deepEqual((await rooms(t, ana)).map((r) => r.name), ['Ana table'], 'signing in lists nothing the browser has not shown');
		assert.equal((await t.http('GET', `/rooms/${gTable.sessionId}`, mine(ana))).status, 404);
		assert.equal((await t.http('GET', `/rooms/${gTable.sessionId}`, { authorization: secretOf(gTable) })).status, 200, 'the guest\u2019s own seat is as it was');
	});

	test('a guest who signs in keeps what the browser holds: claim binds exactly the seats whose secrets are shown', async () => {
		const t = await accounts();
		const hostSocket = await t.connect();
		const held = await createSession(hostSocket, 'Held');
		const unheld = await createSession(await t.connect(), 'Not held');
		const player = await t.connect();
		const joined = await (async () => {
			const p = once(player, 'sessionJoined');
			player.emit('joinSession', { sessionId: unheld.sessionId, player: { name: 'Pip' } });
			return p;
		})();
		const ana = await as(t, 'Ana');
		const claim = (seats) => t.http('POST', '/accounts/claim', { cookie: ana, body: { seats } });
		assert.equal((await claim('nope')).status, 400);
		assert.equal((await claim(Array.from({ length: 51 }, () => ({})))).status, 400);
		// shown: a wrong secret, a table that does not exist, someone else's table without a secret, and the host seat of `held`
		const answer = await claim([
			{ room: held.sessionId, seat: held.player.id, secret: 'wrong' },
			{ room: 'nowhere', seat: 'x', secret: 'y' },
			{ room: unheld.sessionId, seat: unheld.player.id },
			{ room: unheld.sessionId, seat: joined.player.id, secret: held.secret },
			7,
			{ room: held.sessionId, seat: held.player.id, secret: held.secret }
		]);
		assert.deepEqual(answer.body, { ok: true, claimed: 1 });
		assert.deepEqual((await rooms(t, ana)).map((r) => [r.name, r.role]), [['Held', 'host']]);
		assert.equal((await t.http('GET', `/rooms/${unheld.sessionId}`, mine(ana))).status, 404);
		// the seat is theirs alone now
		assert.equal((await t.http('GET', `/rooms/${held.sessionId}`, { authorization: secretOf(held) })).status, 401);
		assert.equal((await t.http('GET', `/rooms/${held.sessionId}`, mine(ana))).status, 200);
		// a second claim of the same seat, by another person who holds the old secret, is refused
		const bo = await as(t, 'Bo');
		const again = await t.http('POST', '/accounts/claim', { cookie: bo, body: { seats: [{ room: held.sessionId, seat: held.player.id, secret: held.secret }] } });
		assert.equal(again.body.claimed, 0);
		// and the guest who proves a player seat is a player
		const pip = await t.http('POST', '/accounts/claim', { cookie: bo, body: { seats: [{ room: unheld.sessionId, seat: joined.player.id, secret: joined.secret }] } });
		assert.equal(pip.body.claimed, 1);
		assert.deepEqual((await rooms(t, bo)).map((r) => r.role), ['player']);
	});

	test('binding a seat is in the table\u2019s write queue: the next write to the table waits for it', async () => {
		const real = createFileStorage(await tmpDir());
		/** Each `saveMeta` as it starts and ends; the one a claim makes can be held. */
		const events = [];
		const hold = { armed: false, release: /** @type {null|(() => void)} */ (null) };
		const storage = {
			...real,
			saveMeta: async (/** @type {string} */ id, /** @type {any} */ meta) => {
				const n = events.filter((e) => e[0] === 'start').length + 1;
				events.push(['start', n]);
				if (hold.armed) {
					hold.armed = false;
					await new Promise((r) => (hold.release = () => r(undefined)));
				}
				await real.saveMeta(id, meta);
				events.push(['end', n]);
			}
		};
		const t = await accounts({ storage });
		const hostSocket = await t.connect();
		const held = await createSession(hostSocket, 'Held');
		const ana = await as(t, 'Ana');
		events.length = 0;
		hold.armed = true;
		const claim = t.http('POST', '/accounts/claim', { cookie: ana, body: { seats: [{ room: held.sessionId, seat: held.player.id, secret: held.secret }] } });
		await until(() => hold.release, 'the claim\u2019s write has started');
		hostSocket.emit('sendChat', { op: crypto.randomUUID(), text: 'hello' });
		await emitAck(hostSocket, 'commandsSince', 0); // the chat has reached the hub and is queued (or written)
		hold.release?.();
		assert.equal((await claim).body.claimed, 1);
		await until(() => received(hostSocket, 'chatMessage').length === 1, 'the chat line');
		const overlapping = events.some((e, i) => e[0] === 'start' && events[i + 1]?.[0] === 'start');
		assert.equal(overlapping, false, 'one write at a time: ' + JSON.stringify(events));
	});

	test('a site\u2019s tables are never listed for, opened by, claimed by or hosted by a person', async () => {
		const t = await accounts();
		const api = apiOf(t.hub);
		const site = await newSite(api);
		const table = await openTable(api, site, 'site1', {});
		await table.seat('s1');
		const secret = (await table.send('POST', '/seats/s1/invite', {})).body.secret;
		const ana = await as(t, 'Ana');
		assert.deepEqual(await rooms(t, ana), []);
		assert.equal((await t.http('GET', '/rooms/site1', mine(ana))).status, 404);
		assert.equal((await t.http('PUT', '/rooms/site1', { ...mine(ana), body: { name: 'mine' } })).status, 404);
		assert.equal((await t.http('PUT', '/rooms/new1', { ...mine(ana), body: { name: 'mine' } })).status, 403, 'a person opens tables on the front page, not with the site API');
		{
			const claimed = await t.http('POST', '/accounts/claim', { cookie: ana, body: { seats: [{ room: 'site1', seat: 's1', secret }] } });
			assert.equal(claimed.body.claimed, 0);
			// the cookie means nothing there: the link seats her as it seats a guest, and nothing becomes hers
			const socket = await t.connect(ana, { sessionId: 'site1', playerId: 's1', secret });
			await until(() => received(socket, 'sessionJoined').length === 1);
			assert.deepEqual(await rooms(t, ana), []);
			assert.equal((await t.http('GET', '/rooms/site1', { authorization: `Seat site1:s1:${secret}` })).status, 200, 'the seat is still the link\u2019s');
		}
		assert.equal((await api.call(site.key, 'GET', '/rooms/site1')).status, 200);
		assert.equal((await api.call(site.key, 'POST', '/rooms/site1/sittings', { op: 'x' })).status !== 403, true, 'the site still starts its sittings');
	});

	test('who may open a table gains signed-in people: a guest is refused, a person opens, the setting is told to screens', async () => {
		const t = await accounts({ whoMayOpen: 'people' });
		const guest = await t.connect();
		const refused = once(guest, 'error');
		guest.emit('createSession', { name: 'x', player: { name: 'G' } });
		assert.match((await refused).message, /Sign in/);
		const ana = await as(t, 'Ana');
		const created = await createSession(await t.connect(ana), 'Open');
		assert.ok(created.sessionId);
		const about = await t.http('GET', '/portal');
		assert.equal(about.body.whoMayOpen, 'people');
		assert.deepEqual(about.body.accounts, ['google', 'itch']);
		// a guest still may join a table by its id
		const join = await t.connect();
		const joined = once(join, 'sessionJoined');
		join.emit('joinSession', { sessionId: created.sessionId, player: { name: 'G' } });
		assert.ok(await joined);
	});

	test('the existing values keep their meaning', async () => {
		const t = await accounts({ whoMayOpen: 'sites' });
		const ana = await as(t, 'Ana');
		const s = await t.connect(ana);
		const e = once(s, 'error');
		s.emit('createSession', { name: 'x', player: { name: 'A' } });
		assert.match((await e).message, /can\u2019t create a table here/);
	});

	test('a creator link works without a sign-in provider and revoking it ends its sessions', async () => {
		const t = await startAccounts({ tableCreation: 'invite' });
		open.push(t);
		const signIn = await t.http('POST', '/session', { body: { credential: t.operator } });
		const admin = signIn.cookies.portal_operator;
		assert.ok(admin);
		const { body: link } = await t.http('POST', '/creators', { cookie: admin, body: { name: 'Ana' } });
		assert.ok(link.credential);
		assert.deepEqual((await t.http('GET', '/creators', mine(admin))).body.creators, [{ id: link.id, name: 'Ana' }]);
		const redeem = () => t.http('POST', '/session', { body: { credential: link.credential } });
		const ana = (await redeem()).cookies.portal_person;
		assert.equal((await t.http('POST', '/creators', { cookie: ana, body: { name: 'Another creator' } })).status, 403);
		assert.deepEqual((await t.http('GET', '/session', { local: true })).body, { ok: true, role: 'operator', rooms: [], local: true });
		assert.equal((await t.http('GET', '/session', { local: true, cookie: ana })).status, 401);
		assert.equal((await t.http('GET', '/portal')).body.canCreateTables, false);
		assert.equal((await t.http('GET', '/portal', mine(ana))).body.canCreateTables, true);
		const playing = await t.connect(ana);
		const created = await createSession(playing, 'Ana’s table');
		assert.ok((await createSession(await t.connect(ana), 'Ana’s other table')).sessionId);
		assert.equal((await t.http('GET', '/session', mine(ana))).status, 401);
		const guest = await t.connect();
		const joined = once(guest, 'sessionJoined');
		guest.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Guest' } });
		await joined;

		const disconnected = once(playing, 'disconnect');
		const notice = once(playing, 'signedOut');
		assert.equal((await t.http('DELETE', `/creators/${link.id}`, mine(admin))).status, 200);
		assert.equal((await notice).reason, 'Your access to host tables was removed.');
		await disconnected;
		assert.equal((await redeem()).status, 401);
		assert.equal((await t.http('GET', '/portal', mine(ana))).body.canCreateTables, false);
		assert.equal((await t.http('GET', '/portal', { local: true, cookie: ana })).body.canCreateTables, false);
		assert.equal((await t.http('GET', `/rooms/${created.sessionId}`, mine(ana))).status, 401);
		assert.equal((await t.http('GET', `/rooms/${created.sessionId}`, mine(admin))).status, 200);
	});

	test('creator links and administrator sessions survive a hub restart', async () => {
		const directory = await tmpDir();
		const first = await startAccounts({ tableCreation: 'invite' }, { directory });
		let cookie;
		let admin;
		let credential;
		try {
			credential = (await first.asOperator('POST', '/creators', { name: 'Alice' })).body.credential;
			cookie = (await first.http('POST', '/session', { body: { credential } })).cookies.portal_person;
			admin = (await first.http('POST', '/session', { body: { credential: first.operator } })).cookies.portal_operator;
		} finally {
			await first.close();
		}
		const restored = await startAccounts({ tableCreation: 'invite' }, { directory });
		open.push(restored);
		assert.equal((await restored.http('GET', '/session', mine(admin))).body.role, 'operator');
		assert.equal((await restored.http('GET', '/portal', { cookie })).body.canCreateTables, true);
		assert.equal((await restored.http('POST', '/session', { body: { credential } })).body.role, 'creator');
		assert.ok((await createSession(await restored.connect(cookie))).sessionId);
		assert.ok((await createSession(await restored.connect(admin))).sessionId);
	});

	test('sign-out ends the person\u2019s open connections; a cookie sent from another origin makes a guest of the connection', async () => {
		const t = await accounts();
		const ana = await as(t, 'Ana');
		const socket = await t.connect(ana);
		await createSession(socket);
		const gone = new Promise((r) => socket.once('disconnect', r));
		const told = once(socket, 'signedOut');
		assert.equal((await t.http('DELETE', '/accounts/me', { cookie: ana })).status, 200);
		assert.deepEqual(await told, { reason: 'You signed out, so you left the table.' }, 'the page is told why');
		await gone;
		// another origin's page
		const bo = await as(t, 'Bo');
		const { io } = await import('socket.io-client');
		const cross = io(t.url, { path: '/portal-hub', forceNew: true, reconnection: false, transports: ['websocket'], extraHeaders: { cookie: bo, origin: 'http://evil.test' } });
		await new Promise((r) => cross.once('connect', r));
		cross.emit('createSession', { name: 'x', player: { name: 'Mallory' } });
		// it made a guest's table, not Bo's
		const made = await once(cross, 'sessionCreated');
		assert.equal(made.player.name, 'Mallory');
		await settle();
		assert.deepEqual(await rooms(t, bo), []);
		cross.disconnect();
	});

	test('a seat\u2019s person and the provider are not in the room export; the secret is in no file but providers.json', async () => {
		const t = await accounts();
		const api = apiOf(t.hub);
		const table = await openTable(api, { key: t.operator }, 't9');
		await table.seat('s1');
		const secret = (await table.send('POST', '/seats/s1/invite', {}, t.operator)).body.secret;
		const ana = await as(t, 'Ana');
		const socket = await t.connect(ana, { sessionId: 't9', playerId: 's1', secret });
		await until(() => received(socket, 'sessionJoined').length === 1);
		assert.equal((await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' }, t.operator)).status, 200);
		const exported = await t.http('GET', '/rooms/t9/export', { authorization: `Bearer ${t.operator}` });
		assert.equal(exported.status, 200);
		const fs = await import('node:fs/promises');
		const path = await import('node:path');
		const names = await fs.readdir(t.directory);
		const holders = [];
		const walk = async (dir) => {
			for (const e of await fs.readdir(dir, { withFileTypes: true })) {
				const p = path.join(dir, e.name);
				if (e.isDirectory()) await walk(p);
				else if ((await fs.readFile(p, 'utf8').catch(() => '')).includes('gsecret-value')) holders.push(path.relative(t.directory, p));
			}
		};
		await walk(t.directory);
		assert.deepEqual(holders, ['providers.json']);
		assert.ok(names.includes('people.json'));
		const people = JSON.parse(await fs.readFile(path.join(t.directory, 'people.json'), 'utf8')).people;
		const text = JSON.stringify(exported.body ?? '') + (await t.hub.api.rooms.get({ kind: 'operator' }, { room: 't9' }).then((r) => JSON.stringify(r)));
		assert.ok(!text.includes(people[0].id), 'a person\u2019s id is in neither the export nor the view');
	});
});

describe('a person’s list of tables is full', () => {
	test('the 201st table is refused with LIST_FULL, told to the person, and opened nowhere', async () => {
		const t = await accounts();
		const cookie = await as(t, 'Ana');
		// A table a socket: the person stays at each one.
		for (let i = 0; i < MAX_TABLES; i++) await createSession(await t.connect(cookie), `Table ${i}`);
		await until(async () => (await rooms(t, cookie)).length === MAX_TABLES, 'every table listed');
		const socket = await t.connect(cookie);
		const refused = once(socket, 'error');
		socket.emit('createSession', { name: 'One too many', player: { name: 'Ana' } });
		assert.equal((await refused).message, LIST_FULL);
		await t.hub.flush();
		assert.equal((await rooms(t, cookie)).length, MAX_TABLES);
		assert.equal(received(socket, 'sessionCreated').length, 0, 'no table was opened');
	});
});
