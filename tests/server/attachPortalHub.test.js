import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { Server } from 'socket.io';
import { io as connectClient } from 'socket.io-client';
import {
	createSession,
	joinSession,
	received,
	settle,
	once,
	post,
	addElement,
	strokeElem
} from './fixtures.js';
import { createPortalServer, dimmCityDice } from '../../src/lib/server/PortalServer.js';
import { attachPortalHub } from '../../src/lib/server/attachPortalHub.js';
import * as serverEntry from '../../src/lib/server/index.js';
import { createPortalToken } from '../../src/lib/server/token.js';

const creds = (payload) => ({
	sessionId: payload.sessionId,
	playerId: payload.player.id,
	secret: payload.secret
});

/** A test authenticate that takes the user straight from the handshake: `{ user: 'u1' }` is user u1. */
const authenticate = (auth) =>
	typeof auth.user === 'string' ? { id: auth.user, name: 'N' } : null;
const as = (user, more = {}) => ({ user, ...more });

/** Send joinSession and wait for whichever answer comes. */
async function join(socket, sessionId, name = 'Player') {
	const p = once(socket, 'sessionJoined');
	socket.emit('joinSession', { sessionId, player: { name } });
	return /** @type {Promise<any>} */ (p);
}

describe('attachPortalHub', () => {
	const SECRET = 'shared with the site';

	/**
	 * A hub made by attachPortalHub on a random port.
	 * @param {Record<string, any>} [options]
	 */
	async function attach(options) {
		const httpServer = http.createServer();
		const hub = attachPortalHub(httpServer, options);
		await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
		const url = `http://127.0.0.1:${/** @type {any} */ (httpServer.address()).port}`;
		/** @type {import('socket.io-client').Socket[]} */
		const clients = [];
		/** @param {Record<string, any>} [auth] @param {string} [path] */
		async function connect(auth, path = '/portal-hub') {
			const socket = connectClient(url, {
				path,
				forceNew: true,
				reconnection: false,
				transports: ['websocket'],
				auth
			});
			clients.push(socket);
			// The same record of received events the fixtures keep, so `received` works here too.
			/** @type {any} */ (socket).log = [];
			socket.onAny((event, ...args) => /** @type {any} */ (socket).log.push({ event, args }));
			await new Promise((resolve, reject) => {
				socket.once('connect', resolve);
				socket.once('connect_error', reject);
			});
			return socket;
		}
		async function close() {
			for (const c of clients) c.disconnect();
			await hub.io.close();
		}
		/** The CORS header the hub answers a polling request from `origin` with. */
		const corsFor = (origin, path = '/portal-hub') =>
			new Promise((resolve, reject) => {
				http
					.get(`${url}${path}/?EIO=4&transport=polling`, { headers: { origin } }, (res) => {
						res.resume();
						resolve(res.headers['access-control-allow-origin']);
					})
					.on('error', reject);
			});
		return { hub, url, connect, close, corsFor };
	}

	test('it serves the hub at /portal-hub with the settings the standalone servers use', async () => {
		const t = await attach();
		try {
			assert.deepEqual(Object.keys(t.hub).sort(), ['io', 'version']);
			assert.equal(typeof t.hub.version, 'string');
			assert.ok(t.hub.io instanceof Server);
			assert.equal(t.hub.io.path(), '/portal-hub');
			const opts = /** @type {any} */ (t.hub.io.engine).opts;
			assert.equal(opts.maxHttpBufferSize, 10e6);
			assert.equal(opts.pingTimeout, 120000);

			const host = await t.connect();
			const created = await createSession(host);
			assert.equal(created.limits.maxCommandBytes, 10e6 - 16384);
			assert.ok(!('diceNext' in created.player), 'no dice rules unless asked for');
			const joined = await joinSession(await t.connect(), created.sessionId);
			assert.equal(joined.host.id, created.player.id);
			// No CORS headers unless an origin is allowed.
			assert.equal(await t.corsFor('https://site.example'), undefined);
		} finally {
			await t.close();
		}
	});

	test('path, corsOrigin, diceRules and the hub options are passed on', async () => {
		const t = await attach({
			path: '/somewhere-else',
			corsOrigin: 'https://site.example',
			diceRules: dimmCityDice,
			maxCommands: 1
		});
		try {
			await assert.rejects(t.connect(undefined, '/portal-hub'));
			const host = await t.connect(undefined, '/somewhere-else');
			const created = await createSession(host);
			assert.equal(created.player.diceNext, '', 'the ruleset is in use');
			assert.equal((await post(host, addElement(strokeElem('one')))).ok, true);
			assert.equal(
				(await post(host, addElement(strokeElem('two')))).ok,
				false,
				'maxCommands reached'
			);
			assert.equal(
				await t.corsFor('https://site.example', '/somewhere-else'),
				'https://site.example'
			);
		} finally {
			await t.close();
		}
	});

	test('without authSecret a token means nothing: everyone is a guest', async () => {
		const t = await attach();
		try {
			const token = createPortalToken({ id: 'u1', name: 'Ari' }, SECRET);
			const created = await createSession(await t.connect({ token }));
			const again = await join(await t.connect({ token }), created.sessionId);
			assert.equal(again.rejoined, false);
			assert.equal(again.player.host, false);
		} finally {
			await t.close();
		}
	});

	test('with authSecret a token from createPortalToken is the user, on any device', async () => {
		const t = await attach({ authSecret: SECRET });
		try {
			const token = createPortalToken({ id: 'u1', name: 'Ari' }, SECRET);
			const host = await t.connect({ token });
			const created = await createSession(host, 'Table', 'Ari');
			// A second token for the same user (another page load), next to stale seat credentials.
			const later = createPortalToken({ id: 'u1', name: 'Ari B.' }, SECRET, {
				expiresInSeconds: 60
			});
			const device = await t.connect({ token: later });
			const back = await join(device, created.sessionId, 'Ari');
			assert.equal(back.rejoined, true);
			assert.equal(back.player.host, true);
			assert.equal(back.player.id, created.player.id);
			assert.equal(back.secret, created.secret);

			// Another user, a token signed with another secret, a changed token and no token are not u1.
			const forged = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
			for (const auth of [
				{ token: createPortalToken({ id: 'u2' }, SECRET) },
				{ token: createPortalToken({ id: 'u1' }, 'not the secret') },
				{ token: forged },
				{ token: 'u1' },
				{ token: { id: 'u1' } },
				{ user: 'u1' },
				{}
			]) {
				const other = await join(await t.connect(auth), created.sessionId, 'Other');
				assert.equal(other.rejoined, false, JSON.stringify(auth).slice(0, 60));
				assert.equal(other.player.host, false);
			}
		} finally {
			await t.close();
		}
	});

	test('an expired token is a guest, and seat credentials still work with it', async () => {
		const t = await attach({ authSecret: SECRET });
		const clock = mock.method(Date, 'now', () => 1_700_000_000_000);
		let expired;
		try {
			expired = createPortalToken({ id: 'u1' }, SECRET, { expiresInSeconds: 60 });
		} finally {
			clock.mock.restore();
		}
		try {
			const host = await t.connect({ token: createPortalToken({ id: 'u1' }, SECRET) });
			const created = await createSession(host);
			const stale = await join(await t.connect({ token: expired }), created.sessionId, 'Late');
			assert.equal(stale.rejoined, false);
			assert.equal(stale.player.host, false);
			host.disconnect();
			await settle();
			const back = await t.connect({ token: expired, ...creds(created) });
			await settle(40);
			const payload = received(back, 'sessionJoined')[0][0];
			assert.equal(payload.rejoined, true);
			assert.equal(payload.player.host, true);
			assert.equal((await post(back, addElement(strokeElem('h')))).ok, true);
		} finally {
			await t.close();
		}
	});

	test('an authenticate given to attachPortalHub is used instead of authSecret', async () => {
		const t = await attach({ authSecret: SECRET, authenticate });
		try {
			const created = await createSession(await t.connect(as('u1')));
			const back = await join(await t.connect(as('u1')), created.sessionId);
			assert.equal(back.rejoined, true);
			const token = createPortalToken({ id: 'u1' }, SECRET);
			const guest = await join(await t.connect({ token }), created.sessionId);
			assert.equal(guest.rejoined, false);
		} finally {
			await t.close();
		}
	});

	test('the server entry exports the hub, the Dimm City dice and attachPortalHub', () => {
		assert.deepEqual(Object.keys(serverEntry).sort(), [
			'attachPortalHub',
			'createPortalServer',
			'dimmCityDice'
		]);
		assert.equal(serverEntry.createPortalServer, createPortalServer);
		assert.equal(serverEntry.attachPortalHub, attachPortalHub);
		assert.equal(serverEntry.dimmCityDice, dimmCityDice);
	});

	test('the hub itself still does not import socket.io', () => {
		for (const file of ['PortalServer.js', 'dimmCityDice.js']) {
			const source = readFileSync(new URL(`../../src/lib/server/${file}`, import.meta.url), 'utf8');
			assert.ok(!/from\s+['"]socket\.io/.test(source), `${file} imports socket.io`);
		}
	});
});
