import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './recordFixtures.js';
import { received } from '../fixtures.js';
import { until } from '../storeFixtures.js';
import { createTablePeople } from '../../../src/lib/server/tablePeople.js';
import { linkPerson, newPlayer, remembered, socketPerson } from '../../../src/lib/server/seats.js';
import { viewer } from '../../../src/lib/server/views.js';

// Who a seat's holder is: the person the credential names (a ticket, the signed-in user's own seat), else the person the seat's
// invite secret stands for: the one a site's ticket named while that secret was the seat's, unless tickets named two people.
// A new invite stands for nobody until a ticket names someone again.

/** A new invite for a seat: its secret, which replaces the one before. */
async function inviteFor(t, seat) {
	const made = await t.table.send('POST', `/seats/${seat}/invite`);
	assert.equal(made.status, 200, JSON.stringify(made));
	return { id: seat, secret: made.body.secret };
}

/** An invite link over the socket: the seat's id and secret, as a rejoin names them. */
async function byLink(t, seat) {
	const socket = await t.connect({ sessionId: t.room, playerId: seat.id, secret: seat.secret });
	await until(() => received(socket, 'sessionJoined').length || received(socket, 'rejoinFailed').length, 'the link to answer');
	assert.equal(received(socket, 'rejoinFailed').length, 0, 'the link is taken');
	return socket;
}

async function roll(socket) {
	const seen = received(socket, 'diceRollResult').length;
	socket.emit('requestDiceRoll', { expression: '2d6' });
	await until(() => received(socket, 'diceRollResult').length > seen, 'the roll');
}

/** The actors of the public rolls in the record of the sitting. */
async function actors(t) {
	await t.pause();
	return (await t.read()).ops.filter((o) => o.type === 'dice.roll').map((o) => o.actor);
}

/** A seat ticket over the socket, joined. */
async function ticketed(t, person, seat = 'ana') {
	const socket = await t.sit(seat, seat === 'ana' ? t.ana.incarnation : 1, person);
	await until(() => received(socket, 'sessionJoined').length, `${person} to join`);
	return socket;
}

describe('the person of a seat entered by its invite secret', () => {
	test('a link given before a ticket naming a person acts as that person: socket and HTTP', async () => {
		const t = await world();
		const ana = await inviteFor(t, 'ana');
		await t.register('hero');
		(await ticketed(t, 'p-ana')).disconnect();
		const link = await byLink(t, ana);
		await roll(link);
		const seat = `Seat ${t.room}:ana:${ana.secret}`;
		// A person-bound participation is its own holder's by the link too.
		const spent = await t.act('hero', 'test/spend', { input: { ap: 1 } }, seat);
		assert.equal(spent.status, 200, JSON.stringify(spent.body));
		// The link's holder is sent the participation as its owner.
		assert.equal(received(link, 'sessionJoined')[0][0].targets.find((x) => x.id === 'hero')?.mine, true);
		await t.pause();
		const mine = (await t.read()).ops.filter((o) => o.actor?.seat === 'ana');
		assert.deepEqual(mine.map((o) => o.type), ['dice.roll', 'action']);
		for (const o of mine) assert.equal(o.actor.person, 'p-ana', o.type);
		await t.close();
	});

	test('a guest by link, on a seat nobody is known for, stays a guest: person null, and a participation bound to a person refuses them', async () => {
		const t = await world();
		await t.register('hero');
		const ana = await inviteFor(t, 'ana');
		const link = await byLink(t, ana);
		await roll(link);
		assert.deepEqual(await actors(t), [{ seat: 'ana', incarnation: t.ana.incarnation, person: null }]);
		await t.resume();
		const refused = await t.act('hero', 'test/spend', { input: { ap: 1 } }, `Seat ${t.room}:ana:${ana.secret}`);
		assert.equal(refused.status, 404);
		await t.close();
	});

	test('a new invite stands for nobody: the seat handed on by a new link does not act as the person ticketed before', async () => {
		const t = await world();
		await t.register('hero');
		await inviteFor(t, 'ana');
		(await ticketed(t, 'p-ana')).disconnect();
		const handed = await inviteFor(t, 'ana');
		const link = await byLink(t, handed);
		await roll(link);
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } }, `Seat ${t.room}:ana:${handed.secret}`)).status, 404);
		assert.deepEqual((await actors(t)).map((a) => a.person), [null]);
		await t.close();
	});

	test('a socket still in by an old secret does not become the person a later ticket names under the new one', async () => {
		const t = await world();
		const old = await inviteFor(t, 'ana');
		const stays = await byLink(t, old);
		const fresh = await inviteFor(t, 'ana');
		(await ticketed(t, 'p-bob')).disconnect();
		await roll(stays);
		const link = await byLink(t, fresh);
		await roll(link);
		assert.deepEqual((await actors(t)).map((a) => a.person), [null, 'p-bob']);
		await t.close();
	});

	test('a ticket naming another person under the same secret: the seat was handed on, so its link stands for nobody until a new invite', async () => {
		const t = await world();
		const ana = await inviteFor(t, 'ana');
		(await ticketed(t, 'p-ana')).disconnect();
		const other = await ticketed(t, 'p-other');
		await roll(other);
		other.disconnect();
		// The first person coming back by ticket does not make the link theirs again.
		(await ticketed(t, 'p-ana')).disconnect();
		const link = await byLink(t, ana);
		await roll(link);
		link.disconnect();
		const handed = await inviteFor(t, 'ana');
		(await ticketed(t, 'p-bob')).disconnect();
		await roll(await byLink(t, handed));
		assert.deepEqual((await actors(t)).map((a) => a.person), ['p-other', null, 'p-bob']);
		await t.close();
	});

	test('a seat taken away and added again starts with no person, whoever the old seat remembered', async () => {
		const t = await world();
		await inviteFor(t, 'ana');
		await ticketed(t, 'p-ana');
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		const again = await t.table.seat('ana');
		assert.ok(again.incarnation > t.ana.incarnation);
		const link = await byLink(t, await inviteFor(t, 'ana'));
		await roll(link);
		assert.deepEqual(await actors(t), [{ seat: 'ana', incarnation: again.incarnation, person: null }]);
		await t.close();
	});

	test('what the link stands for survives a restart, and is in no export, seat list or join payload', async () => {
		const dir = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/portal-person-');
		const t = await world({ dir });
		const ana = await inviteFor(t, 'ana');
		const first = await ticketed(t, 'p-mk7seatperson');
		first.disconnect();
		await t.restart();
		const link = await byLink(t, ana);
		const sent = JSON.stringify([received(link, 'sessionJoined'), received(link, 'playersUpdated')]);
		assert.ok(!sent.includes('p-mk7seatperson'), 'the join payload');
		assert.ok(!JSON.stringify(await t.view()).includes('p-mk7seatperson'), 'the room as the operator reads it');
		await roll(link);
		assert.deepEqual((await actors(t)).map((a) => a.person), ['p-mk7seatperson']);
		// The record names who acted; the export's seats name nobody, and an import's seats stand for nobody.
		const exported = JSON.parse((await t.exported()).text);
		assert.ok(!JSON.stringify(exported.seats).includes('p-mk7seatperson'));
		await t.close();
	});

	test('a new invite replaces the secret: the old link takes nothing', async () => {
		const t = await world();
		await inviteFor(t, 'ana');
		await ticketed(t, 'p-ana');
		const old = await inviteFor(t, 'ana');
		await inviteFor(t, 'ana');
		const refused = await t.connect({ sessionId: t.room, playerId: 'ana', secret: old.secret });
		await until(() => received(refused, 'rejoinFailed').length, 'the old secret to be refused');
		assert.equal(received(refused, 'sessionJoined').length, 0);
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } }, `Seat ${t.room}:ana:${old.secret}`)).status, 401);
		await t.close();
	});
});

describe('the rule in one place', () => {
	const seat = (userId = null) => newPlayer('Ana', false, userId, 's');
	const S = seat().secretHash;

	test('remembered: the first ticket under a secret names the person; another person under it leaves nobody; a new secret starts again', () => {
		const p = seat();
		assert.equal(remembered(p, null), null);
		assert.deepEqual(remembered(p, 'p1'), { person: 'p1', personSecret: S });
		Object.assign(p, { person: 'p1', personSecret: S });
		assert.equal(remembered(p, 'p1'), null);
		assert.deepEqual(remembered(p, 'p2'), { person: null, personSecret: S });
		Object.assign(p, { person: null });
		assert.equal(remembered(p, 'p1'), null, 'handed on: nobody until a new invite');
		p.secretHash = 'new';
		assert.deepEqual(remembered(p, 'p2'), { person: 'p2', personSecret: 'new' });
	});

	test('linkPerson and socketPerson: the credential, else what the secret entered with stands for, else nobody; a seat’s user is never the link’s person', () => {
		const p = { ...seat('site-user-9'), person: 'p1', personSecret: S };
		assert.equal(linkPerson(p, S), 'p1');
		assert.equal(linkPerson(p, 'an-older-secret'), null);
		assert.equal(linkPerson(p, undefined), null);
		assert.equal(socketPerson(p, { person: 'named', secretHash: S }), 'named');
		assert.equal(socketPerson(p, { secretHash: S }), 'p1');
		assert.equal(socketPerson(p, {}), null);
		// A seat a site's user had, re-entered by its secret once the hook is gone, is not that user.
		assert.equal(socketPerson(seat('site-user-9'), { secretHash: S }), null);
	});

	test('a seat caller is the person it is given; a staff viewer is nobody', () => {
		const people = createTablePeople({ accountsOf: () => null, fetchSession: async () => null, inOrder: (s, f) => f(), store: () => {}, storage: null, metaOf: () => ({}) });
		const session = { sessionId: 'r' };
		assert.equal(people.seatCaller(session, seat('u1'), null).person, null);
		assert.equal(people.seatCaller(session, seat(), 'p1').person, 'p1');
		assert.equal(viewer(seat('u1')).person, null);
		assert.equal(viewer(seat(), 'p1', true).person, null);
	});

	test('rememberPerson: a failed write changes nothing and says so; a seat taken away meanwhile is left alone', () => {
		const failing = createTablePeople({ accountsOf: () => null, fetchSession: async () => null, inOrder: (s, f) => f(), store: (s, w, ok, failed) => failed(), storage: null, metaOf: () => ({}) });
		const p = seat();
		const session = { sessionId: 'r', players: new Map([[p.id, p]]) };
		/** @type {boolean[]} */
		const said = [];
		failing.rememberPerson(session, p, 'p1', (ok) => said.push(ok));
		assert.deepEqual(said, [false]);
		assert.equal(p.person, null);
		const working = createTablePeople({ accountsOf: () => null, fetchSession: async () => null, inOrder: (s, f) => f(), store: (s, w, ok) => ok(), storage: null, metaOf: () => ({}) });
		session.players.delete(p.id);
		working.rememberPerson(session, p, 'p1', (ok) => said.push(ok));
		assert.deepEqual(said, [false, true]);
		assert.equal(p.person, null);
		session.players.set(p.id, p);
		working.rememberPerson(session, p, 'p1', (ok) => said.push(ok));
		assert.deepEqual([p.person, p.personSecret], ['p1', p.secretHash]);
	});
});
