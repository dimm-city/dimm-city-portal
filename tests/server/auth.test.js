import { test, describe, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Server } from 'socket.io';
import {
	startHub,
	createSession,
	joinSession,
	received,
	settle,
	once,
	post,
	placeToken,
	addElement,
	strokeElem
} from './fixtures.js';
import { createPortalServer, dimmCityDice } from '../../src/lib/server/PortalServer.js';

const creds = (payload) => ({
	sessionId: payload.sessionId,
	playerId: payload.player.id,
	secret: payload.secret
});

/** The test hubs take the user straight from the handshake: `{ user: 'u1' }` is user u1. */
const authenticate = (auth) =>
	typeof auth.user === 'string' ? { id: auth.user, name: 'N' } : null;
const as = (user, more = {}) => ({ user, ...more });

/** Send joinSession and wait for whichever answer comes. */
async function join(socket, sessionId, name = 'Player') {
	const p = once(socket, 'sessionJoined');
	socket.emit('joinSession', { sessionId, player: { name } });
	return /** @type {Promise<any>} */ (p);
}

describe('guests on a hub that knows users', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let plain;
	before(async () => {
		t = await startHub({ authenticate });
		plain = await startHub();
	});
	after(async () => {
		await t.close();
		await plain.close();
	});

	test('a guest creates, joins and rejoins exactly as on a hub without authenticate', async () => {
		/** The same steps on a hub, with everything random replaced by where it came from. */
		async function run(hub) {
			const host = await hub.connect();
			const created = await createSession(host, 'Table', 'Dee');
			const p = await hub.connect();
			const joined = await joinSession(p, created.sessionId, 'Pip');
			await settle();
			p.disconnect();
			await once(host, 'playersUpdated');
			const back = await hub.connect(creds(joined));
			await settle();
			const rejoined = received(back, 'sessionJoined')[0][0];
			const names = new Map([
				[created.sessionId, '<session>'],
				[created.player.id, '<host>'],
				[created.secret, '<host secret>'],
				[joined.player.id, '<player>'],
				[joined.secret, '<player secret>']
			]);
			const scrub = (value) =>
				JSON.parse(JSON.stringify(value), (key, v) =>
					typeof v === 'string' && names.has(v) ? names.get(v) : v
				);
			return scrub({
				created,
				joined,
				rejoined,
				hostEvents: /** @type {any} */ (host).log,
				playerEvents: /** @type {any} */ (p).log
			});
		}
		assert.deepEqual(await run(t), await run(plain));
	});

	test('a guest who joins again from a new connection is a second player', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const first = await join(await t.connect(), created.sessionId, 'Pip');
		const second = await join(await t.connect(), created.sessionId, 'Pip');
		assert.equal(first.rejoined, false);
		assert.equal(second.rejoined, false);
		assert.notEqual(second.player.id, first.player.id);
		assert.notEqual(second.secret, first.secret);
		assert.equal(second.players.length, 2);
	});

	test('a guest never takes the seat of a user, and a user never takes the seat of a guest', async () => {
		const host = await t.connect(as('u-host'));
		const created = await createSession(host);
		const guest = await join(await t.connect(), created.sessionId, 'Guest');
		assert.equal(guest.rejoined, false);
		assert.equal(guest.player.host, false);
		const user = await join(await t.connect(as('u-other')), created.sessionId, 'Other');
		assert.equal(user.rejoined, false);
		assert.notEqual(user.player.id, guest.player.id);
		assert.equal(user.players.length, 2);
	});
});

describe('signed-in users', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	/** @type {Record<string, any>[]} */
	const asked = [];
	before(async () => {
		t = await startHub({
			authenticate: (auth) => {
				asked.push(auth);
				return authenticate(auth);
			}
		});
	});
	after(() => t.close());

	test('authenticate is asked once per connection, with what the handshake carried', async () => {
		asked.length = 0;
		const host = await t.connect(as('u1', { token: 'abc' }));
		assert.deepEqual(asked, [{ user: 'u1', token: 'abc' }]);
		const created = await createSession(host);
		const p = await t.connect();
		assert.deepEqual(asked[1], {});
		await joinSession(p, created.sessionId);
		host.emit('requestDiceRoll', { expression: '1d6' });
		await once(p, 'diceRollResult');
		await post(host, addElement(strokeElem('s')));
		assert.equal(asked.length, 2, 'not asked again for events');
		const back = await t.connect(as('u1', creds(created)));
		await settle();
		assert.equal(asked.length, 3);
		assert.deepEqual(asked[2], { user: 'u1', ...creds(created) });
		back.disconnect();
	});

	test('the user who created a session gets the host seat back from a new connection', async () => {
		const host = await t.connect(as('u-dm'));
		const created = await createSession(host, 'Table', 'Dee');
		assert.equal(created.rejoined, false);
		const player = await t.connect();
		await joinSession(player, created.sessionId, 'Pip');
		await settle();

		// Another device: the same user, no seat credentials.
		const device = await t.connect(as('u-dm'));
		await settle();
		assert.equal(received(device, 'sessionJoined').length, 0, 'nothing happens until they join');
		const update = once(player, 'playersUpdated');
		const back = await join(device, created.sessionId, 'Somebody Else');
		assert.equal(back.rejoined, true);
		assert.equal(back.player.id, created.player.id);
		assert.equal(back.player.host, true);
		assert.equal(back.player.name, 'Dee', 'the seat keeps its name');
		assert.equal(back.secret, created.secret);
		assert.equal(back.sessionId, created.sessionId);
		assert.equal(back.players.length, 1, 'no second player was created');
		assert.equal(back.host.id, created.player.id);
		assert.equal((await update).players.length, 1);

		// It is the host seat for real: it may draw, and ending the session ends it for everyone.
		assert.equal((await post(device, addElement(strokeElem('drawn')))).ok, true);
		const ended = once(player, 'sessionEnded');
		device.emit('endSession');
		assert.equal((await ended).sessionId, created.sessionId);
	});

	test('the user who joined a session gets their own seat back, with its token and dice state', async () => {
		const hub = await startHub({ authenticate, diceRules: dimmCityDice });
		try {
			const host = await hub.connect();
			const created = await createSession(host);
			const first = await hub.connect(as('u-pip'));
			const joined = await join(first, created.sessionId, 'Pip');
			assert.equal(joined.rejoined, false);
			assert.equal((await post(first, placeToken('tok-pip'))).tokenComponentId, 'tok-pip');
			// Roll until the seat has a pending state, so there is something to find again.
			let next = '';
			for (let i = 0; i < 400 && !next; i++) {
				const roll = once(first, 'diceRollResult');
				first.emit('requestDiceRoll', { expression: '1d20{success}' });
				next = (await roll).next;
			}
			assert.ok(next, 'a natural 20 or 1 came up');
			first.disconnect();
			await once(host, 'playersUpdated');

			const device = await hub.connect(as('u-pip'));
			const update = once(host, 'playersUpdated');
			const back = await join(device, created.sessionId, 'Pip on a phone');
			assert.equal(back.rejoined, true);
			assert.equal(back.player.id, joined.player.id);
			assert.equal(back.player.host, false);
			assert.equal(back.player.name, 'Pip');
			assert.equal(back.secret, joined.secret);
			assert.equal(back.player.tokenComponentId, 'tok-pip');
			assert.equal(back.player.diceNext, next);
			assert.deepEqual(back.players, [{ id: joined.player.id, name: 'Pip', connected: true }]);
			assert.deepEqual((await update).players, back.players);
			// And it is bound: it gets room events and may move its token, nothing else.
			const cmd = once(device, 'newCommand');
			await post(host, addElement(strokeElem('z')));
			assert.equal((await cmd).data.data.elemData.id, 'z');
			assert.equal((await post(device, addElement(strokeElem('nope')))).ok, false);
		} finally {
			await hub.close();
		}
	});

	test('both devices of a user share the seat, and the secret given back works for a rejoin', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const one = await t.connect(as('u-two-tabs'));
		const joined = await join(one, created.sessionId, 'Twin');
		const two = await t.connect(as('u-two-tabs'));
		const back = await join(two, created.sessionId, 'Twin');
		assert.equal(back.rejoined, true);
		assert.equal(back.player.id, joined.player.id);
		await settle();

		// One of them going away does not mark the player as gone.
		const before = received(host, 'playersUpdated').length;
		one.disconnect();
		await settle();
		assert.equal(received(host, 'playersUpdated').length, before);
		// The credentials from the take-back are the seat's: they rejoin without the user.
		two.disconnect();
		await once(host, 'playersUpdated');
		const third = await t.connect(creds(back));
		await settle();
		const again = received(third, 'sessionJoined')[0][0];
		assert.equal(again.rejoined, true);
		assert.equal(again.player.id, joined.player.id);
	});

	test('another user, and the same user in another session, get a new seat', async () => {
		const host = await t.connect(as('u-a'));
		const created = await createSession(host);
		const other = await join(await t.connect(as('u-b')), created.sessionId, 'Bee');
		assert.equal(other.rejoined, false);
		assert.equal(other.player.host, false);
		assert.notEqual(other.player.id, created.player.id);

		// u-b hosts a table of their own; u-a joining it is a player there, not its host.
		const second = await createSession(await t.connect(as('u-b')));
		const visit = await join(await t.connect(as('u-a')), second.sessionId, 'Ay');
		assert.equal(visit.rejoined, false);
		assert.equal(visit.player.host, false);
		// And each still finds their own seat in each session.
		assert.equal(
			(await join(await t.connect(as('u-a')), created.sessionId)).player.id,
			created.player.id
		);
		assert.equal(
			(await join(await t.connect(as('u-b')), created.sessionId)).player.id,
			other.player.id
		);
		assert.equal((await join(await t.connect(as('u-b')), second.sessionId)).player.host, true);
		assert.equal(
			(await join(await t.connect(as('u-a')), second.sessionId)).player.id,
			visit.player.id
		);
	});

	test("a browser's saved seat is not given to a different signed-in user", async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const joined = await join(await t.connect(as('u-first')), created.sessionId, 'First');
		await settle();

		// Someone else signs in on the same browser: its saved seat is refused.
		const other = await t.connect(as('u-second', creds(joined)));
		await settle();
		assert.equal(received(other, 'sessionJoined').length, 0);
		assert.deepEqual(received(other, 'rejoinFailed')[0][0], { sessionId: created.sessionId });
		const own = await join(other, created.sessionId, 'Second');
		assert.equal(own.rejoined, false);
		assert.notEqual(own.player.id, joined.player.id);

		// The same user, and the same browser signed out, still get it back by its secret.
		for (const auth of [as('u-first', creds(joined)), creds(joined)]) {
			const back = await t.connect(auth);
			await settle();
			assert.equal(received(back, 'sessionJoined')[0][0].player.id, joined.player.id);
			back.disconnect();
		}
	});

	test('a user who left has no seat to come back to', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const first = await t.connect(as('u-leaver'));
		const joined = await join(first, created.sessionId, 'Lee');
		first.emit('leaveSession');
		await once(host, 'playersUpdated');
		const again = await join(await t.connect(as('u-leaver')), created.sessionId, 'Lee');
		assert.equal(again.rejoined, false);
		assert.notEqual(again.player.id, joined.player.id);
		assert.equal(again.players.length, 1);
	});

	test('a seat is given back even when the session is full or no name is sent', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const first = await t.connect(as('u-early'));
		const joined = await join(first, created.sessionId, 'Early');
		for (let i = 0; i < 63; i++) await joinSession(await t.connect(), created.sessionId, `P${i}`);
		const refused = await t.connect(as('u-late'));
		const err = once(refused, 'error');
		refused.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Late' } });
		assert.match((await err).message, /full/);

		const device = await t.connect(as('u-early'));
		const p = once(device, 'sessionJoined');
		device.emit('joinSession', { sessionId: created.sessionId });
		const back = await p;
		assert.equal(back.rejoined, true);
		assert.equal(back.player.id, joined.player.id);
		assert.equal(back.players.length, 64);
	});

	test('seat credentials keep working signed out, but not for somebody else signed in', async () => {
		const host = await t.connect(as('u-owner'));
		const created = await createSession(host);
		const player = await t.connect(as('u-seated'));
		const joined = await join(player, created.sessionId, 'Sit');
		player.disconnect();
		await once(host, 'playersUpdated');

		// Signed out (or the token expired), or the same user: the secret is the proof.
		for (const auth of [creds(joined), as('u-seated', creds(joined))]) {
			const back = await t.connect(auth);
			await settle(40);
			const payload = received(back, 'sessionJoined')[0][0];
			assert.equal(payload.rejoined, true);
			assert.equal(payload.player.id, joined.player.id);
			back.disconnect();
		}
		// Signed in as somebody else, the host included: refused.
		for (const auth of [as('u-owner', creds(joined)), as('u-stranger', creds(joined))]) {
			const back = await t.connect(auth);
			await settle(40);
			assert.equal(received(back, 'sessionJoined').length, 0);
			assert.equal(received(back, 'rejoinFailed').length, 1);
			back.disconnect();
		}
		// None of that changed whose seat it is.
		assert.equal(
			(await join(await t.connect(as('u-seated')), created.sessionId)).player.id,
			joined.player.id
		);
		assert.equal(
			(await join(await t.connect(as('u-owner')), created.sessionId)).player.id,
			created.player.id
		);
		const stranger = await join(await t.connect(as('u-stranger')), created.sessionId);
		assert.equal(stranger.rejoined, false);
	});

	test('a connection already in a session cannot take a seat in another', async () => {
		const a = await createSession(await t.connect(as('u-busy')));
		const b = await createSession(await t.connect());
		const device = await t.connect(as('u-busy'));
		await join(device, b.sessionId, 'Busy');
		const err = once(device, 'error');
		device.emit('joinSession', { sessionId: a.sessionId, player: { name: 'Busy' } });
		assert.equal((await err).message, 'Already in a session.');
		await settle();
		assert.equal(received(device, 'sessionJoined').length, 1);
	});

	test('a user id never reaches a client', async () => {
		const id = 'user-id-that-must-stay-on-the-hub';
		const host = await t.connect(as(id));
		const created = await createSession(host);
		const watcher = await t.connect();
		const watching = await joinSession(watcher, created.sessionId, 'Eyes');
		const device = await t.connect(as(id));
		const back = await join(device, created.sessionId);
		host.emit('requestDiceRoll', { expression: '1d6' });
		await once(watcher, 'diceRollResult');
		// The roster that goes out when someone loses their connection.
		const other = 'another-user-id-that-must-stay-on-the-hub';
		const second = await t.connect(as(other));
		const seated = await join(second, created.sessionId, 'Second');
		await settle();
		const roster = once(watcher, 'playersUpdated');
		second.disconnect();
		assert.equal((await roster).players.find((p) => p.id === seated.player.id).connected, false);
		await settle();
		for (const value of [created, watching, back, seated, host.log, watcher.log, device.log]) {
			const sent = JSON.stringify(value);
			assert.ok(!sent.includes(id) && !sent.includes(other), 'a user id leaked');
		}
		assert.deepEqual(Object.keys(back.player).sort(), Object.keys(watching.player).sort());
	});
});

describe('an authenticate that misbehaves never takes the hub down', () => {
	const cases = {
		throws: () => {
			throw new Error('boom');
		},
		'throws something that is not an error': () => {
			throw null;
		},
		'returns undefined': () => undefined,
		'returns a string': () => 'u1',
		'returns a number': () => 7,
		'returns true': () => true,
		'returns an array': () => ['u1'],
		'returns an object without an id': () => ({ name: 'Ari' }),
		'returns an id that is not a string': () => ({ id: 7 }),
		'returns an empty id': () => ({ id: '' }),
		'returns an id that is too long': () => ({ id: 'x'.repeat(256) }),
		'returns a promise of a user': () => Promise.resolve({ id: 'u1' }),
		'returns a promise that rejects': () => Promise.reject(new Error('boom')),
		'returns a thenable that throws': () => ({
			id: 'u1',
			then() {
				throw new Error('boom');
			}
		}),
		'changes the handshake it is given': (auth) => {
			for (const key of Object.keys(auth)) delete auth[key];
			auth.sessionId = 'x';
			return null;
		}
	};

	for (const [name, broken] of Object.entries(cases)) {
		test(name, async () => {
			mock.method(console, 'error', () => {});
			const t = await startHub({ authenticate: broken });
			try {
				// Everyone is a guest, and everything a guest can do still works.
				const host = await t.connect(as('u1'));
				const created = await createSession(host);
				const p = await t.connect(as('u1'));
				const joined = await join(p, created.sessionId, 'Pat');
				assert.equal(joined.rejoined, false, 'nobody is recognised, so nobody takes a seat back');
				assert.equal(joined.player.host, false);
				assert.equal((await post(host, addElement(strokeElem('s')))).ok, true);
				p.emit('requestDiceRoll', { expression: '1d6' });
				await once(host, 'diceRollResult');
				p.disconnect();
				await once(host, 'playersUpdated');
				const back = await t.connect(as('u1', creds(joined)));
				await settle(40);
				assert.equal(received(back, 'sessionJoined')[0][0].player.id, joined.player.id);
				assert.equal(received(back, 'rejoinFailed').length, 0);
			} finally {
				mock.restoreAll();
				await t.close();
			}
		});
	}

	test('a throw is logged, once per connection', async () => {
		const errors = mock.method(console, 'error', () => {});
		const t = await startHub({
			authenticate: () => {
				throw new Error('boom');
			}
		});
		try {
			const s = await t.connect();
			await createSession(s);
			assert.equal(errors.mock.callCount(), 1);
			assert.match(String(errors.mock.calls[0].arguments[0]), /authenticate/);
		} finally {
			mock.restoreAll();
			await t.close();
		}
	});

	test('an id at the length limit is a user', async () => {
		const id = 'x'.repeat(255);
		const t = await startHub({ authenticate: () => ({ id }) });
		try {
			const created = await createSession(await t.connect());
			const back = await join(await t.connect(), created.sessionId);
			assert.equal(back.rejoined, true);
			assert.equal(back.player.id, created.player.id);
		} finally {
			await t.close();
		}
	});

	test('authenticate has to be a function', () => {
		const io = new Server();
		for (const value of ['secret', 5, {}, true]) {
			assert.throws(
				() => createPortalServer(io, { authenticate: /** @type {any} */ (value) }),
				TypeError
			);
		}
		assert.doesNotThrow(() => createPortalServer(io, { authenticate: undefined }));
	});
});
