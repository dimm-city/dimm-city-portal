import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createSession, once, emitAck, until } from '../fixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { startAccounts } from './fixtures.js';

// A browser's table: the host's Remove keeps a signed-in person out until the host lets them back in, and the host's lock keeps
// out anyone new (a guest above all, whom the Portal cannot know again), while a seat already held still comes back.

const REMOVED = 'The host removed you from this table.';
const LOCKED = 'This table is locked. Ask the host to let you in.';

const open = [];
after(async () => {
	for (const t of open) await t.close();
	await removeTmpDirs();
});
async function accounts(stubs) {
	const t = await startAccounts({}, stubs);
	open.push(t);
	await t.turnOn();
	return t;
}
const as = async (t, name) => {
	t.google.who = { subject: name, name };
	return (await t.signIn('google', { code: `code-${name}` })).cookie;
};
/** What `joinSession` answers this socket: the payload, or the error's message. */
async function join(socket, sessionId, name = 'Guest') {
	const answer = Promise.race([once(socket, 'sessionJoined').then((p) => ({ joined: p })), once(socket, 'error').then((e) => ({ error: e.message }))]);
	socket.emit('joinSession', { sessionId, player: { name } });
	return answer;
}
const fence = (created) => ({ sitting: created.sitting, generation: created.generation });
const remove = (host, created, seat) => emitAck(host, 'seatDelete', { op: crypto.randomUUID(), ...fence(created), seat });
const lock = (host, locked) => emitAck(host, 'tableLock', { op: crypto.randomUUID(), locked });
const readmit = (host, seat) => emitAck(host, 'seatReadmit', { op: crypto.randomUUID(), seat });
/** The first `event` this socket got, by its log (a rejoin is answered as the socket connects). */
const got = (socket, event) => until(() => socket.log.find((e) => e.event === event)?.args[0], event);
const lastRemoved = (socket) => socket.log.filter((e) => e.event === 'removedUpdated').at(-1)?.args[0].removed;

test('a removed person is refused a new seat, through a restart, a Pause and a Resume, until the host lets them back in', async () => {
	let t = await accounts();
	const hostCookie = await as(t, 'Hana');
	const boCookie = await as(t, 'Bo');
	let host = await t.connect(hostCookie);
	const created = await createSession(host, 'Night');
	const room = created.sessionId;
	assert.deepEqual(created.removed, [], 'the host is sent who is removed, nobody yet');
	let bo = await t.connect(boCookie);
	const seat = (await join(bo, room)).joined.player.id;
	const gone = once(bo, 'seatRemoved');
	assert.equal((await remove(host, created, seat)).ok, true);
	assert.equal((await gone).reason, 'The host removed you from the table.');
	await until(() => lastRemoved(host)?.length === 1, 'the host to be told');
	assert.deepEqual(lastRemoved(host), [{ seat, name: 'Bo' }], 'by the seat they held, never their account');
	assert.deepEqual(created.players, []);
	assert.equal(created.host.guest, false, 'the roster says who is signed in, which the host\u2019s Remove asks about');

	bo = await t.connect(boCookie);
	assert.deepEqual(await join(bo, room), { error: REMOVED }, 'a join');
	const back = await t.connect(boCookie, { sessionId: room, playerId: seat });
	assert.equal((await got(back, 'rejoinFailed')).sessionId, room, 'a rejoin: the seat is gone');
	assert.deepEqual(await join(back, room), { error: REMOVED }, 'and its join after');

	// Restart: the refusal is stored.
	const directory = t.directory;
	await t.close();
	open.splice(open.indexOf(t), 1);
	t = await accounts({ directory });
	host = await t.connect(await as(t, 'Hana'));
	assert.equal((await join(host, room)).joined.removed.length, 1, 'the host comes back to it');
	bo = await t.connect(await as(t, 'Bo'));
	assert.deepEqual(await join(bo, room), { error: REMOVED }, 'after a restart');
	assert.equal((await emitAck(host, 'pauseSitting', {})).ok, true);
	assert.deepEqual(await join(await t.connect(await as(t, 'Bo')), room), { error: REMOVED }, 'paused');
	assert.equal((await emitAck(host, 'resumeSitting', {})).ok, true);
	assert.deepEqual(await join(await t.connect(await as(t, 'Bo')), room), { error: REMOVED }, 'resumed');

	// Only the host lets them back in; then they join again themselves, with a new seat.
	const cy = await t.connect(await as(t, 'Cy'));
	await join(cy, room);
	assert.equal((await readmit(cy, seat)).ok, false, 'a player lets nobody in');
	assert.equal((await lock(cy, true)).ok, false, 'nor locks the table');
	assert.equal((await readmit(host, seat)).ok, true);
	await until(() => lastRemoved(host)?.length === 0, 'the host to be told');
	const again = await join(await t.connect(await as(t, 'Bo')), room);
	assert.ok(again.joined && again.joined.player.id !== seat, 'a new seat');
	assert.equal((await readmit(host, seat)).ok, false, 'nobody to let in twice');
});

test('a locked table takes nobody new, guest or signed in, while a seat held comes back; unlocking opens it', async () => {
	const t = await accounts();
	const cookie = await as(t, 'Hana');
	const host = await t.connect(cookie);
	const created = await createSession(host, 'Night');
	const room = created.sessionId;
	const pip = await t.connect();
	const pipJoined = (await join(pip, room, 'Pip')).joined;
	const ana = await t.connect(await as(t, 'Ana'));
	await join(ana, room);

	const read = async () => (await t.http('GET', `/rooms/${room}`, { cookie })).body.locked;
	assert.equal(await read(), undefined);
	assert.deepEqual(await lock(host, true), { ok: true, locked: true });
	assert.equal(await read(), true, 'the table\u2019s own page says so');
	await until(() => pip.log.some((e) => e.event === 'playersUpdated' && e.args[0].locked === true), 'everyone to see the table is locked');
	assert.deepEqual(await join(await t.connect(), room, 'Quinn'), { error: LOCKED }, 'a new guest');
	assert.deepEqual(await join(await t.connect(await as(t, 'Cy')), room), { error: LOCKED }, 'a new person');

	// The guest's stored seat (also a link that names it) and the person's own seat still come back.
	pip.disconnect();
	const pipBack = await t.connect(undefined, { sessionId: room, playerId: pipJoined.player.id, secret: pipJoined.secret });
	assert.equal((await got(pipBack, 'sessionJoined')).player.id, pipJoined.player.id, 'a guest’s seat');
	ana.disconnect();
	const anaBack = await join(await t.connect(await as(t, 'Ana')), room);
	assert.equal(anaBack.joined.rejoined, true, 'a person’s seat');

	// A removed guest cannot be told apart: only the lock keeps them out.
	assert.equal((await remove(host, created, pipJoined.player.id)).ok, true);
	assert.deepEqual(await join(await t.connect(), room, 'Pip'), { error: LOCKED });
	assert.deepEqual(lastRemoved(host) ?? [], [], 'a guest is not listed as removed');

	assert.deepEqual(await lock(host, false), { ok: true, locked: false });
	assert.ok((await join(await t.connect(), room, 'Pip')).joined, 'unlocked');
});

test('a removed person cannot take a guest seat back into their account by claiming it, until the host lets them back in', async () => {
	const t = await accounts();
	const host = await t.connect(await as(t, 'Hana'));
	const created = await createSession(host, 'Night');
	const room = created.sessionId;
	// Bo holds a guest seat's credentials in one browser and joins with the account in another.
	const guest = (await join(await t.connect(), room, 'Bobby')).joined;
	const boCookie = await as(t, 'Bo');
	const seat = (await join(await t.connect(boCookie), room)).joined.player.id;
	assert.equal((await remove(host, created, seat)).ok, true);
	await until(() => lastRemoved(host)?.length === 1, 'the host to be told');

	const claim = () => t.http('POST', '/accounts/claim', { cookie: boCookie, body: { seats: [{ room, seat: guest.player.id, secret: guest.secret }] } });
	assert.deepEqual((await claim()).body, { ok: true, claimed: 0 }, 'removed: the guest seat stays a guest’s');
	assert.equal((await readmit(host, seat)).ok, true);
	assert.deepEqual((await claim()).body, { ok: true, claimed: 1 }, 'let back in: the same claim binds it');
});

test('a join that waits in the table\u2019s write queue behind a lock is refused once the lock is applied', async () => {
	const real = createFileStorage(await tmpDir());
	// The next write the table makes once armed is held until released: the lock's.
	const hold = { armed: false, release: /** @type {null|(() => void)} */ (null) };
	const storage = {
		...real,
		saveMeta: async (/** @type {string} */ id, /** @type {any} */ meta, /** @type {any} */ ...rest) => {
			if (hold.armed) {
				hold.armed = false;
				await new Promise((r) => (hold.release = () => r(undefined)));
			}
			return real.saveMeta(id, meta, ...rest);
		}
	};
	const t = await startAccounts({ storage });
	open.push(t);
	await t.turnOn();
	const host = await t.connect();
	const created = await createSession(host, 'Night');
	const room = created.sessionId;

	hold.armed = true;
	const locked = lock(host, true);
	await until(() => hold.release, 'the lock\u2019s write has started');
	// The table is not locked yet, so the join passes its first look and waits behind the lock.
	const pip = await t.connect();
	const answer = join(pip, room, 'Pip');
	assert.equal((await emitAck(pip, 'tableName', { sessionId: room })).ok, true, 'the join has been looked at and queued');
	hold.release?.();
	assert.deepEqual(await locked, { ok: true, locked: true });
	assert.deepEqual(await answer, { error: LOCKED }, 'looked at again in the queue, after the lock');
});
