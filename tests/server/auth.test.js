import { test, describe, mock } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { Server } from 'socket.io';
import { io as connectClient } from 'socket.io-client';
import { createPortalServer } from '../../src/lib/server/PortalServer.js';
import {
	startHub,
	createSession,
	joinSession,
	received,
	settle,
	once,
	emitAck,
	post,
	placeToken
} from './fixtures.js';

/** What the site knows: a token in the handshake stands for a user. */
const USERS = {
	ada: { id: 'google-sub-ada-1001', name: 'Ada' },
	bo: { id: 'google-sub-bo-2002', name: 'Bo' },
	cy: { id: 'google-sub-cy-3003', name: 'Cy', canCreate: false },
	// an account whose name the site changes between connections
	dee: { id: 'google-sub-dee-4004', name: 'Dee' }
};
const authenticate = (handshake) => USERS[handshake.auth?.token];
const connectAs = (t, token, extra = {}) => t.connect({ token, ...extra });

/** A ruleset that only counts rolls, so a seat's dice state is easy to read. */
const counting = {
	id: 'counting',
	resolve: (asked) => ({ expression: asked }),
	read: () => ({ name: 'n', dice: [1], kept: 1, picked: true }),
	after: (summary, state) => (state === '' ? 1 : state + 1),
	label: (state) => (state ? `n=${state}` : '')
};

/**
 * Connect with chosen headers and transports, without the fixture's websocket-only default.
 * Resolves `{ socket }` when connected, `{ error }` when the hub refused.
 * @param {string} url
 * @param {{ origin?: string, transports?: string[], auth?: object }} [o]
 */
function tryConnect(url, { origin, transports = ['websocket'], auth } = {}) {
	const socket = connectClient(url, {
		path: '/portal-hub',
		forceNew: true,
		reconnection: false,
		transports,
		auth,
		...(origin === undefined ? {} : { extraHeaders: { origin } })
	});
	return new Promise((resolve) => {
		socket.once('connect', () => resolve({ socket }));
		socket.once('connect_error', (error) => {
			socket.close();
			resolve({ error });
		});
	});
}

describe('allowedOrigins', () => {
	test('a listed origin is accepted, an unlisted one is refused with a short message', async () => {
		const t = await startHub({ allowedOrigins: ['https://dimm.city', 'https://play.dimm.city'] });
		try {
			for (const origin of ['https://dimm.city', 'https://play.dimm.city']) {
				const ok = /** @type {any} */ (await tryConnect(t.url, { origin }));
				assert.ok(ok.socket, `${origin} accepted`);
				ok.socket.close();
			}
			for (const origin of [
				'https://evil.example',
				'https://dimm.city.evil.example',
				'http://dimm.city',
				'https://dimm.city:8443',
				'https://DIMM.city',
				'https://dimm.city/',
				'null',
				''
			]) {
				const refused = /** @type {any} */ (await tryConnect(t.url, { origin }));
				assert.equal(refused.error?.message, 'Origin not allowed', `"${origin}" refused`);
			}
			// the hub keeps serving
			const host = await t.connect();
			assert.ok((await createSession(host)).sessionId);
		} finally {
			await t.close();
		}
	});

	test('a request with no Origin header is accepted, on polling and on websocket', async () => {
		const t = await startHub({ allowedOrigins: ['https://dimm.city'] });
		try {
			for (const transports of [['polling'], ['websocket'], ['polling', 'websocket']]) {
				const r = /** @type {any} */ (await tryConnect(t.url, { transports }));
				assert.ok(r.socket, `no Origin accepted over ${transports}`);
				r.socket.close();
			}
		} finally {
			await t.close();
		}
	});

	test('an empty list refuses every Origin and still accepts a request with none', async () => {
		const t = await startHub({ allowedOrigins: [] });
		try {
			const refused = /** @type {any} */ (await tryConnect(t.url, { origin: 'https://dimm.city' }));
			assert.equal(refused.error?.message, 'Origin not allowed');
			const polled = /** @type {any} */ (
				await tryConnect(t.url, { origin: 'https://dimm.city', transports: ['polling'] })
			);
			assert.equal(polled.error?.message, 'Origin not allowed');
			const ok = /** @type {any} */ (await tryConnect(t.url));
			assert.ok(ok.socket);
			ok.socket.close();
		} finally {
			await t.close();
		}
	});

	test('a request with no Origin header cannot use JSONP polling, which a script tag on any site can read', async () => {
		// A cross-site <script src> GET carries no Origin header, and JSONP polling answers it with
		// JavaScript the page can read, sid included. Everything after it (a form POST of the connect
		// packet, more script GETs) then rides a session whose handshake had no Origin.
		const t = await startHub({ allowedOrigins: ['https://dimm.city'] });
		try {
			const base = `${t.url}/portal-hub/?EIO=4&transport=polling`;
			const open = await (await fetch(`${base}&j=0`)).text();
			const sid = /sid\\*":\\*"([\w-]+)/.exec(open)?.[1];
			assert.ok(sid, `the polling session opened: ${open}`);
			await fetch(`${base}&sid=${sid}`, {
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' },
				body: 'd=40'
			});
			const answer = await (await fetch(`${base}&j=0&sid=${sid}`)).text();
			assert.ok(!answer.includes('40{'), `the connect packet was not accepted: ${answer}`);
			assert.match(answer, /Origin not allowed/);
			assert.equal(t.io.sockets.sockets.size, 0);

			// Plain polling and websocket without an Origin header still work (see the test above).
			const ok = /** @type {any} */ (await tryConnect(t.url, { transports: ['polling'] }));
			assert.ok(ok.socket);
			ok.socket.close();
		} finally {
			await t.close();
		}
	});

	test('a refused connection never reaches a handler', async () => {
		const t = await startHub({ allowedOrigins: ['https://dimm.city'] });
		try {
			const refused = /** @type {any} */ (await tryConnect(t.url, { origin: 'https://evil.example' }));
			assert.ok(refused.error);
			assert.equal(t.io.sockets.sockets.size, 0, 'no socket was ever accepted');
		} finally {
			await t.close();
		}
	});

	test('with the option unset nothing is checked', async () => {
		const t = await startHub();
		try {
			const r = /** @type {any} */ (await tryConnect(t.url, { origin: 'https://anything.example' }));
			assert.ok(r.socket);
			r.socket.close();
		} finally {
			await t.close();
		}
	});

	test('something that is not an array of strings throws at startup', () => {
		for (const allowedOrigins of ['https://dimm.city', 5, {}, [1], [null], ['a', undefined]]) {
			assert.throws(
				() => createPortalServer(new Server(), { allowedOrigins }),
				TypeError,
				String(allowedOrigins)
			);
		}
		for (const authenticate of ['x', 5, {}, null]) {
			assert.throws(
				() => createPortalServer(new Server(), { authenticate }),
				TypeError,
				String(authenticate)
			);
		}
	});
});

describe('authenticate: refusing connections', () => {
	test('a missing, invalid, throwing or rejecting hook refuses the connection and the hub keeps serving', async () => {
		const errors = mock.method(console, 'error', () => {});
		const bad = {
			falsy: () => null,
			undefined: () => undefined,
			zero: () => 0,
			'a string': () => 'ada',
			'no id': () => ({ name: 'A' }),
			'empty id': () => ({ id: '', name: 'A' }),
			'id too long': () => ({ id: 'x'.repeat(129), name: 'A' }),
			'numeric id': () => ({ id: 7, name: 'A' }),
			'no name': () => ({ id: 'u1' }),
			'blank name': () => ({ id: 'u1', name: '   ' }),
			'name too long': () => ({ id: 'u1', name: 'n'.repeat(61) }),
			'name not a string': () => ({ id: 'u1', name: 5 }),
			'canCreate not a boolean': () => ({ id: 'u1', name: 'A', canCreate: 'yes' }),
			'canCreate null': () => ({ id: 'u1', name: 'A', canCreate: null }),
			throws: () => {
				throw new Error('secret-token-text');
			},
			'throws a string': () => {
				throw 'nope';
			},
			rejects: () => Promise.reject(new Error('secret-token-text')),
			'a getter that throws': () => ({
				get id() {
					throw new Error('x');
				},
				name: 'A'
			})
		};
		try {
			for (const [label, fn] of Object.entries(bad)) {
				const t = await startHub({ authenticate: fn });
				try {
					const r = /** @type {any} */ (await tryConnect(t.url, { auth: { token: 'ada' } }));
					assert.equal(r.error?.message, 'Authentication failed', label);
					assert.equal(t.io.sockets.sockets.size, 0, label);
				} finally {
					await t.close();
				}
			}
			// one hub whose hook fails for one visitor and not for the next
			const t = await startHub({
				authenticate: (h) => {
					if (h.auth?.token === 'boom') throw new Error('x');
					return USERS[h.auth?.token];
				}
			});
			try {
				for (let i = 0; i < 3; i++) {
					const r = /** @type {any} */ (await tryConnect(t.url, { auth: { token: 'boom' } }));
					assert.ok(r.error);
				}
				const ada = await connectAs(t, 'ada');
				assert.equal((await createSession(ada)).player.name, 'Ada');
			} finally {
				await t.close();
			}
			assert.ok(errors.mock.calls.length > 0, 'the failures were logged');
			for (const call of errors.mock.calls) {
				assert.ok(!JSON.stringify(call.arguments).includes('secret-token-text'), 'error text not logged');
			}
		} finally {
			mock.restoreAll();
		}
	});

	test('the hook gets the handshake (headers, auth, query, address) and not the socket', async () => {
		/** @type {any} */
		let seen;
		const t = await startHub({
			authenticate: (h) => {
				seen = h;
				return USERS.ada;
			}
		});
		try {
			const socket = connectClient(`${t.url}?x=1`, {
				path: '/portal-hub',
				forceNew: true,
				reconnection: false,
				transports: ['websocket'],
				auth: { token: 'tok', extra: 7 },
				extraHeaders: { cookie: 'sid=abc' }
			});
			await once(socket, 'connect');
			socket.close();
			assert.deepEqual(Object.keys(seen).sort(), ['address', 'auth', 'headers', 'query']);
			assert.deepEqual(seen.auth, { token: 'tok', extra: 7 });
			assert.equal(seen.headers.cookie, 'sid=abc');
			assert.equal(seen.query.x, '1');
			assert.equal(typeof seen.address, 'string');
		} finally {
			await t.close();
		}
	});

	test('an async hook is awaited, and the origin is checked before the hook runs', async () => {
		let calls = 0;
		const t = await startHub({
			allowedOrigins: ['https://dimm.city'],
			authenticate: async (h) => {
				calls++;
				await settle(20);
				return USERS[h.auth?.token];
			}
		});
		try {
			const ok = /** @type {any} */ (
				await tryConnect(t.url, { origin: 'https://dimm.city', auth: { token: 'ada' } })
			);
			assert.ok(ok.socket);
			ok.socket.close();
			assert.equal(calls, 1);
			const refused = /** @type {any} */ (
				await tryConnect(t.url, { origin: 'https://evil.example', auth: { token: 'ada' } })
			);
			assert.equal(refused.error?.message, 'Origin not allowed');
			assert.equal(calls, 1, 'the hook did not run for a refused origin');
		} finally {
			await t.close();
		}
	});

	test('two hubs in one process keep their options apart', async () => {
		const a = await startHub({ authenticate });
		const b = await startHub();
		try {
			const plain = await b.connect();
			assert.ok((await createSession(plain, 'P', 'Whoever')).sessionId);
			const refused = /** @type {any} */ (await tryConnect(a.url));
			assert.ok(refused.error, 'the hub with a hook refuses a visitor the hook does not know');
			const ok = await connectAs(a, 'ada');
			assert.equal((await createSession(ok)).player.name, 'Ada');
		} finally {
			await a.close();
			await b.close();
		}
	});
});

describe('authenticate: seats', () => {
	test('canCreate false cannot create, can join, and a missing canCreate means true', async () => {
		const t = await startHub({ authenticate });
		try {
			const cy = await connectAs(t, 'cy');
			const failed = once(cy, 'error');
			cy.emit('createSession', { name: 'X', player: { name: 'Cy' } });
			assert.match((await failed).message, /not allowed to create/);
			await settle();
			assert.equal(received(cy, 'sessionCreated').length, 0);

			const ada = await connectAs(t, 'ada');
			const created = await createSession(ada);
			const joined = await joinSession(cy, created.sessionId, 'ignored');
			assert.equal(joined.player.name, 'Cy');
			assert.equal(joined.rejoined, false);
		} finally {
			await t.close();
		}
	});

	test('the name is the hook\'s: a name in the payload is ignored', async () => {
		const t = await startHub({ authenticate });
		try {
			const ada = await connectAs(t, 'ada');
			const created = await createSession(ada, 'Table', 'Mallory');
			assert.equal(created.player.name, 'Ada');
			assert.equal(created.host.name, 'Ada');
			// no name at all is fine too
			const bo = await connectAs(t, 'bo');
			const p = once(bo, 'sessionJoined');
			bo.emit('joinSession', { sessionId: created.sessionId });
			assert.equal((await p).player.name, 'Bo');
		} finally {
			await t.close();
		}
	});

	test('the same user on two sockets has one seat', async () => {
		const t = await startHub({ authenticate });
		try {
			const host = await connectAs(t, 'ada');
			const created = await createSession(host);
			const bo1 = await connectAs(t, 'bo');
			const first = await joinSession(bo1, created.sessionId);
			const bo2 = await connectAs(t, 'bo');
			const second = await joinSession(bo2, created.sessionId);
			await settle();
			assert.equal(first.rejoined, false);
			assert.equal(second.rejoined, true);
			assert.equal(second.player.id, first.player.id);
			assert.equal(second.players.length, 1);
			const roster = received(host, 'playersUpdated').at(-1)[0];
			assert.equal(roster.players.length, 1);
			assert.equal(roster.players[0].connected, true);
			// closing one tab keeps the seat connected; closing both does not
			bo1.close();
			await settle();
			assert.equal(received(host, 'playersUpdated').at(-1)[0].players[0].connected, true);
			bo2.close();
			await settle();
			assert.equal(received(host, 'playersUpdated').at(-1)[0].players[0].connected, false);
		} finally {
			await t.close();
		}
	});

	test('the host joining their own session from another tab is the host again', async () => {
		const t = await startHub({ authenticate });
		try {
			const tab1 = await connectAs(t, 'ada');
			const created = await createSession(tab1);
			const tab2 = await connectAs(t, 'ada');
			const joined = await joinSession(tab2, created.sessionId);
			assert.equal(joined.rejoined, true);
			assert.equal(joined.player.host, true);
			assert.equal(joined.player.id, created.player.id);
			assert.equal(joined.players.length, 0);
		} finally {
			await t.close();
		}
	});

	test('leaving keeps the seat with its token and dice state; joining again returns to it', async () => {
		const t = await startHub({ authenticate, diceRules: counting });
		try {
			const host = await connectAs(t, 'ada');
			const created = await createSession(host);
			const bo = await connectAs(t, 'bo');
			const joined = await joinSession(bo, created.sessionId);
			const tab2 = await connectAs(t, 'bo');
			await joinSession(tab2, created.sessionId);
			await settle();

			const rolled = once(host, 'diceRollResult');
			bo.emit('requestDiceRoll', { expression: '1d6' });
			assert.equal((await rolled).next, 'n=1');
			assert.equal((await post(bo, placeToken('bo-token'))).ok, true);
			await settle();

			const beforeLeave = received(host, 'playersUpdated').length;
			bo.emit('leaveSession');
			await settle();
			const roster = received(host, 'playersUpdated').at(-1)[0];
			assert.ok(received(host, 'playersUpdated').length > beforeLeave);
			assert.deepEqual(roster.players, [{ id: joined.player.id, name: 'Bo', connected: false, tokenComponentId: 'bo-token' }]);
			assert.equal(received(tab2, 'rejoinFailed').length, 1, 'the other tab is sent back to the form');
			assert.equal(received(bo, 'rejoinFailed').length, 0, 'the tab that left is told nothing');
			// both are unbound: they can no longer act in the session
			const refused = await post(bo, placeToken('x'));
			assert.equal(refused.ok, false);

			const back = await connectAs(t, 'bo');
			const again = await joinSession(back, created.sessionId);
			assert.equal(again.rejoined, true);
			assert.equal(again.player.id, joined.player.id);
			assert.equal(again.player.tokenComponentId, 'bo-token');
			assert.equal(again.player.diceNext, 'n=1');
			await settle();
			assert.equal(received(host, 'playersUpdated').at(-1)[0].players[0].connected, true);
			// and the dice state really is the old one
			const next = once(host, 'diceRollResult');
			back.emit('requestDiceRoll', { expression: '1d6' });
			assert.equal((await next).next, 'n=2');
		} finally {
			await t.close();
		}
	});

	test('a host who leaves ends the session', async () => {
		const t = await startHub({ authenticate });
		try {
			const host = await connectAs(t, 'ada');
			const created = await createSession(host);
			const bo = await connectAs(t, 'bo');
			await joinSession(bo, created.sessionId);
			const ended = once(bo, 'sessionEnded');
			host.emit('leaveSession');
			assert.equal((await ended).sessionId, created.sessionId);
			const late = await connectAs(t, 'bo');
			const err = once(late, 'error');
			late.emit('joinSession', { sessionId: created.sessionId });
			assert.equal((await err).message, 'Invalid portal ID');
		} finally {
			await t.close();
		}
	});

	test('the seat follows the name the site has now', async () => {
		let name = 'Dee';
		const t = await startHub({
			authenticate: (h) =>
				h.auth?.token === 'dee' ? { id: USERS.dee.id, name } : USERS[h.auth?.token]
		});
		try {
			const host = await connectAs(t, 'ada');
			const created = await createSession(host);
			const first = await connectAs(t, 'dee');
			await joinSession(first, created.sessionId);
			first.close();
			await settle();
			name = 'Dee Renamed';
			// through joinSession
			const second = await connectAs(t, 'dee');
			const joined = await joinSession(second, created.sessionId);
			assert.equal(joined.player.name, 'Dee Renamed');
			await settle();
			assert.equal(received(host, 'playersUpdated').at(-1)[0].players[0].name, 'Dee Renamed');
			// through the handshake
			second.close();
			await settle();
			name = 'Dee Again';
			const third = await connectAs(t, 'dee', { sessionId: created.sessionId });
			await settle();
			assert.equal(received(third, 'sessionJoined')[0][0].player.name, 'Dee Again');
			assert.equal(received(host, 'playersUpdated').at(-1)[0].players[0].name, 'Dee Again');
		} finally {
			await t.close();
		}
	});

	test('a handshake rejoin finds the seat by user; no seat gives rejoinFailed and creates none', async () => {
		const t = await startHub({ authenticate });
		try {
			const host = await connectAs(t, 'ada');
			const created = await createSession(host);
			const bo = await connectAs(t, 'bo');
			const joined = await joinSession(bo, created.sessionId);
			bo.close();
			await settle();

			// the seat is found with no playerId or secret at all
			const back = await connectAs(t, 'bo', { sessionId: created.sessionId });
			await settle();
			const [rejoin] = received(back, 'sessionJoined')[0];
			assert.equal(rejoin.rejoined, true);
			assert.equal(rejoin.player.id, joined.player.id);

			// a user with no seat there: rejoinFailed, and still no seat afterwards
			const cy = await connectAs(t, 'cy', { sessionId: created.sessionId });
			await settle();
			assert.deepEqual(received(cy, 'rejoinFailed'), [[{ sessionId: created.sessionId }]]);
			assert.equal(received(cy, 'sessionJoined').length, 0);
			assert.equal(received(host, 'playersUpdated').at(-1)[0].players.length, 1);
			const stray = once(cy, 'error');
			cy.emit('requestDiceRoll', { expression: '1d6' });
			await stray;

			// a session that does not exist
			const nowhere = await connectAs(t, 'bo', { sessionId: 'nope' });
			await settle();
			assert.equal(received(nowhere, 'rejoinFailed').length, 1);
		} finally {
			await t.close();
		}
	});

	test('someone else\'s playerId and secret open nothing', async () => {
		const t = await startHub({ authenticate });
		try {
			const host = await connectAs(t, 'ada');
			const created = await createSession(host);
			// Cy presents Ada's own seat id and secret, which the join payload gave to Ada
			const cy = await connectAs(t, 'cy', {
				sessionId: created.sessionId,
				playerId: created.player.id,
				secret: created.secret
			});
			await settle();
			assert.equal(received(cy, 'rejoinFailed').length, 1);
			assert.equal(received(cy, 'sessionJoined').length, 0);
			const ack = await post(cy, { commandType: 'add-element', data: {} });
			assert.equal(ack.ok, false);
			// and Ada's own seat is still hers: her stored secret is not needed either
			const ada = await connectAs(t, 'ada', { sessionId: created.sessionId, secret: 'wrong' });
			await settle();
			assert.equal(received(ada, 'sessionJoined')[0][0].player.host, true);
		} finally {
			await t.close();
		}
	});

	test('a handshake with no sessionId does nothing, and the user id appears in no payload', async () => {
		const t = await startHub({ authenticate, diceRules: counting });
		try {
			const sockets = [];
			const host = await connectAs(t, 'ada');
			sockets.push(host);
			const created = await createSession(host);
			const bo = await connectAs(t, 'bo');
			sockets.push(bo);
			await joinSession(bo, created.sessionId);
			const plain = await connectAs(t, 'bo');
			sockets.push(plain);
			await settle();
			assert.equal(received(plain, 'sessionJoined').length, 0);
			assert.equal(received(plain, 'rejoinFailed').length, 0);

			const tab2 = await connectAs(t, 'bo', { sessionId: created.sessionId });
			sockets.push(tab2);
			bo.emit('requestDiceRoll', { expression: '1d6' });
			await post(bo, placeToken('t1'));
			await emitAck(host, 'commandsSince', 0);
			bo.emit('leaveSession');
			const back = await connectAs(t, 'bo');
			sockets.push(back);
			await joinSession(back, created.sessionId);
			const cy = await connectAs(t, 'cy');
			sockets.push(cy);
			await joinSession(cy, created.sessionId);
			await settle();

			let total = 0;
			for (const s of sockets) {
				for (const e of /** @type {any} */ (s).log) {
					total++;
					const text = JSON.stringify(e);
					for (const u of Object.values(USERS)) {
						assert.ok(!text.includes(u.id), `a user id was sent in ${e.event}`);
					}
					assert.ok(!/"?userId"?/.test(text), `a userId field was sent in ${e.event}`);
				}
			}
			assert.ok(total > 15, 'the check looked at real traffic');
		} finally {
			await t.close();
		}
	});

	test('a full session still takes back a user who already has a seat there', async () => {
		const t = await startHub({
			authenticate: (h) => ({ id: `u-${h.auth?.token}`, name: `P${h.auth?.token}` })
		});
		try {
			const host = await t.connect({ token: 'host' });
			const created = await createSession(host);
			const sockets = [];
			for (let i = 0; i < 64; i++) {
				const s = await t.connect({ token: String(i) });
				sockets.push(s);
				s.emit('joinSession', { sessionId: created.sessionId });
			}
			await settle(300);
			assert.equal(received(sockets[63], 'sessionJoined').length, 1, 'the 64th player is in');
			const late = await t.connect({ token: 'late' });
			const full = once(late, 'error');
			late.emit('joinSession', { sessionId: created.sessionId });
			assert.equal((await full).message, 'This session is full.');
			const again = await t.connect({ token: '7' });
			assert.equal((await joinSession(again, created.sessionId)).rejoined, true);
		} finally {
			await t.close();
		}
	});
});

describe('what a hook may throw, and who owns the user', { timeout: 60000 }, () => {
	// A hook that throws a value which throws when it is read must not take the process down.
	// Run in a child process: a rejection nobody handles ends the process.
	for (const [label, thrower] of [
		['a revoked Proxy', 'const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); throw proxy;'],
		[
			'an Error whose name getter throws',
			"const e = new Error('x'); Object.defineProperty(e, 'name', { get() { throw new Error('boom'); } }); throw e;"
		]
	]) {
		test(`a hook that throws ${label} refuses the connection and the hub keeps serving`, () => {
			const code = `
				import { startHub, createSession } from './tests/server/fixtures.js';
				import { io } from 'socket.io-client';
				const t = await startHub({ authenticate: (h) => { if (h.auth.token === 'bad') { ${thrower} } return { id: 'u', name: 'U' }; } });
				const connect = (token) => new Promise((resolve) => {
					const s = io(t.url, { path: '/portal-hub', transports: ['websocket'], reconnection: false, auth: { token } });
					s.on('connect', () => resolve('connected'));
					s.on('connect_error', (e) => resolve(e.message));
					setTimeout(() => resolve('no answer'), 5000);
				});
				console.log(await connect('bad'));
				console.log(await connect('ok'));
				process.exit(0);
			`;
			const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
				cwd: process.cwd(),
				encoding: 'utf8',
				timeout: 30000
			});
			assert.equal(r.status, 0, `the hub process survived: ${r.stderr.split('\n').slice(0, 4).join(' | ')}`);
			assert.deepEqual(r.stdout.trim().split('\n'), ['Authentication failed', 'connected']);
		});
	}

	test('with no options, a site middleware that sets socket.data.user changes nothing', async () => {
		const t = await startHub();
		try {
			t.io.use((socket, next) => {
				socket.data.user = { id: 42, name: 'site user', canCreate: false };
				next();
			});
			const host = await t.connect();
			const created = await createSession(host, 'P', 'Typed');
			assert.equal(created.player.name, 'Typed', 'the typed name, not the site user');
			const p = await t.connect();
			const joined = await joinSession(p, created.sessionId, 'Pip');
			assert.equal(joined.player.name, 'Pip');
			p.emit('leaveSession');
			await settle();
			assert.equal(received(host, 'playersUpdated').at(-1)[0].players.length, 0, 'leaving deletes the seat');
			const q = await t.connect({ sessionId: created.sessionId, playerId: joined.player.id, secret: joined.secret });
			await settle();
			assert.equal(received(q, 'rejoinFailed').length, 1, 'the old secret is dead, as it is without the site middleware');
		} finally {
			await t.close();
		}
	});

	test('with no options, a site user whose id is null does not rename seats', async () => {
		// seats of a hub with no hook have a null userId, which such a site user would match
		const t = await startHub();
		try {
			t.io.use((socket, next) => {
				socket.data.user = { id: null, name: 'Site' };
				next();
			});
			const host = await t.connect();
			const created = await createSession(host, 'P', 'Typed');
			assert.equal(created.player.name, 'Typed');
			const p = await t.connect();
			assert.equal((await joinSession(p, created.sessionId, 'Pip')).player.name, 'Pip');
			p.close();
			await settle();
			const back = await t.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
			await settle();
			assert.equal(received(back, 'sessionJoined')[0][0].player.name, 'Typed');
		} finally {
			await t.close();
		}
	});

	test('with no options, a valid handshake rejoin still works when a site middleware sets socket.data.user', async () => {
		const t = await startHub();
		try {
			t.io.use((socket, next) => {
				socket.data.user = { id: 42, name: 'site user', canCreate: false };
				next();
			});
			const host = await t.connect();
			const created = await createSession(host, 'P', 'Typed');
			const p = await t.connect();
			const joined = await joinSession(p, created.sessionId, 'Pip');
			p.close();
			await settle();
			const back = await t.connect({ sessionId: created.sessionId, playerId: joined.player.id, secret: joined.secret });
			await settle();
			assert.equal(received(back, 'rejoinFailed').length, 0);
			assert.equal(received(back, 'sessionJoined')[0][0].player.id, joined.player.id);
			assert.equal(received(back, 'sessionJoined')[0][0].player.name, 'Pip');
		} finally {
			await t.close();
		}
	});

	test('with a hook, the hook\'s user is not on socket.data', async () => {
		const t = await startHub({ authenticate });
		try {
			const ada = await connectAs(t, 'ada');
			await createSession(ada);
			assert.equal(t.io.sockets.sockets.size, 1);
			for (const socket of t.io.sockets.sockets.values()) assert.equal(socket.data.user, undefined);
		} finally {
			await t.close();
		}
	});

	test('with a hook, a site middleware registered after it cannot change who the user is', async () => {
		const t = await startHub({ authenticate });
		try {
			t.io.use((socket, next) => {
				socket.data.user = { id: 'google-sub-bo-2002', name: 'Imposter', canCreate: true };
				next();
			});
			const cy = await connectAs(t, 'cy');
			const refused = once(cy, 'error');
			cy.emit('createSession', { name: 'X', player: { name: 'Cy' } });
			assert.match((await refused).message, /not allowed to create/, 'the hook says cy cannot create');
			const ada = await connectAs(t, 'ada');
			const created = await createSession(ada);
			assert.equal(created.player.name, 'Ada');
			const joined = await joinSession(cy, created.sessionId);
			assert.equal(joined.player.name, 'Cy');
		} finally {
			await t.close();
		}
	});
});

describe('connection state recovery with a hook', { timeout: 30000 }, () => {
	/** A client that reconnects by itself, as socket.io-client does after a dropped transport. */
	const reconnecting = (t, token) =>
		connectClient(t.url, {
			path: '/portal-hub',
			forceNew: true,
			transports: ['websocket'],
			reconnection: true,
			reconnectionDelay: 20,
			auth: { token }
		});

	/**
	 * `who` joins a table of Ada's and receives a broadcast (recovery needs an event with an offset),
	 * then its transport drops. Resolves when the client is connected again.
	 */
	async function dropAndRecover(t, c) {
		const ada = await connectAs(t, 'ada');
		const created = await createSession(ada);
		if (!c.connected) await once(c, 'connect');
		await joinSession(c, created.sessionId);
		const bystander = await connectAs(t, 'bo');
		const seen = once(c, 'playersUpdated');
		await joinSession(bystander, created.sessionId);
		await seen;
	}

	test('a hook with connection state recovery that skips middlewares is refused at creation', async () => {
		for (const connectionStateRecovery of [{}, { skipMiddlewares: true }]) {
			/** @type {any} */
			let error;
			/** @type {Awaited<ReturnType<typeof startHub>> | undefined} */
			let t;
			try {
				t = await startHub({ authenticate }, { connectionStateRecovery });
			} catch (e) {
				error = e;
			}
			await t?.close(); // only when the hub was wrongly created
			assert.ok(error instanceof Error, `${JSON.stringify(connectionStateRecovery)} is refused`);
			assert.match(error.message, /skipMiddlewares/);
		}
	});

	test('connection state recovery without a hook still works', async () => {
		const t = await startHub({}, { connectionStateRecovery: {} });
		const c = reconnecting(t, 'x');
		try {
			const host = await t.connect();
			const created = await createSession(host);
			if (!c.connected) await once(c, 'connect');
			const joined = await joinSession(c, created.sessionId, 'Pip');
			const bystander = await t.connect();
			const seen = once(c, 'playersUpdated');
			await joinSession(bystander, created.sessionId, 'Bo');
			await seen;
			const back = once(c, 'connect', 5000);
			c.io.engine.close();
			await back;
			assert.equal(c.recovered, true);
			await settle(100);
			assert.equal(c.connected, true);
			// Without a hook the hub forgets the seat of a dropped socket, as it always did, and the
			// recovered socket is an ordinary connected one: it can create a table of its own.
			const own = await createSession(c);
			assert.ok(own.sessionId);
			assert.notEqual(joined.player.id, own.player.id);
		} finally {
			c.close();
			await t.close();
		}
	});

	test('with skipMiddlewares false the recovered socket went through the hook and is the same user', async () => {
		const t = await startHub({ authenticate }, { connectionStateRecovery: { skipMiddlewares: false } });
		// made before anything can fail: a reconnecting client left open keeps the process alive for ever
		const c = reconnecting(t, 'cy');
		try {
			await dropAndRecover(t, c);
			const back = once(c, 'connect', 5000);
			c.io.engine.close();
			await back;
			assert.equal(c.recovered, true);
			await settle(100);
			assert.equal(c.connected, true, 'not closed by the hub');
			c.emit('leaveSession');
			const refused = once(c, 'error');
			c.emit('createSession', { name: 'X', player: { name: 'Mallory' } });
			assert.match((await refused).message, /not allowed to create/, 'still the hook user, who cannot create');
		} finally {
			c.close();
			await t.close();
		}
	});
});

describe('without a hook nothing changes', () => {
	test('leaving still deletes the seat and a new join is a new seat', async () => {
		const t = await startHub();
		try {
			const host = await t.connect();
			const created = await createSession(host);
			const p = await t.connect();
			const first = await joinSession(p, created.sessionId, 'Pip');
			p.emit('leaveSession');
			await settle();
			assert.equal(received(host, 'playersUpdated').at(-1)[0].players.length, 0);
			const q = await t.connect();
			const second = await joinSession(q, created.sessionId, 'Pip');
			assert.notEqual(second.player.id, first.player.id);
			assert.equal(second.rejoined, false);
		} finally {
			await t.close();
		}
	});
});
