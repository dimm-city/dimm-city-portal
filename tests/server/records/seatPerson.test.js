import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './recordFixtures.js';
import { received } from '../fixtures.js';
import { until } from '../storeFixtures.js';
import { createTablePeople } from '../../../src/lib/server/tablePeople.js';
import { personOf, newPlayer } from '../../../src/lib/server/seats.js';
import { viewer } from '../../../src/lib/server/views.js';

// Who a seat's holder is: the person the credential names, else the person the seat is bound to, else nobody. Entering with an
// invite secret is the same as entering with a ticket (or signing in) whenever the hub knows whose seat it is.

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

describe('the person of a seat entered by its invite secret', () => {
	test('a holder who came by a ticket naming a person acts as that person by the invite secret too: socket and HTTP', async () => {
		const t = await world();
		const ana = await inviteFor(t, 'ana');
		await t.register('hero');
		const ticketed = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(ticketed, 'sessionJoined').length, 'ana to join');
		ticketed.disconnect();
		const link = await byLink(t, ana);
		await roll(link);
		const seat = `Seat ${t.room}:ana:${ana.secret}`;
		// Today's refusal of a person-bound participation to its own holder who came by link is gone.
		const spent = await t.act('hero', 'test/spend', { input: { ap: 1 } }, seat);
		assert.equal(spent.status, 200, JSON.stringify(spent.body));
		const corrected = await t.act('hero', 'test/spend', { input: { ap: 1 } }, seat);
		assert.equal(corrected.status, 200);
		const { ops } = await (async () => (await t.pause(), t.read()))();
		const mine = ops.filter((o) => o.actor?.seat === 'ana');
		assert.ok(mine.length >= 3);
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

	test('a seat taken away and added again starts with no person, whoever the old seat remembered', async () => {
		const t = await world();
		const first = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(first, 'sessionJoined').length, 'ana to join');
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		const again = await t.table.seat('ana');
		assert.ok(again.incarnation > t.ana.incarnation);
		const link = await byLink(t, await inviteFor(t, 'ana'));
		await roll(link);
		assert.deepEqual(await actors(t), [{ seat: 'ana', incarnation: again.incarnation, person: null }]);
		await t.close();
	});

	test('a ticket naming another person is acted on as it says for its connection and rebinds nothing: the link still acts as the first person', async () => {
		const t = await world();
		const first = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(first, 'sessionJoined').length, 'ana to join');
		first.disconnect();
		const other = await t.sit('ana', t.ana.incarnation, 'p-other');
		await roll(other);
		other.disconnect();
		const link = await byLink(t, await inviteFor(t, 'ana'));
		await roll(link);
		const rolled = await actors(t);
		assert.deepEqual(rolled.map((a) => a.person), ['p-other', 'p-ana']);
		await t.close();
	});

	test('the person a seat remembers survives a restart', async () => {
		const dir = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/portal-person-');
		const t = await world({ dir });
		const first = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(first, 'sessionJoined').length, 'ana to join');
		await t.restart();
		const link = await byLink(t, await inviteFor(t, 'ana'));
		await roll(link);
		assert.deepEqual((await actors(t)).map((a) => a.person), ['p-ana']);
		await t.close();
	});

	test('a new invite replaces the secret: the old link takes nothing', async () => {
		const t = await world();
		const first = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await until(() => received(first, 'sessionJoined').length, 'ana to join');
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
	const seat = (userId, person = null) => ({ ...newPlayer('Ana', false, userId, 's'), person });

	test('personOf: the credential, else the seat’s person, else its user, else nobody', () => {
		assert.equal(personOf(seat('u1', 'p1'), 'named'), 'named');
		assert.equal(personOf(seat('u1', 'p1'), null), 'p1');
		assert.equal(personOf(seat('u1'), undefined), 'u1');
		assert.equal(personOf(seat(null), null), null);
	});

	test('a seat caller and a viewer both take it: a site user with the hook and a signed-in person of a standalone Portal', () => {
		const people = createTablePeople({ accountsOf: () => null, fetchSession: async () => null, inOrder: (s, f) => f(), store: () => {}, storage: null, metaOf: () => ({}) });
		const session = { sessionId: 'r' };
		for (const user of ['site-user-9', 'u' + 'a'.repeat(32)]) {
			const player = seat(user);
			assert.equal(people.seatCaller(session, player, null).person, user);
			assert.equal(viewer(player).person, user);
			assert.equal(people.seatCaller(session, player, 'ticket-person').person, 'ticket-person');
		}
		const guest = seat(null);
		assert.equal(people.seatCaller(session, guest, null).person, null);
		assert.equal(viewer(guest).person, null);
		// A site or an operator reading as the host is staff, never the host seat's person.
		assert.equal(viewer(seat('host-user'), null, true).person, null);
	});
});
