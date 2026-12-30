import assert from 'node:assert/strict';
import http from 'node:http';
import { after } from 'node:test';
import { Server } from 'socket.io';
import { io as connectClient } from 'socket.io-client';
import { createPortalServer } from '../../src/lib/server/PortalServer.js';

/** What stops each hub still running. A test that fails before its `close()` leaves one, which would keep the file's process, and so the whole run, from ending. */
const running = new Set();
after(() => Promise.allSettled([...running].map((stop) => stop())));

/**
 * Start a hub on a random port. Returns helpers; call `close()` when done.
 * @param {{ emptySessionTtlMs?: number, maxCommands?: number }} [options]
 * @param {Record<string, any>} [ioOptions]
 */
export async function startHub(options = {}, ioOptions = {}) {
	// These tests make far more sessions, joins and commands from one address than the default limits
	// allow, and fill logs on purpose. Only limits.test.js turns limits on.
	options = { limits: false, ...options };
	const httpServer = http.createServer();
	const io = new Server(httpServer, { path: '/portal-hub', ...ioOptions });
	/** @type {ReturnType<typeof createPortalServer>} */
	let hub;
	try {
		hub = createPortalServer(io, options);
	} catch (e) {
		await io.close(); // nothing is listening yet, but the Server must not be left behind
		throw e;
	}
	await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
	const url = `http://127.0.0.1:${/** @type {any} */ (httpServer.address()).port}`;
	/** @type {import('socket.io-client').Socket[]} */
	const clients = [];

	/**
	 * Connect a client and wait until it is connected.
	 * @param {Record<string, any>} [auth]
	 */
	async function connect(auth) {
		const socket = connectClient(url, {
			path: '/portal-hub',
			forceNew: true,
			reconnection: false,
			transports: ['websocket'],
			auth
		});
		clients.push(socket);
		recorder(socket);
		await new Promise((resolve, reject) => {
			socket.once('connect', resolve);
			socket.once('connect_error', reject);
		});
		return socket;
	}

	/** @param {{ crashed?: boolean }} [how] - `crashed`: the process stops with writes held, as a crash does; nothing is waited for */
	async function close({ crashed = false } = {}) {
		if (!running.delete(stop)) return;
		for (const c of clients) c.disconnect();
		await io.close();
		await new Promise((resolve) => httpServer.close(() => resolve(undefined)));
		// What the seats leaving wrote (the last seat of a table is activity): done before a test removes the folder.
		if (!crashed) await hub.flush();
	}

	/** Every connection of this hub: one that a test left open without reading would keep `close()` waiting. @type {Set<import('node:net').Socket>} */
	const sockets = new Set();
	httpServer.on('connection', (socket) => {
		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
	});
	const stop = () => {
		for (const socket of sockets) socket.destroy();
		return close();
	};
	running.add(stop);
	return { io, hub, url, connect, close, httpServer };
}

/**
 * Record every event a socket receives, so tests can assert on what did and did not arrive.
 * @param {import('socket.io-client').Socket} socket
 */
function recorder(socket) {
	/** @type {{ event: string, args: any[] }[]} */
	const log = [];
	socket.onAny((event, ...args) => {
		log.push({ event, args });
		// The sitting, the generation and the scene the socket is in, as the client keeps them: every command names them.
		if (['sessionCreated', 'sessionJoined', 'sittingChanged'].includes(event)) {
			/** @type {any} */ (socket).fence = { ...(/** @type {any} */ (socket).fence), sitting: args[0]?.sitting, generation: args[0]?.generation, ...(args[0]?.sceneId && { sceneId: args[0].sceneId }) };
		}
		if (event === 'sceneChanged') /** @type {any} */ (socket).fence = { .../** @type {any} */ (socket).fence, sceneId: args[0]?.sceneId };
	});
	/** @type {any} */ (socket).log = log;
	// Every packet the socket receives, as the bytes the transport delivered: acks and events alike.
	/** @type {string[]} */
	const raw = [];
	/** @type {any} */ (socket).raw = raw;
	socket.io.on('open', () => /** @type {any} */ (socket.io).engine.on('data', (/** @type {unknown} */ d) => raw.push(String(d))));
}

/**
 * The sitting and generation the socket was last told, for a `postCommand` sent by hand.
 * @param {import('socket.io-client').Socket} socket
 * @returns {{ sitting?: string, generation?: string }}
 */
export const fenceOf = (socket) => /** @type {any} */ (socket).fence ?? {};

/** The host takes a player's seat away. @param {import('socket.io-client').Socket} host @param {string} seat - its id */
export async function removeSeat(host, seat) {
	const done = await emitAck(host, 'seatDelete', { op: crypto.randomUUID(), ...fenceOf(host), seat });
	if (!done.ok) throw new Error(done.error);
}

/**
 * @param {import('socket.io-client').Socket} socket
 * @param {string} event
 * @returns {any[][]} the argument lists of every received `event`
 */
export function received(socket, event) {
	return /** @type {any} */ (socket).log.filter((e) => e.event === event).map((e) => e.args);
}

/** What people wrote, of a chat: without the lines the hub puts there itself (who joined, …). @param {any[]} chat @returns {any[]} */
export const written = (chat) => chat.filter((m) => !m.note);
/** The messages people wrote that a socket was sent. @param {import('socket.io-client').Socket} socket */
export const said = (socket) => written(received(socket, 'chatMessage').map(([m]) => m));

/**
 * Wait until `check()` (which may be async) gives a truthy value, and return it; never a fixed time.
 * The cap only stops a test that would otherwise hang.
 * @template T
 * @param {() => T | Promise<T>} check
 * @param {string} [what]
 * @param {number} [ms]
 * @returns {Promise<T>}
 */
export async function until(check, what = 'condition', ms = 5000) {
	const end = Date.now() + ms;
	for (;;) {
		const value = await check();
		if (value) return value;
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await new Promise((r) => setTimeout(r, 5));
	}
}

/** Let in-flight packets land. Every assertion of absence is preceded by a positive control. */
export const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {import('socket.io-client').Socket} socket
 * @param {string} event
 * @param {number} [ms]
 */
export function once(socket, event, ms = 2000) {
	return new Promise((resolve, reject) => {
		const t = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
		socket.once(event, (payload) => {
			clearTimeout(t);
			resolve(payload);
		});
	});
}

/**
 * @param {import('socket.io-client').Socket} socket
 * @param {string} event
 * @param {any} payload
 * @returns {Promise<any>} the ack
 */
export function emitAck(socket, event, payload) {
	return socket.timeout(2000).emitWithAck(event, payload);
}

/**
 * Resolves once the hub has answered a question this socket asks now, which it answers at once (`commandsSince` with no id):
 * a socket's messages arrive in order, so everything the hub sent it before has arrived. What proves an absence without a wait.
 * @param {import('socket.io-client').Socket} socket
 */
export const caughtUp = (socket) => emitAck(socket, 'commandsSince', -1);

/**
 * Create a session as host; resolves with the JoinPayload.
 * @param {import('socket.io-client').Socket} socket
 * @param {string} [name]
 * @param {string} [hostName]
 * @param {string} [ruleset] - the name of a rule set the hub has: the table plays by it
 */
export async function createSession(socket, name = 'Test Portal', hostName = 'Host', ruleset = undefined) {
	const p = once(socket, 'sessionCreated');
	socket.emit('createSession', { name, player: { name: hostName }, ...(ruleset === undefined ? {} : { ruleset }) });
	const created = await p;
	// A picture is a file of the table: the one every token and image of these tests names (`imageElem`).
	// (A storage that cannot keep files refuses it, and a test with such a storage places no image.)
	await emitAck(socket, 'filePut', { file: PICTURE, type: 'image/png', bytes: PICTURE_BYTES });
	return created;
}

/** The id of the one picture every session of these tests holds, and its bytes (a PNG signature). */
export const PICTURE = 'pic';
export const PICTURE_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);

/**
 * @param {import('socket.io-client').Socket} socket
 * @param {string} sessionId
 * @param {string} [playerName]
 */
let joined = 0;
/** Join as a new seat; with no name given each is a name of its own, as two people at one table must have. */
export async function joinSession(socket, sessionId, playerName = `Player ${++joined}`) {
	const p = once(socket, 'sessionJoined');
	socket.emit('joinSession', { sessionId, player: { name: playerName } });
	return /** @type {Promise<any>} */ (p);
}

/** A host with one joined player, each on its own socket. */
export async function hostAndPlayer(t, playerName = 'Pip') {
	const host = await t.connect();
	const created = await createSession(host);
	const player = await t.connect();
	const joined = await joinSession(player, created.sessionId, playerName);
	await settle(); // let the host's playersUpdated land so tests start from a quiet state
	return { host, player, created, joined };
}

/** The last sequence number used per socket and client id by `post`. */
const posted = new WeakMap();

/**
 * Post a command, numbering it as the next one of this socket and client id, as a client does.
 * Use `emitAck(socket, 'postCommand', ...)` to send a number of your own choosing.
 */
export const post = (socket, data, clientId = 'c1') => {
	const used = posted.get(socket) ?? new Map();
	posted.set(socket, used);
	const seq = (used.get(clientId) ?? 0) + 1;
	used.set(clientId, seq);
	return emitAck(socket, 'postCommand', { data, clientId, seq, ...fenceOf(socket) });
};

// ---- command shapes, matching the serialized js-draw commands in docs/reference/jsdraw-command-fixtures.json ----

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const imageElem = (id, zIndex = 362) => ({
	name: 'image-component',
	zIndex,
	id,
	loadSaveData: {},
	data: { src: `file:${PICTURE}`, label: '', width: 1, height: 1, transform: IDENTITY }
});

export const strokeElem = (id) => ({
	name: 'stroke',
	zIndex: 161,
	id,
	loadSaveData: {},
	data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: 'M0,0l1,1' }]
});

export const addElement = (elem) => ({ commandType: 'add-element', data: { elemData: elem } });
export const erase = (...elems) => ({ commandType: 'erase', data: elems });
export const transformElement = (id, tx = 10, ty = 20) => ({
	commandType: 'transform-element',
	data: { id, transfm: [1, 0, tx, 0, 1, ty, 0, 0, 1], targetZIndex: 463, origZIndex: 362 }
});
export const selectionTransform = (...ids) => ({
	commandType: 'selection-tool-transform',
	data: { elems: ids, selectionCenter: [50, 40, 0], transform: [1, 0, 120, 0, 1, 60, 0, 0, 1], deltaZIndex: 401 }
});
export const inverse = (cmd) => ({ commandType: 'inverse', data: cmd });
export const union = (...cmds) => ({
	commandType: 'union',
	data: { applyChunkSize: 100, data: cmds, description: 'Player token added' }
});
export const duplicate = (...ids) => ({ commandType: 'duplicate', data: ids });
/** js-draw 1.33's form: the originals and the ids the copies get on every client. */
export const duplicateOf = (originalIds, cloneIds) => ({ commandType: 'duplicate', data: { originalIds, cloneIds } });
/** Placement as the real client sends it: add the image, then transform it. */
export const placeToken = (id) => union(addElement(imageElem(id)), transformElement(id));

/**
 * Send an event as a raw Socket.IO packet, bypassing the client encoder, so tests can send values
 * the client library would refuse to encode (very deep nesting, 1e999).
 * @param {import('socket.io-client').Socket} socket
 * @param {string} event
 * @param {string} payloadJson - the payload as JSON text
 */
export function rawEmit(socket, event, payloadJson) {
	/** @type {any} */ (socket.io).engine.write(`2["${event}",${payloadJson}]`);
}

/** Wrap `inner` in `levels` single-element arrays: depth grows by `levels`. */
export const nestedArray = (levels, inner = 0) => {
	let v = inner;
	for (let i = 0; i < levels; i++) v = [v];
	return v;
};

/** The JSON length the hub counts for a stored command. */
export const storedSize = (id, playerId, clientId, data, seq = 1) =>
	JSON.stringify({ id, playerId, clientId, seq, data }).length;

/** A fresh session with a host and a player, plus helpers to inspect and drive the player. */
export async function playerSetup(hub) {
	const ctx = await hostAndPlayer(hub);
	const auth = (p) => ({ sessionId: p.sessionId, playerId: p.player.id, secret: p.secret });
	const tokenOf = async (payload) => {
		const back = await hub.connect(auth(payload));
		await settle(40);
		const id = received(back, 'sessionJoined')[0][0].player.tokenComponentId;
		back.disconnect();
		return id;
	};
	const logLength = async () => (await emitAck(ctx.host, 'commandsSince', 0)).commands.length;
	return {
		...ctx,
		logLength,
		playerToken: () => tokenOf(ctx.joined),
		/** Post as `who` and expect refusal that stores and broadcasts nothing. */
		async refuse(who, cmd, why) {
			const other = who === ctx.player ? ctx.host : ctx.player;
			const before = await logLength();
			const sent = received(other, 'newCommand').length;
			const ack = await post(who, cmd);
			assert.equal(ack.ok, false, why);
			assert.equal(typeof ack.error, 'string');
			await settle(30);
			assert.equal(await logLength(), before, `${why}: stored`);
			assert.equal(received(other, 'newCommand').length, sent, `${why}: broadcast`);
		},
		async accept(who, cmd, why) {
			const ack = await post(who, cmd);
			assert.equal(ack.ok, true, `${why}: ${ack.error}`);
			return ack;
		}
	};
}

/** Number of nodes in a JSON value, counted the way the hub charges them. */
export function countNodes(value) {
	let n = 0;
	const stack = [value];
	while (stack.length) {
		const v = stack.pop();
		n += 1;
		if (Array.isArray(v)) stack.push(...v);
		else if (v && typeof v === 'object') stack.push(...Object.values(v));
	}
	return n;
}

/** What the hub charges against `maxLogBytes` for a stored command: JSON length + 64 per node. */
export const costOf = (id, playerId, clientId, data, seq = 1) =>
	storedSize(id, playerId, clientId, data, seq) + 64 * countNodes(data);
