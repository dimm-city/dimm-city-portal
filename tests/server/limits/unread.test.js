import { test, describe, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import WebSocket from 'ws';
import { startHub, createSession, post, addElement, imageElem, received, settle, emitAck, until as untilIn } from '../fixtures.js';

/** Wait until `fn()` is true. A cap only stops a test that would hang. */
const until = (/** @type {() => boolean} */ fn, /** @type {string} */ what, ms = 20_000) => untilIn(fn, what, ms);
import { DEFAULT_LIMITS } from '../../../src/lib/server/PortalServer.js';

// What the hub holds for a connection that does not read. Nothing here waits on how fast the machine is:
// a test posts until the thing it is after has happened (or a generous cap says the bound is missing).

setFlagsFromString('--expose-gc'); // for the one test that asks whether something is still held

const MB = 1e6;
/** Every limit but the ones a test names is off, so only the bound under test can act. */
const only = (/** @type {Record<string, any>} */ set) => ({
	...Object.fromEntries(Object.keys(DEFAULT_LIMITS).map((k) => [k, Infinity])),
	...set
});
const BIG_LOG = { maxLogBytes: 1e10, maxCommands: 1e6 };

/** @type {Awaited<ReturnType<typeof startHub>>[]} */
const hubs = [];
/** @type {{ terminate: () => void }[]} */
const raws = [];
/** @param {Record<string, any>} limits @param {Record<string, any>} [ioOptions] */
const hubWith = async (limits, ioOptions = {}) => {
	const t = await startHub({ limits, ...BIG_LOG }, ioOptions);
	hubs.push(t);
	return t;
};
after(async () => {
	for (const r of raws) r.terminate();
	for (const t of hubs) await t.close();
});

/** Text that does not compress, so a command is as large on the wire as in memory. */
const PAD = randomBytes(6_300_000).toString('base64');
let counter = 0;
/** A command whose JSON is about `bytes` long. */
const commandOf = (/** @type {number} */ bytes) => {
	const elem = imageElem(`e${++counter}`);
	elem.data.label = '';
	const base = JSON.stringify(addElement(elem)).length;
	elem.data.label += PAD.slice(0, Math.max(0, bytes - base));
	return addElement(elem);
};
const CHUNK = 500_000;

/** What the test sees a WebSocket connection hold: the unsent packets and what `ws` has not written. */
const hold = (/** @type {any} */ eio) =>
	eio.writeBuffer.reduce((n, p) => n + (typeof p.data === 'string' ? Buffer.byteLength(p.data) : (p.data?.byteLength ?? 0)), 0) +
	(eio.transport?.socket?.bufferedAmount ?? 0);

/** The bytes of a packet as the hub charges them: its data, the pre-encoded WebSocket frame a broadcast carries, and 64 for the packet. */
const charge = (/** @type {any} */ p) =>
	(typeof p.data === 'string' ? Buffer.byteLength(p.data) : (p.data?.byteLength ?? 0)) +
	(p.options?.wsPreEncodedFrame ?? []).reduce((/** @type {number} */ n, /** @type {any} */ part) => n + part.length, 0) +
	64;
/** What the hub charges a WebSocket connection: its unsent packets with their frames, and what `ws` has not written. */
const charged = (/** @type {any} */ eio) => eio.writeBuffer.reduce((/** @type {number} */ n, /** @type {any} */ p) => n + charge(p), 0) + (eio.transport?.socket?.bufferedAmount ?? 0);

const nextMessage = (/** @type {WebSocket} */ ws) => new Promise((resolve) => ws.once('message', (m) => resolve(String(m))));

/** A WebSocket client that joins a session and then stops reading. */
async function stuckWs(/** @type {any} */ t, /** @type {string} */ sessionId, name = 'Stuck') {
	const ws = new WebSocket(`ws://${new URL(t.url).host}/portal-hub/?EIO=4&transport=websocket`);
	ws.on('error', () => {});
	raws.push(ws);
	const sid = JSON.parse((await nextMessage(ws)).slice(1)).sid;
	ws.send('40');
	await nextMessage(ws);
	const joined = new Promise((resolve) => {
		const on = (/** @type {any} */ m) => {
			const text = String(m);
			if (text === '2') ws.send('3');
			if (text.includes('sessionJoined')) {
				ws.off('message', on);
				resolve(undefined);
			}
		};
		ws.on('message', on);
	});
	ws.send(`42["joinSession",{"sessionId":"${sessionId}","player":{"name":"${name}"}}]`);
	await joined;
	const eio = t.io.engine.clients[sid];
	const tcp = eio.transport.socket._socket;
	// Answer the server's pings only until the client stops reading.
	ws.removeAllListeners('message');
	/** @type {any} */ (ws)._socket.pause();
	return { ws, eio, tcp };
}


/** One HTTP request on its own connection (or on the agent's) that is read to the end. */
const httpRequest = (/** @type {any} */ t, /** @type {string} */ method, /** @type {string} */ query, /** @type {any} */ body, /** @type {any} */ agent = false) =>
	new Promise((resolve, reject) => {
		const req = http.request(`${t.url}/portal-hub/?EIO=4&transport=polling${query}`, { method, agent }, (res) => {
			let text = '';
			res.setEncoding('utf8');
			res.on('data', (c) => (text += c));
			res.on('end', () => resolve(text));
		});
		req.on('error', reject);
		req.end(body);
	});

/** A polling connection that has joined, and one TCP connection of its own that is never read. */
async function pollingClient(/** @type {any} */ t, /** @type {string} */ sessionId, name = 'Poll') {
	const sid = JSON.parse(/** @type {string} */ (await httpRequest(t, 'GET', '')).slice(1)).sid;
	await httpRequest(t, 'POST', `&sid=${sid}`, '40');
	await httpRequest(t, 'GET', `&sid=${sid}`);
	await httpRequest(t, 'POST', `&sid=${sid}`, `42["joinSession",{"sessionId":"${sessionId}","player":{"name":"${name}"}}]`);
	let text = '';
	while (!text.includes('sessionJoined')) text += await httpRequest(t, 'GET', `&sid=${sid}`);
	const eio = t.io.engine.clients[sid];
	assert.equal(eio.transport.name, 'polling');
	const client = net.connect(Number(new URL(t.url).port), '127.0.0.1');
	client.on('error', () => {});
	client.pause();
	raws.push({ terminate: () => client.destroy() });
	let n = 0;
	const get = () => client.write(`GET /portal-hub/?EIO=4&transport=polling&sid=${sid}&t=q${n++} HTTP/1.1\r\nHost: x\r\n\r\n`);
	return { sid, eio, client, get };
}
/** The hub has taken the polling answer of a GET. */
const answered = (/** @type {any} */ eio) => eio.readyState === 'closed' || (!eio.transport.writable && eio.writeBuffer.length === 0);
/** The bytes of the packets waiting in an Engine.IO socket's `writeBuffer`. */
const waiting = (/** @type {any} */ eio) =>
	eio.writeBuffer.reduce((n, p) => n + (typeof p.data === 'string' ? Buffer.byteLength(p.data) : (p.data?.byteLength ?? 0)), 0);
/** Post until every one of these has `bytes` waiting. */
async function fillTo(/** @type {any} */ host, /** @type {any[]} */ eios, /** @type {number} */ bytes, size = CHUNK) {
	let n = 0;
	while (eios.some((e) => e.readyState === 'open' && waiting(e) < bytes)) {
		assert.ok(n++ < 200, 'filling never ended');
		assert.equal((await post(host, commandOf(size))).ok, true);
	}
}

/** A WebSocket reader that counts what it is sent and can stop reading and start again. */
async function readerWs(/** @type {any} */ t, /** @type {string} */ sessionId, name) {
	const ws = new WebSocket(`ws://${new URL(t.url).host}/portal-hub/?EIO=4&transport=websocket`);
	ws.on('error', () => {});
	raws.push(ws);
	const r = { ws, eio: /** @type {any} */ (null), got: 0, tcp: /** @type {any} */ (null) };
	/** @type {(v?: any) => void} */
	let joined = () => {};
	const done = new Promise((resolve) => (joined = resolve));
	let sid = '';
	ws.on('message', (m) => {
		const text = String(m);
		if (text.startsWith('0')) {
			sid = JSON.parse(text.slice(1)).sid;
			ws.send('40');
		} else if (text.startsWith('40')) {
			ws.send(`42["joinSession",{"sessionId":"${sessionId}","player":{"name":"${name}"}}]`);
		} else if (text === '2') ws.send('3');
		else if (text.includes('"sessionJoined"')) joined();
		else if (text.startsWith('42["newCommand"')) r.got++;
	});
	await done;
	r.eio = t.io.engine.clients[sid];
	r.tcp = r.eio.transport.socket._socket;
	return r;
}
const pauseReading = (/** @type {any} */ r) => /** @type {any} */ (r.ws)._socket.pause();
const resumeReading = (/** @type {any} */ r) => /** @type {any} */ (r.ws)._socket.resume();

/** A host, a reading player, and the session id. */
async function table(/** @type {any} */ t) {
	const host = await t.connect();
	const created = await createSession(host);
	const player = await t.connect();
	const joined = new Promise((resolve) => player.once('sessionJoined', resolve));
	player.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Pip' } });
	await joined;
	return { host, player, sessionId: created.sessionId };
}

describe('a WebSocket client that does not read', () => {
	test('is dropped when it holds more than unreadBytes; the other seats are untouched and nothing is kept', async () => {
		const U = 5 * MB;
		const t = await hubWith(only({ unreadBytes: U }));
		const { host, player, sessionId } = await table(t);
		const stuck = await stuckWs(t, sessionId);

		let posted = 0;
		let heldWhileOpen = 0;
		while (stuck.eio.readyState !== 'closed') {
			assert.ok(posted < 400, 'it was never dropped');
			const ack = await post(host, commandOf(CHUNK));
			assert.equal(ack.ok, true, ack.error);
			posted++;
			if (stuck.eio.readyState !== 'closed') heldWhileOpen = Math.max(heldWhileOpen, charged(stuck.eio));
		}
		assert.ok(heldWhileOpen <= U, `it held ${heldWhileOpen}, over ${U}, and was still connected`);
		// Dropped by the command that took it over the bound, not before: a command waits as its text and its frame.
		assert.ok(heldWhileOpen + 2 * CHUNK + 4096 > U, `dropped at ${heldWhileOpen} of ${U}`);
		// Gone at once: the TCP connection is destroyed, nothing queued, no close handshake waited for.
		assert.equal(stuck.tcp.destroyed, true);
		await until(() => stuck.eio.writeBuffer.length === 0, 'its buffer is released');
		assert.equal(stuck.eio.transport.socket._socket === null || stuck.eio.transport.socket._socket.destroyed, true);

		// The other seats: connected, and they got every command.
		await until(() => received(player, 'newCommand').length === posted, 'the player gets every command');
		assert.equal(player.connected, true);
		assert.equal(host.connected, true);
		assert.equal((await emitAck(host, 'commandsSince', 1e6)).ok !== false, true);
	});

	test('a connection under the bound is left alone', async () => {
		const t = await hubWith(only({ unreadBytes: 20 * MB }));
		const { host, sessionId } = await table(t);
		const stuck = await stuckWs(t, sessionId);
		for (let i = 0; i < 6; i++) assert.equal((await post(host, commandOf(CHUNK))).ok, true);
		await settle(100);
		assert.equal(stuck.eio.readyState, 'open');
		assert.equal(stuck.tcp.destroyed, false);
	});
});

describe('a long-polling client that does not read', () => {
	/** One HTTP request on its own connection that is read to the end. */
	const request = (/** @type {any} */ t, /** @type {string} */ method, /** @type {string} */ query, body) =>
		new Promise((resolve, reject) => {
			const req = http.request(`${t.url}/portal-hub/?EIO=4&transport=polling${query}`, { method, agent: false }, (res) => {
				let text = '';
				res.setEncoding('utf8');
				res.on('data', (c) => (text += c));
				res.on('end', () => resolve(text));
			});
			req.on('error', reject);
			req.end(body);
		});

	for (const gzip of [false, true]) {
		test(`is dropped when each answer is left unread on a new TCP connection${gzip ? ' (compressed answers)' : ''}`, async () => {
			const ANSWER = 24 * MB;
			// Above twice an answer: what waits for a GET is held as its text and its WebSocket frame.
			const U = 64 * MB;
			const t = await hubWith(only({ unreadBytes: U }));
			const { host, player, sessionId } = await table(t);

			const sid = JSON.parse((await request(t, 'GET', '')).slice(1)).sid;
			await request(t, 'POST', `&sid=${sid}`, '40');
			await request(t, 'GET', `&sid=${sid}`);
			await request(t, 'POST', `&sid=${sid}`, `42["joinSession",{"sessionId":"${sessionId}","player":{"name":"Poll"}}]`);
			let text = '';
			while (!text.includes('sessionJoined')) text += await request(t, 'GET', `&sid=${sid}`);
			const eio = t.io.engine.clients[sid];
			assert.equal(eio.transport.name, 'polling');

			/** @type {net.Socket[]} */
			const sockets = [];
			t.httpServer.on('connection', (s) => sockets.push(s));
			/** @type {Set<net.Socket>} */
			const holding = new Set();
			const port = new URL(t.url).port;
			const clients = [];
			let posted = 0;
			let rounds = 0;
			while (eio.readyState !== 'closed') {
				assert.ok(rounds++ < 10, 'it was never dropped');
				while (hold(eio) < ANSWER && eio.readyState !== 'closed') {
					assert.equal((await post(host, commandOf(CHUNK))).ok, true);
					posted++;
				}
				if (eio.readyState === 'closed') break;
				// The answer goes to a new TCP connection whose client never reads it.
				const client = net.connect(Number(port), '127.0.0.1');
				client.on('error', () => {});
				clients.push(client);
				client.write(
					`GET /portal-hub/?EIO=4&transport=polling&sid=${sid}&t=r${rounds} HTTP/1.1\r\nHost: x\r\n${gzip ? 'Accept-Encoding: gzip\r\n' : ''}\r\n`
				);
				client.pause();
				await until(() => eio.readyState === 'closed' || (!eio.transport.writable && eio.writeBuffer.length === 0), 'the answer is written');
				for (const s of sockets) if (s.writableLength > 0) holding.add(s);
			}
			assert.ok(posted * CHUNK > U - ANSWER);
			if (!gzip) assert.ok(holding.size > 0, 'an answer was left in a TCP socket (the answer must be larger than what the kernel takes)');
			assert.ok(sockets.some((s) => s.destroyed), 'a TCP socket of an answer is destroyed');
			for (const s of holding) assert.equal(s.destroyed, true, 'a socket that held an answer is destroyed');
			assert.equal(eio.writeBuffer.length, 0);
			for (const s of sockets) assert.equal(s.destroyed || s.writableLength === 0, true);

			await until(() => received(player, 'newCommand').length === posted, 'the player gets every command');
			assert.equal(player.connected, true);
			assert.equal(host.connected, true);
			for (const c of clients) c.destroy();
		});
	}
});

describe('a command that waits for one connection', () => {
	test('is charged as its text and its WebSocket frame: a polling client is dropped at half the bound in commands', async () => {
		const U = 10 * MB;
		const t = await hubWith(only({ unreadBytes: U }));
		const { host, sessionId } = await table(t);
		const c = await pollingClient(t, sessionId);
		let posted = 0;
		while (c.eio.readyState === 'open') {
			assert.ok(posted++ < 40, 'it was never dropped');
			assert.equal((await post(host, commandOf(CHUNK))).ok, true);
		}
		assert.ok(Math.abs(posted * CHUNK - U / 2) <= CHUNK, `dropped after ${posted * CHUNK} bytes of commands`);
	});

	test('the frame of a command that every reader has taken is not kept alive', async () => {
		const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 1000 * MB }));
		const host = await t.connect();
		const created = await createSession(host);
		const readers = [];
		for (let i = 0; i < 3; i++) readers.push(await readerWs(t, created.sessionId, `G${i}`));
		/** @type {WeakRef<object>|undefined} */
		let frame;
		readers[0].eio.on('packetCreate', (/** @type {any} */ packet) => {
			if (packet.options?.wsPreEncodedFrame && String(packet.data).includes('newCommand')) frame = new WeakRef(packet.options.wsPreEncodedFrame);
		});
		assert.equal((await post(host, commandOf(CHUNK))).ok, true);
		await until(() => readers.every((r) => r.got === 1), 'every reader gets the command');
		assert.ok(frame, 'the command was broadcast with a pre-encoded frame');
		await settle(50);
		/** @type {() => void} */ (runInNewContext('gc'))();
		assert.equal(frame.deref() === undefined, true, 'something still holds the frame');
	});
});

describe('a client that asks for reads and never reads the answers', () => {
	test('is dropped the same way', async () => {
		const U = 5 * MB;
		const t = await hubWith(only({ unreadBytes: U }));
		const { host, player, sessionId } = await table(t);
		for (let i = 0; i < 3; i++) assert.equal((await post(host, commandOf(CHUNK))).ok, true);
		const stuck = await stuckWs(t, sessionId);

		let asked = 0;
		while (stuck.eio.readyState !== 'closed') {
			assert.ok(asked < 60, 'it was never dropped');
			for (let i = 0; i < 10; i++) stuck.ws.send(`42${asked++}["commandsSince",0]`);
			await settle(5);
		}
		assert.equal(stuck.tcp.destroyed, true);
		await until(() => stuck.eio.writeBuffer.length === 0, 'its buffer is released');
		// Only the connection that asked pays: the others still read.
		assert.equal(player.connected, true);
		assert.equal(host.connected, true);
		const answer = await emitAck(player, 'commandsSince', 0);
		assert.equal(answer.ok !== false, true);
	});
});

describe('the total over all connections', () => {
	test('is checked once a second: the largest holders go first, the smallest stay', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			// What is sent to one connection alone (read answers) is counted for that connection.
			const T = 30 * MB;
			const t = await hubWith(only({ unreadBytes: 1000 * MB, totalUnreadBytes: T }));
			/** @type {Map<string, number>} */
			const asked = new Map();
			t.io.on('connection', (s) => s.on('commandsSince', () => asked.set(s.conn.id, (asked.get(s.conn.id) || 0) + 1)));
			const { host, sessionId } = await table(t);
			for (let i = 0; i < 3; i++) assert.equal((await post(host, commandOf(CHUNK))).ok, true);
			// Each read answer is the log: 1.5 MB. Different clients ask different numbers of times.
			const plan = [24, 16, 10, 1];
			const all = [];
			for (const [i, n] of plan.entries()) {
				const x = await stuckWs(t, sessionId, `C${i}`);
				for (let k = 0; k < n; k++) x.ws.send(`42${k}["commandsSince",0]`);
				all.push(x);
			}
			await until(() => all.every((x, i) => asked.get(x.eio.id) === plan[i]), 'every read is answered');
			const [a, b, c, d] = all;
			assert.equal(c.eio.transport.writable, false, 'the kernel did not take all of what the third was sent');
			assert.ok(all.every((x) => x.eio.readyState === 'open'), 'nobody is dropped between ticks');
			assert.ok(hold(a.eio) > hold(b.eio) && hold(b.eio) > hold(c.eio) && hold(c.eio) > hold(d.eio));

			// 24, 16, 10 and 1 answers of 1.5 MB are 76 MB: the first two go, 16.5 MB are left.
			mock.timers.tick(1000);
			assert.deepEqual(
				all.map((x) => x.eio.readyState),
				['closed', 'closed', 'open', 'open']
			);
			assert.equal(a.tcp.destroyed && b.tcp.destroyed, true);
			assert.equal(c.tcp.destroyed || d.tcp.destroyed, false);
		} finally {
			mock.timers.reset();
		}
	});

	test('a connection over it is dropped within two seconds on the real clock', async () => {
		const T = 3 * MB;
		const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: T }));
		const { host, sessionId } = await table(t);
		const stuck = await stuckWs(t, sessionId);
		while (stuck.eio.readyState === 'open' && hold(stuck.eio) <= T) assert.equal((await post(host, commandOf(CHUNK))).ok, true);
		const start = Date.now();
		await until(() => stuck.eio.readyState === 'closed', 'it is dropped', 5000);
		assert.ok(Date.now() - start < 2500, `dropped after ${Date.now() - start} ms`);
		assert.equal(stuck.tcp.destroyed, true);
	});

	test('a large command that every reader takes at once drops nobody', async () => {
		const t = await hubWith(only({ unreadBytes: 4 * MB, totalUnreadBytes: 64 * MB }));
		const host = await t.connect();
		const created = await createSession(host);
		const max = created.limits.maxCommandBytes;
		const players = [];
		for (let i = 0; i < 8; i++) {
			const p = await t.connect();
			const joined = new Promise((resolve) => p.once('sessionJoined', resolve));
			p.emit('joinSession', { sessionId: created.sessionId, player: { name: `P${i}` } });
			await joined;
			players.push(p);
		}
		const command = commandOf(max - 200);
		assert.ok(JSON.stringify(command).length > max - 400);
		const ack = await post(host, command);
		assert.equal(ack.ok, true, ack.error);
		for (const p of players) await until(() => received(p, 'newCommand').length === 1, 'every player gets the command');
		await settle(1200); // over a sweep of the total
		assert.ok(players.every((p) => p.connected));
		assert.equal(host.connected, true);
	});
});

describe('a connection that closes for another reason', () => {
	/** The same scene on a hub with these limits: a stuck client the hub pings until it times out. */
	async function timedOut(/** @type {any} */ limits) {
		// The pings leave time to fill the connection first: on a slow machine a shorter timeout closed it before it held anything.
		const t = await hubWith(limits, { pingInterval: 1000, pingTimeout: 1000 });
		const { host, sessionId } = await table(t);
		const stuck = await stuckWs(t, sessionId);
		// Stops when the connection is gone too: a loop that waits for a closed connection to hold data never ends.
		while (hold(stuck.eio) === 0 && stuck.eio.readyState === 'open') assert.equal((await post(host, commandOf(CHUNK))).ok, true);
		assert.equal(stuck.eio.readyState, 'open', 'the connection holds unwritten data before it times out');
		/** @type {boolean|undefined} */
		let destroyedAtClose;
		/** @type {string|undefined} */
		let why;
		stuck.eio.once('close', (/** @type {string} */ reason) => {
			why = reason;
			destroyedAtClose = stuck.tcp.destroyed;
		});
		await until(() => why !== undefined, 'the connection times out');
		return { why, destroyedAtClose };
	}

	test('has its TCP connection destroyed at once when it holds unwritten data', async () => {
		const bounded = await timedOut(only({ unreadBytes: 100 * MB }));
		assert.equal(bounded.why, 'ping timeout');
		assert.equal(bounded.destroyedAtClose, true);
	});

	test('control: without the bound the close handshake is waited for', async () => {
		const off = await timedOut(false);
		assert.equal(off.why, 'ping timeout');
		assert.equal(off.destroyedAtClose, false);
	});
});

describe('switching the bounds off', () => {
	/** Floods a stuck client with more than `U` and says whether it was dropped. */
	async function flooded(/** @type {any} */ limits, U = 2 * MB) {
		const t = await hubWith(limits);
		const { host, sessionId } = await table(t);
		const stuck = await stuckWs(t, sessionId);
		let posted = 0;
		while (stuck.eio.readyState === 'open' && hold(stuck.eio) <= 3 * U && posted < 400) {
			assert.equal((await post(host, commandOf(CHUNK))).ok, true);
			posted++;
		}
		await settle(1200);
		return { dropped: stuck.eio.readyState === 'closed', held: hold(stuck.eio) };
	}

	test('control: a small bound drops the client', async () => {
		assert.equal((await flooded(only({ unreadBytes: 2 * MB }))).dropped, true);
	});
	test('unreadBytes: Infinity keeps it', async () => {
		const r = await flooded(only({ unreadBytes: Infinity }));
		assert.equal(r.dropped, false);
		assert.ok(r.held > 2 * MB);
	});
	test('totalUnreadBytes: Infinity keeps it', async () => {
		const r = await flooded(only({ unreadBytes: Infinity, totalUnreadBytes: Infinity }));
		assert.equal(r.dropped, false);
	});
	test('limits: false keeps it', async () => {
		const r = await flooded(false);
		assert.equal(r.dropped, false);
		assert.ok(r.held > 2 * MB);
	});
	test('numbers that are not above 0 are refused', async () => {
		for (const limits of [{ unreadBytes: 0 }, { unreadBytes: '5' }, { totalUnreadBytes: -1 }, { totalUnreadBytes: null }]) {
			await assert.rejects(startHub({ limits }), TypeError, JSON.stringify(limits));
		}
	});
	test('the defaults are 64 MB and 1 GB', () => {
		assert.equal(DEFAULT_LIMITS.unreadBytes, 64 * 1024 * 1024);
		assert.equal(DEFAULT_LIMITS.totalUnreadBytes, 1024 * 1024 * 1024);
	});
});


describe('a polling answer that Node queues behind another one', () => {
	const pipelined = async (/** @type {any} */ t, /** @type {any} */ _host, /** @type {string} */ sessionId) => ({ c: await pollingClient(t, sessionId) });
	/** Two answers on one TCP connection, the first unread: 24 MB, then 12 MB queued behind it. @type {(t: any, host: any, c: any, sockets: net.Socket[]) => Promise<void>} */
	async function twoAnswers(t, host, c, sockets) {
		await fillTo(host, [c.eio], 24 * MB);
		c.get();
		await until(() => answered(c.eio), 'the first answer is taken');
		assert.ok(sockets.some((s) => s.writableLength > 0), 'the first answer is left in a TCP socket');
		await fillTo(host, [c.eio], 12 * MB);
		c.get(); // pipelined: Node queues its response behind the first and gives it no socket
		await until(() => answered(c.eio), 'the second answer is taken');
	}
	/** The server side of every TCP connection made from now on. */
	const sockets_ = (/** @type {any} */ t) => {
		/** @type {net.Socket[]} */
		const list = [];
		t.httpServer.on('connection', (/** @type {net.Socket} */ s) => list.push(s));
		return list;
	};

	test('counts for the connection: it is dropped when both answers and what waits are over unreadBytes', async () => {
		// 56 MB: above the 48 MB it holds while 12 MB wait behind the first answer (24 MB, and 12 MB twice).
		const U = 56 * MB;
		const t = await hubWith(only({ unreadBytes: U }));
		const { host, sessionId } = await table(t);
		const sockets = sockets_(t);
		const { c } = await pipelined(t, host, sessionId);
		await twoAnswers(t, host, c, sockets);
		assert.equal(c.eio.readyState, 'open', 'the 36 MB it holds are under the bound');
		let more = 0;
		while (c.eio.readyState === 'open') {
			assert.ok(more++ * CHUNK < 30 * MB, 'it was never dropped');
			assert.equal((await post(host, commandOf(CHUNK))).ok, true);
		}
		// 36 MB in two answers, and what waits counts twice: over 56 MB after 10 MB. Without the second answer, after 16 MB.
		assert.ok(more * CHUNK <= 12 * MB, `dropped only after ${more * CHUNK} more bytes`);
		assert.ok(sockets.every((s) => s.destroyed || s.writableLength === 0));
	});

	test('several of them, each under unreadBytes, are dropped by the total until it is under', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 80 * MB }));
			const { host, sessionId } = await table(t);
			const sockets = sockets_(t);
			const clients = [];
			for (let i = 0; i < 3; i++) clients.push(await pollingClient(t, sessionId, `Q${i}`));
			const eios = clients.map((c) => c.eio);
			await fillTo(host, eios, 24 * MB);
			for (const c of clients) c.get();
			await until(() => eios.every(answered), 'the first answers are taken');
			assert.ok(sockets.some((s) => s.writableLength > 0));
			await fillTo(host, eios, 12 * MB);
			for (const c of clients) c.get();
			await until(() => eios.every(answered), 'the second answers are taken');
			assert.ok(eios.every((e) => e.readyState === 'open'), 'nobody is dropped between ticks');
			mock.timers.tick(1000);
			// 3 x 36 MB is over 80 MB; one dropped leaves 72 MB.
			assert.deepEqual(eios.map((e) => e.readyState).sort(), ['closed', 'open', 'open']);
		} finally {
			mock.timers.reset();
		}
	});

	for (const how of ['read', 'destroyed']) {
		test(`stops counting when the first answer is ${how === 'read' ? 'read' : 'lost with its TCP connection'}`, async () => {
			const t = await hubWith(only({ unreadBytes: 56 * MB }));
			const { host, sessionId } = await table(t);
			const sockets = sockets_(t);
			const { c } = await pipelined(t, host, sessionId);
			await twoAnswers(t, host, c, sockets);
			if (how === 'read') {
				c.client.on('data', () => {});
				c.client.resume();
			} else c.client.destroy();
			await until(() => sockets.every((s) => s.destroyed || s.writableLength === 0), 'nothing is left to write');
			await until(() => sockets.every((s) => s.destroyed) || how === 'read', 'the connection is gone');
			// 36 MB that are gone, and 16 MB that wait (32 MB as text and frame): over 56 MB only if the gone bytes were still counted.
			await fillTo(host, [c.eio], 16 * MB);
			await settle(300);
			assert.equal(c.eio.readyState, 'open');
		});
	}
});

describe('a keep-alive polling client that reads', () => {
	test('leaves a handful of close listeners on its socket and no warning, however many answers', async () => {
		const warnings = /** @type {string[]} */ ([]);
		const onWarning = (/** @type {Error} */ w) => warnings.push(w.name);
		process.on('warning', onWarning);
		try {
			const t = await hubWith(only({ unreadBytes: 64 * MB, totalUnreadBytes: 1024 * MB }));
			const { host, sessionId } = await table(t);
			/** @type {net.Socket[]} */
			const sockets = [];
			t.httpServer.on('connection', (s) => sockets.push(s));
			const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
			const get = (/** @type {string} */ sid) => httpRequest(t, 'GET', `&sid=${sid}`, undefined, agent);
			const sid = JSON.parse(/** @type {string} */ (await httpRequest(t, 'GET', '', undefined, agent)).slice(1)).sid;
			await httpRequest(t, 'POST', `&sid=${sid}`, '40', agent);
			await get(sid);
			await httpRequest(t, 'POST', `&sid=${sid}`, `42["joinSession",{"sessionId":"${sessionId}","player":{"name":"KA"}}]`, agent);
			let text = '';
			while (!text.includes('sessionJoined')) text += await get(sid);
			const most = () => Math.max(...sockets.filter((s) => !s.destroyed).map((s) => s.listenerCount('close')));
			const before = most();
			for (let i = 0; i < 50; i++) {
				assert.equal((await post(host, commandOf(200))).ok, true);
				let answer = '';
				while (!answer.includes('newCommand')) answer += await get(sid);
			}
			assert.equal(sockets.filter((s) => !s.destroyed).length, 1, 'one TCP connection carried it all');
			assert.ok(most() <= before + 2, `${most()} close listeners, ${before} before`);
			await settle(50);
			assert.deepEqual(warnings.filter((w) => w === 'MaxListenersExceededWarning'), []);
			agent.destroy();
		} finally {
			process.off('warning', onWarning);
		}
	});

	test('many connections, one after the other over one TCP connection (a proxy pool), leave no close listeners behind', async () => {
		const warnings = /** @type {string[]} */ ([]);
		const onWarning = (/** @type {Error} */ w) => warnings.push(w.name);
		process.on('warning', onWarning);
		try {
			const t = await hubWith(only({ unreadBytes: 64 * MB, totalUnreadBytes: 1024 * MB }));
			/** @type {net.Socket[]} */
			const sockets = [];
			t.httpServer.on('connection', (s) => sockets.push(s));
			const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
			for (let i = 0; i < 30; i++) {
				const sid = JSON.parse(/** @type {string} */ (await httpRequest(t, 'GET', '', undefined, agent)).slice(1)).sid;
				await httpRequest(t, 'POST', `&sid=${sid}`, '40', agent);
				await httpRequest(t, 'GET', `&sid=${sid}`, undefined, agent);
				await httpRequest(t, 'POST', `&sid=${sid}`, '1', agent); // Engine.IO's close packet
				await until(() => !t.io.engine.clients[sid], 'the connection is closed');
			}
			const live = sockets.filter((s) => !s.destroyed);
			assert.equal(live.length, 1, 'one TCP connection carried it all');
			assert.ok(live[0].listenerCount('close') <= 3, `${live[0].listenerCount('close')} close listeners`);
			await settle(50);
			assert.deepEqual(warnings.filter((w) => w === 'MaxListenersExceededWarning'), []);
			agent.destroy();
		} finally {
			process.off('warning', onWarning);
		}
	});

	for (const how of ['closes', 'is dropped']) {
		test(`a TCP connection whose answers are written, now carrying another response, is left alone when the connection ${how}`, async () => {
			const t = await hubWith(only({ unreadBytes: 64 * MB, totalUnreadBytes: 1024 * MB }));
			const PAGE = Buffer.alloc(20 * MB, 97);
			// The site's own pages, served by the HTTP server the hub is attached to.
			t.httpServer.on('request', (req, res) => {
				if (req.url?.startsWith('/portal-hub/')) return;
				res.writeHead(200, { 'content-length': PAGE.length });
				res.end(PAGE);
			});
			const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
			const sid = JSON.parse(/** @type {string} */ (await httpRequest(t, 'GET', '', undefined, agent)).slice(1)).sid;
			await httpRequest(t, 'POST', `&sid=${sid}`, '40', agent);
			await httpRequest(t, 'GET', `&sid=${sid}`, undefined, agent);
			// The browser reuses that TCP connection for a page, which it reads slowly.
			let got = 0;
			const page = new Promise((resolve) => {
				http
					.get(`${t.url}/page.js`, { agent }, (res) => {
						res.pause();
						res.on('data', (c) => (got += c.length));
						res.on('end', () => resolve('complete'));
						res.on('aborted', () => resolve('aborted'));
						res.on('error', () => resolve('error'));
						setTimeout(() => res.resume(), 300);
					})
					.on('error', () => resolve('error'));
			});
			await settle(100);
			const eio = t.io.engine.clients[sid];
			if (how === 'closes') await httpRequest(t, 'POST', `&sid=${sid}`, '1'); // from another TCP connection
			else {
				// Over the bound: the connection is dropped with the TCP connections that hold its answers.
				eio.sendPacket('message', 'x'.repeat(64 * MB));
				assert.equal(eio.readyState, 'closed');
			}
			assert.equal(await page, 'complete');
			assert.equal(got, PAGE.length);
			agent.destroy();
		});
	}
});

describe('one broadcast to many readers', () => {
	const BIG = 8 * MB;
	/** A table of `n` WebSocket readers that have stopped reading for now. */
	async function readers(/** @type {any} */ t, /** @type {string} */ sessionId, n) {
		const list = [];
		for (let i = 0; i < n; i++) {
			const r = await readerWs(t, sessionId, `R${i}`);
			pauseReading(r);
			list.push(r);
		}
		return list;
	}

	test('is counted once in the total: readers that have it all coming are not dropped, and get both commands', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			// Two commands of 8 MB: the frame of the first being written, the text and the frame of the second waiting.
			// 24 MB held once (under the 30 MB total), but eight readers each hold all of it.
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 30 * MB }), { maxHttpBufferSize: 10e6 });
			const host = await t.connect();
			const created = await createSession(host);
			const list = await readers(t, created.sessionId, 8);
			for (let i = 0; i < 2; i++) assert.equal((await post(host, commandOf(BIG - 300))).ok, true);
			// They are slow to read for real: what the kernel did not take waits in the hub.
			await until(() => list.every((r) => hold(r.eio) > 3 * MB), 'every reader has left more than 3 MB unread (the kernel took the rest)');
			assert.ok(list.reduce((n, r) => n + charged(r.eio), 0) > 30 * MB, 'counted once per reader it is over the total');
			mock.timers.tick(1000);
			assert.ok(list.every((r) => r.eio.readyState === 'open'), 'nobody is dropped');
			for (const r of list) resumeReading(r);
			await until(() => list.every((r) => r.got === 2), 'every reader gets both commands');
			assert.ok(list.every((r) => r.eio.readyState === 'open'));
		} finally {
			mock.timers.reset();
		}
	});

	test('control: the same bytes sent to each connection alone are counted for each, and the largest holders are dropped', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 20 * MB }), { maxHttpBufferSize: 10e6 });
			const host = await t.connect();
			const created = await createSession(host);
			for (let i = 0; i < 2; i++) assert.equal((await post(host, commandOf(BIG - 300))).ok, true);
			const list = await readers(t, created.sessionId, 8);
			// Each asks for the log: a read answer, made for that connection alone.
			for (const r of list) r.ws.send('421["commandsSince",0]');
			await until(() => list.every((r) => hold(r.eio) > 3 * MB), 'every reader has left more than 3 MB unread');
			assert.ok(list.every((r) => r.eio.readyState === 'open'));
			mock.timers.tick(1000);
			const open = list.filter((r) => r.eio.readyState === 'open');
			assert.ok(open.length >= 1 && open.length <= 3, `${open.length} of 8 left`);
		} finally {
			mock.timers.reset();
		}
	});
});


describe('what the total counts and the order it drops in', () => {
	const BIG = 8 * MB;
	const bigCommand = () => commandOf(BIG - 300);

	/** Move a polling connection to WebSocket and read on it from then on. */
	async function upgradeAndRead(/** @type {any} */ t, /** @type {any} */ c) {
		const ws = new WebSocket(`ws://${new URL(t.url).host}/portal-hub/?EIO=4&transport=websocket&sid=${c.sid}`);
		ws.on('error', () => {});
		raws.push(ws);
		await new Promise((resolve) => ws.once('open', resolve));
		ws.send('2probe');
		await nextMessage(ws);
		ws.send('5');
		ws.on('message', (m) => String(m) === '2' && ws.send('3'));
		await until(() => c.eio.transport.name === 'websocket', 'the connection upgrades');
		return ws;
	}

	test('unread polling answers still count for a connection that has upgraded to WebSocket', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 30 * MB }));
			const { host, sessionId } = await table(t);
			/** @type {net.Socket[]} */
			const sockets = [];
			t.httpServer.on('connection', (s) => sockets.push(s));
			const list = [];
			for (let i = 0; i < 3; i++) {
				const c = await pollingClient(t, sessionId, `U${i}`);
				await fillTo(host, [c.eio], 16 * MB);
				c.get(); // its answer is left unread
				await until(() => answered(c.eio), 'the answer is taken');
				await upgradeAndRead(t, c);
				list.push(c);
			}
			assert.ok(sockets.filter((s) => s.writableLength > 0).length >= 3, 'each answer is left in a TCP socket');
			assert.ok(list.every((c) => c.eio.transport.name === 'websocket' && c.eio.readyState === 'open'));
			// 3 x 16 MB are held in TCP sockets, 30 MB are allowed: one sweep or two drop two of them.
			mock.timers.tick(1000);
			mock.timers.tick(1000);
			assert.deepEqual(list.map((c) => c.eio.readyState).sort(), ['closed', 'closed', 'open']);
		} finally {
			mock.timers.reset();
		}
	});

	test('connections that hold read answers of their own go before the readers of a table', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 50 * MB }), { maxHttpBufferSize: 10e6 });
			// Five connections that never read, each with a read answer of its own (8 MB).
			const evil = await table(t);
			assert.equal((await post(evil.host, bigCommand())).ok, true);
			await until(() => received(evil.player, 'newCommand').length === 1, 'the reading player has the command');
			const attackers = [];
			for (let i = 0; i < 5; i++) {
				const x = await stuckWs(t, evil.sessionId, `X${i}`);
				x.ws.send('421["commandsSince",0]');
				attackers.push(x);
			}
			// A table of four readers that are slow to read what is broadcast to them (16 MB, held once).
			const host = await t.connect();
			const created = await createSession(host);
			const readers = [];
			for (let i = 0; i < 4; i++) {
				const r = await readerWs(t, created.sessionId, `R${i}`);
				pauseReading(r);
				readers.push(r);
			}
			for (let i = 0; i < 2; i++) assert.equal((await post(host, bigCommand())).ok, true);
			await until(() => attackers.every((x) => hold(x.eio) > 2 * MB) && readers.every((r) => hold(r.eio) > 2 * MB), 'everyone holds what it is sent');
			const mostAttacker = Math.max(...attackers.map((x) => hold(x.eio)));
			const leastReader = Math.min(...readers.map((r) => hold(r.eio)));
			assert.ok(leastReader > mostAttacker, `a reader holds ${leastReader}, an attacker ${mostAttacker}: the setup did not reach its state`);
			// 5 x 8 MB of their own, and 24 MB that the four readers share (6 MB each): 64 MB, over 50. Two drops free 16.
			mock.timers.tick(1000);
			assert.equal(readers.filter((r) => r.eio.readyState === 'closed').length, 0, 'no reader is dropped');
			const gone = attackers.filter((x) => x.eio.readyState === 'closed').length;
			assert.ok(gone >= 1 && gone <= 3, `${gone} of the connections that do not read were dropped`);
			for (const r of readers) resumeReading(r);
			await until(() => readers.every((r) => r.got === 2), 'the readers get both commands');
		} finally {
			mock.timers.reset();
		}
	});

	test('a connection that holds its commands alone goes before connections that share theirs', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 30 * MB }), { maxHttpBufferSize: 10e6 });
			// Three readers share two commands; a lone reader holds two commands of its own table.
			const many = await table(t);
			const manyReaders = [];
			for (let i = 0; i < 3; i++) {
				const r = await readerWs(t, many.sessionId, `M${i}`);
				pauseReading(r);
				manyReaders.push(r);
			}
			const alone = await table(t);
			const lone = await readerWs(t, alone.sessionId, 'L');
			pauseReading(lone);
			for (let i = 0; i < 2; i++) {
				assert.equal((await post(many.host, bigCommand())).ok, true);
				assert.equal((await post(alone.host, bigCommand())).ok, true);
			}
			const all = [...manyReaders, lone];
			await until(() => all.every((r) => charged(r.eio) > 20 * MB), 'every reader holds what it is sent');
			// The two players who read have taken theirs: nothing of it is being written any more.
			for (const p of [many.player, alone.player]) await until(() => received(p, 'newCommand').length === 2, 'the reading players have both commands');
			// 24 MB for each table (a frame being written, a text and a frame waiting): 48 MB, over 30. The lone reader's
			// share is all 24 MB, the others' 8 MB each; without it 24 MB are left.
			mock.timers.tick(1000);
			assert.equal(lone.eio.readyState, 'closed');
			assert.ok(manyReaders.every((r) => r.eio.readyState === 'open'));
		} finally {
			mock.timers.reset();
		}
	});

	test('connections that keep a command alive between two of them go before eight readers who are behind on theirs', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 40 * MB }), { maxHttpBufferSize: 10e6 });
			// Three sessions, each with two connections that never read and one command of 8 MB: no drop of one frees it.
			const pairs = [];
			for (let i = 0; i < 3; i++) {
				const own = await t.connect();
				const created = await createSession(own);
				const pair = [await stuckWs(t, created.sessionId, `A${i}`), await stuckWs(t, created.sessionId, `B${i}`)];
				assert.equal((await post(own, bigCommand())).ok, true);
				pairs.push(pair);
			}
			// A table of eight readers who are slow to read two commands.
			const host = await t.connect();
			const created = await createSession(host);
			const readers = [];
			for (let i = 0; i < 8; i++) {
				const r = await readerWs(t, created.sessionId, `R${i}`);
				pauseReading(r);
				readers.push(r);
			}
			for (let i = 0; i < 2; i++) assert.equal((await post(host, bigCommand())).ok, true);
			const attackers = pairs.flat();
			await until(() => attackers.every((x) => charged(x.eio) > 7 * MB) && readers.every((r) => charged(r.eio) > 20 * MB), 'everyone holds what it is sent');
			assert.ok(readers.every((r) => charged(r.eio) > 2 * Math.max(...attackers.map((x) => charged(x.eio)))), 'each reader holds more than twice what an attacker holds');
			// 3 x 8 MB between the pairs (4 MB a connection) and 24 MB between the readers (3 MB each): 48 MB, over 40.
			// One of a pair goes, which frees nothing and leaves all 8 MB to the other, which goes next.
			mock.timers.tick(1000);
			assert.equal(readers.filter((r) => r.eio.readyState === 'closed').length, 0, 'no reader is dropped');
			assert.deepEqual(
				pairs.map((pair) => pair.filter((x) => x.eio.readyState === 'closed').length).sort(),
				[0, 0, 2],
				'one pair is dropped, both of it'
			);
			for (const r of readers) resumeReading(r);
			await until(() => readers.every((r) => r.got === 2), 'the readers get both commands');
		} finally {
			mock.timers.reset();
		}
	});

	test('a command that waits counts as its text and its WebSocket frame, once for all it waits for', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 20 * MB }));
			const { host, sessionId } = await table(t);
			// Two polling connections that never ask again: everything waits in their queues.
			const a = await pollingClient(t, sessionId, 'Wa');
			const b = await pollingClient(t, sessionId, 'Wb');
			await fillTo(host, [a.eio, b.eio], 8 * MB);
			assert.ok(waiting(a.eio) < 9 * MB);
			// 8 MB of text and 8 MB of frames, held once for both: 16 MB, under 20.
			mock.timers.tick(1000);
			assert.deepEqual([a.eio.readyState, b.eio.readyState], ['open', 'open']);
			await fillTo(host, [a.eio, b.eio], 11 * MB);
			assert.ok(waiting(a.eio) < 12 * MB);
			// 11 MB twice is over 20 MB. Both hold all of it, so both go.
			mock.timers.tick(1000);
			assert.deepEqual([a.eio.readyState, b.eio.readyState], ['closed', 'closed']);
			// What they held is forgotten with them: two more with 16 MB between them are left alone.
			const c = await pollingClient(t, sessionId, 'Wc');
			const d = await pollingClient(t, sessionId, 'Wd');
			await fillTo(host, [c.eio, d.eio], 8 * MB);
			mock.timers.tick(1000);
			assert.deepEqual([c.eio.readyState, d.eio.readyState], ['open', 'open']);
		} finally {
			mock.timers.reset();
		}
	});

	test('a command queued for polling players who read is counted once, not once per player', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			// Four players, each with one answer in flight (8 MB, a copy of its own) and the second command queued
			// (its text and its frame, 16 MB, held once): 48 MB. Counted once per player the queue would make it 96 MB.
			const t = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 50 * MB }), { maxHttpBufferSize: 10e6 });
			const { host, player, sessionId } = await table(t);
			const clients = [];
			for (let i = 0; i < 4; i++) {
				const c = await pollingClient(t, sessionId, `S${i}`);
				let text = '';
				let count = 0;
				let bytes = 0;
				c.client.on('data', (chunk) => {
					bytes += chunk.length;
					text = text + chunk.toString('latin1');
					count += text.split('42["newCommand"').length - 1;
					text = text.slice(-14);
				});
				clients.push({ ...c, count: () => count, bytes: () => bytes });
			}
			// Once all have joined, ask until a request is left waiting: the small answers of the joins are taken first.
			for (const c of clients) {
				c.client.resume();
				for (let k = 0; k < 20 && !c.eio.transport.writable; k++) {
					const seen = c.bytes();
					c.get();
					await until(() => c.eio.transport.writable || c.bytes() > seen, 'the hub takes the request');
				}
				c.client.pause();
				assert.ok(c.eio.transport.writable, 'a request waits');
			}
			assert.equal((await post(host, bigCommand())).ok, true);
			assert.equal((await post(host, bigCommand())).ok, true);
			await until(() => clients.every((c) => !c.eio.transport.writable && c.eio.writeBuffer.length >= 1), 'one answer is out and one command waits');
			// The table's WebSocket player reads: once it has both commands its frames are written and it holds none of them, however
			// slowly the system's TCP buffers let them out. Until then the hub does hold a third 8 MB, and the total would count it.
			await until(() => received(player, 'newCommand').length === 2, 'the reading player has both commands');
			mock.timers.tick(1000);
			assert.ok(clients.every((c) => c.eio.readyState === 'open'), 'nobody is dropped');
			// They read now, and ask again for the second command.
			for (const c of clients) c.client.resume();
			await until(() => clients.every((c) => c.count() === 1), 'every player reads the first command');
			for (const c of clients) c.get();
			await until(() => clients.every((c) => c.count() === 2), 'every player gets both commands');
			assert.ok(clients.every((c) => c.eio.readyState === 'open'));
		} finally {
			mock.timers.reset();
		}
	});

	test('the packets are looked at only when a connection has to go', async () => {
		mock.timers.enable({ apis: ['setInterval'] });
		try {
			/** Counts how often the packets of the connection are read. */
			const spy = (/** @type {any} */ eio) => {
				const counter = { reads: 0 };
				let buffer = eio.writeBuffer;
				Object.defineProperty(eio, 'writeBuffer', {
					configurable: true,
					get() {
						counter.reads++;
						return buffer;
					},
					set(v) {
						buffer = v;
					}
				});
				return counter;
			};
			// Within the total: nothing is read.
			const within = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 1000 * MB }));
			const a = await table(within);
			const quiet = await stuckWs(within, a.sessionId);
			for (let i = 0; i < 12; i++) assert.equal((await post(a.host, commandOf(CHUNK))).ok, true);
			await until(() => hold(quiet.eio) > 0, 'the stuck connection holds something');
			const idle = spy(quiet.eio);
			mock.timers.tick(1000);
			assert.equal(idle.reads, 0, 'the sweep walked the packets of a table within the total');

			// Six that hold the same commands: in full for each they are over the total, once they are within it.
			const sharing = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 30 * MB }));
			const c = await table(sharing);
			const six = [];
			for (let i = 0; i < 6; i++) six.push(await stuckWs(sharing, c.sessionId, `S${i}`));
			for (let i = 0; i < 24; i++) assert.equal((await post(c.host, commandOf(CHUNK))).ok, true);
			await until(() => six.every((x) => charged(x.eio) > 10 * MB), 'each holds more than 10 MB');
			assert.ok(six.reduce((n, x) => n + charged(x.eio), 0) > 30 * MB);
			const spies = six.map((x) => spy(x.eio));
			mock.timers.tick(1000);
			assert.ok(six.every((x) => x.eio.readyState === 'open'), 'nobody is dropped');
			assert.deepEqual(spies.map((x) => x.reads), [0, 0, 0, 0, 0, 0], 'the sweep walked the packets though nobody had to go');

			// Over the total: it does walk them (and the control shows the spy sees reads).
			const over = await hubWith(only({ unreadBytes: 100 * MB, totalUnreadBytes: 2 * MB }));
			const b = await table(over);
			const loud = await stuckWs(over, b.sessionId);
			for (let i = 0; i < 12; i++) assert.equal((await post(b.host, commandOf(CHUNK))).ok, true);
			await until(() => hold(loud.eio) > 2 * MB, 'the stuck connection holds more than the total');
			const walked = spy(loud.eio);
			mock.timers.tick(1000);
			assert.ok(walked.reads > 0, 'the sweep did not read the packets when it had to decide');
		} finally {
			mock.timers.reset();
		}
	});
});

describe('the Engine.IO the bound reads', () => {
	test('a hub on an Engine.IO without the fields the bound reads does not start', async () => {
		const { Socket } = await import('engine.io');
		const onClose = Socket.prototype.onClose;
		Socket.prototype.onClose = undefined;
		try {
			await assert.rejects(startHub({ limits: {} }), /Engine\.IO is not the one the unread bound reads/);
		} finally {
			Socket.prototype.onClose = onClose;
		}
		const hub = await startHub({ limits: {} });
		await hub.close();
	});
});
