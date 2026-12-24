/**
 * A bound on what the hub holds for Engine.IO connections that do not read.
 *
 * The hub holds things for a connection: the packets queued for it (its `writeBuffer`), what its WebSocket
 * has not written yet, and for long-polling the answers that have not been written out. An answer is written
 * to the HTTP response of one GET and the transport forgets it, so the answers are followed here: each stays
 * counted from the moment the transport takes it until its response has finished, and the TCP socket's own
 * `writableLength` counts too (whichever is larger, per socket). An answer Node has queued behind another one
 * on the same TCP connection (pipelining) has no socket of its own yet: it is counted against the socket of
 * its request.
 *
 * Some things are held once for several connections. Socket.IO encodes a broadcast once: every recipient's
 * packet points at the same text and at the same pre-encoded WebSocket frame (a second copy of that text),
 * and a WebSocket transport writes that same frame to every socket.
 *
 * `unreadBytes` is for one connection: everything it holds, each thing in full. `totalUnreadBytes` is for the
 * process: each thing once. Over the total, connections are dropped by their share of it, where a thing held
 * for n connections counts an n-th of its bytes for each.
 *
 * Only the default Engine.IO server (Node `http` and `ws`) is covered.
 */

import { Socket, transports } from 'engine.io';

/** A packet in a queue: the object and its place, which every recipient has of its own. */
const PACKET = 64;

/** @param {any} data a packet's data: a string, a Buffer, an ArrayBuffer or nothing */
function sizeOf(data) {
	if (typeof data === 'string') return Buffer.byteLength(data);
	if (data && typeof data.byteLength === 'number') return data.byteLength;
	return 0;
}

/** The bytes of the pre-encoded WebSocket frame (a list of Buffers) that the packets of a broadcast keep alive. @param {any} options */
function frameBytes(options) {
	const frame = options?.wsPreEncodedFrame;
	let bytes = 0;
	if (Array.isArray(frame)) for (const part of frame) bytes += sizeOf(part);
	return bytes;
}

/**
 * The things a queued packet keeps alive that the packets of other connections may keep alive too: its data,
 * and the frame of a broadcast. One emit has one `options` object, the same for every recipient, and at most
 * one string, so that object stands for the string; a Buffer stands for itself.
 * @param {any} packet
 * @param {(thing: object, bytes: number) => void} fn
 */
function thingsOf(packet, fn) {
	const { data, options } = packet;
	fn(data && typeof data === 'object' ? data : options || packet, sizeOf(data));
	if (options?.wsPreEncodedFrame) fn(options.wsPreEncodedFrame, frameBytes(options));
}

/**
 * @param {any} engine the Engine.IO server (`io.engine`)
 * @param {{ unreadBytes: number, totalUnreadBytes: number }} bounds `Infinity` switches one off
 */
export function boundUnread(engine, { unreadBytes, totalUnreadBytes }) {
	if (!engine || typeof engine.on !== 'function') return;
	if (unreadBytes === Infinity && totalUnreadBytes === Infinity) return;
	// What follows reads Engine.IO's own fields (package.json pins the version it was written for): a version without them
	// would leave the bound counting nothing, so the hub does not start.
	if (typeof Socket.prototype.onClose !== 'function' || typeof transports.websocket?.prototype?._canSendPreEncodedFrame !== 'function') {
		throw new Error('createPortalServer: this Engine.IO is not the one the unread bound reads (see package.json); the hub cannot bound what it holds');
	}
	const totalled = totalUnreadBytes !== Infinity;

	/** @type {Map<any, any>} */
	const entries = new Map();
	/** @type {any} */
	let timer = null;

	// The things connections share, counted as they are queued and written, so that the total is known without
	// looking at a packet. A thing goes by a number: a note of what a connection holds must not keep it alive.
	/** @type {WeakMap<object, number>} */
	const numbers = new WeakMap();
	let lastNumber = 0;
	/** @param {object} thing */
	const numberOf = (thing) => {
		let n = numbers.get(thing);
		if (!n) numbers.set(thing, (n = ++lastNumber));
		return n;
	};
	/** For each thing held: its bytes, and how many times a connection holds it. @type {Map<number, { bytes: number, count: number }>} */
	const shared = new Map();
	let sharedBytes = 0;
	/** @param {object} thing @param {number} bytes */
	const hold = (thing, bytes) => {
		const n = numberOf(thing);
		const known = shared.get(n);
		if (known) known.count++;
		else {
			shared.set(n, { bytes, count: 1 });
			sharedBytes += bytes;
		}
	};
	/** @param {number} n */
	const release = (n) => {
		const known = shared.get(n);
		if (!known || --known.count > 0) return;
		shared.delete(n);
		sharedBytes -= known.bytes;
	};

	/** The WebSocket of an Engine.IO socket's transport, if it has one. @param {any} socket */
	const wsOf = (socket) => (socket.transport?.name === 'websocket' ? socket.transport.socket : null);

	/** What the unread polling answers of an entry hold, whatever its transport is now. @param {any} e */
	function tcpHeld(e) {
		let total = 0;
		for (const [tcp, pending] of e.tcp) {
			const length = tcp.destroyed ? 0 : tcp.writableLength || 0;
			if (pending === 0 && length === 0) e.tcp.delete(tcp);
			else total += Math.max(pending, length);
		}
		return total;
	}

	/** Everything an entry holds now, each thing in full. @param {any} e */
	function held(e) {
		let total = e.queued + tcpHeld(e);
		const ws = e.ws;
		if (ws && ws.readyState !== 3) total += ws.bufferedAmount || 0;
		return total;
	}

	/** The frames a WebSocket transport was writing are written: the connection no longer holds them. @param {any} e */
	function landed(e) {
		if (!e.flight) return;
		for (const n of e.flight.frames) release(n);
		e.flight = null;
	}

	/**
	 * What an entry holds that is made for it alone: its polling answers, its packet objects, and what its
	 * WebSocket transport encodes itself. A batch counts in full until the transport has written all of it.
	 * @param {any} e
	 */
	function own(e) {
		if (e.flight && e.socket.transport?.writable) landed(e);
		return tcpHeld(e) + PACKET * e.packets + (e.flight ? e.flight.own : 0);
	}

	/** Destroy every TCP connection of an entry that still holds data. @param {any} e @param {boolean} all */
	function destroyTcp(e, all) {
		const ws = e.ws;
		if (ws && (all || (ws.bufferedAmount || 0) > 0) && ws.readyState !== 3) ws.terminate();
		for (const [tcp, pending] of e.tcp) {
			if (all || pending > 0 || tcp.writableLength > 0) tcp.destroy();
		}
		e.tcp.clear();
	}

	/** Drop a connection at once: no close handshake, nothing kept. @param {any} e */
	function drop(e) {
		if (e.dropped) return;
		e.dropped = true;
		const socket = e.socket;
		try {
			// The answer a polling client is waiting on is not in `e.tcp` until it is written.
			const waiting = socket.transport?.res?.socket || socket.transport?.req?.socket;
			if (waiting) e.tcp.set(waiting, e.tcp.get(waiting) || 0);
			destroyTcp(e, true);
		} catch {
			// The sockets are destroyed one way or another below.
		}
		try {
			socket.close(true);
			if (socket.readyState !== 'closed') socket.onClose('forced close');
			socket.writeBuffer = [];
			socket.packetsFn = [];
			socket.sentCallbackFn = [];
		} catch {
			// Never throw out of a listener of the Engine.IO server: that takes the process down.
		}
		e.queued = e.data = e.packets = 0;
	}

	function sweep() {
		try {
			if (!totalled) return;
			const list = [...entries.values()];
			let total = 0;
			for (const e of list) total += own(e);
			if (total + sharedBytes <= totalUnreadBytes) return;

			// Over the total: now the packets say who holds which thing. A thing held for n connections counts an
			// n-th of its bytes for each; the largest share goes first, and the shares are worked out again.
			/** @type {Map<number, { bytes: number, holders: Set<any> }>} */
			const things = new Map();
			const all = list.map((e) => {
				/** @type {Set<number>} */
				const mine = new Set();
				const x = { e, own: own(e), mine, share: 0 };
				const add = (/** @type {number} */ n) => {
					const known = shared.get(n);
					if (!known) return;
					mine.add(n);
					const thing = things.get(n);
					if (thing) thing.holders.add(x);
					else things.set(n, { bytes: known.bytes, holders: new Set([x]) });
				};
				for (const packet of e.socket.writeBuffer || []) thingsOf(packet, (thing) => add(numberOf(thing)));
				for (const n of e.flight?.frames || []) add(n);
				return x;
			});
			for (const thing of things.values()) total += thing.bytes;
			for (const x of all) {
				x.share = x.own;
				for (const n of x.mine) {
					const thing = /** @type {{ bytes: number, holders: Set<any> }} */ (things.get(n));
					x.share += thing.bytes / thing.holders.size;
				}
			}
			while (total > totalUnreadBytes && all.length) {
				let most = 0;
				for (let i = 1; i < all.length; i++) if (all[i].share > all[most].share) most = i;
				const [x] = all.splice(most, 1);
				total -= x.own;
				for (const n of x.mine) {
					const thing = /** @type {{ bytes: number, holders: Set<any> }} */ (things.get(n));
					const holders = thing.holders.size;
					thing.holders.delete(x);
					// The last holder frees the thing; before that, the others' shares of it grow.
					if (holders === 1) total -= thing.bytes;
					else for (const y of thing.holders) y.share += thing.bytes / (holders - 1) - thing.bytes / holders;
				}
				drop(x.e);
			}
		} catch {
			// A sweep that fails is tried again a second later.
		}
	}

	/** @param {any} socket */
	function track(socket) {
		try {
			if (entries.has(socket)) return;
			// A connection whose queues are not where this reads them could hold without bound: it is not kept.
			if (!Array.isArray(socket.writeBuffer) || !Array.isArray(socket.packetsFn) || !Array.isArray(socket.sentCallbackFn)) {
				console.error('Portal: this Engine.IO keeps its queues elsewhere; the connection is closed (see package.json)');
				socket.close(true);
				return;
			}
			// `queued`: the bytes of the packets in the queue, of the frames they carry and of the packet objects.
			// `data`: of the packets' data alone, which is what a polling answer is made of. `flight`: what a
			// WebSocket transport is writing: the frames it shares, by number, and the bytes it encodes itself.
			const e = { socket, queued: 0, data: 0, packets: 0, ws: wsOf(socket), tcp: new Map(), watched: new Map(), flight: /** @type {any} */ (null), dropped: false };
			const queue = (/** @type {any} */ packet) => {
				const bytes = sizeOf(packet?.data);
				e.data += bytes;
				e.packets++;
				e.queued += bytes + frameBytes(packet?.options) + PACKET;
			};
			for (const packet of socket.writeBuffer || []) {
				queue(packet);
				if (totalled) thingsOf(packet, hold);
			}
			entries.set(socket, e);
			if (!timer && totalled) {
				timer = setInterval(sweep, 1000);
				timer.unref?.();
			}

			socket.on('packetCreate', (/** @type {any} */ packet) => {
				try {
					queue(packet);
					// A connection that is dropped here never gets this packet into its queue: nothing of it is held.
					if (unreadBytes !== Infinity && held(e) > unreadBytes) drop(e);
					else if (totalled && packet) thingsOf(packet, hold);
				} catch {
					// see above
				}
			});
			socket.on('flush', (/** @type {any} */ batch) => {
				try {
					const bytes = e.data;
					e.queued = e.data = e.packets = 0;
					const transport = socket.transport;
					const ws = transport?.name === 'websocket';
					if (totalled) {
						landed(e);
						/** @type {{ own: number, frames: number[] }} */
						const flight = { own: 0, frames: [] };
						for (const packet of batch) {
							// A frame the transport writes as it is stays held until it is written; all else leaves with the queue.
							const frame = ws && transport._canSendPreEncodedFrame?.(packet) ? packet.options.wsPreEncodedFrame : null;
							thingsOf(packet, (thing) => (thing === frame ? flight.frames.push(numberOf(thing)) : release(numberOf(thing))));
							if (!frame) flight.own += sizeOf(packet.data);
						}
						if (ws) e.flight = flight;
					}
					if (transport?.name !== 'polling' || !transport.res) return;
					const res = transport.res;
					// A response Node has queued behind another one on the connection has no socket yet; its request has.
					const tcp = res.socket || transport.req?.socket;
					if (!tcp) return;
					e.tcp.set(tcp, (e.tcp.get(tcp) || 0) + bytes);
					let done = false;
					const finished = () => {
						if (done) return;
						done = true;
						if (!e.tcp.has(tcp)) return;
						// `finish` comes once the answer is written out of Node. With none left to write, what the TCP
						// connection holds from now on (a browser or a proxy reuses it) is not this connection's.
						const left = e.tcp.get(tcp) - bytes;
						if (left > 0) e.tcp.set(tcp, left);
						else e.tcp.delete(tcp);
					};
					res.once('finish', finished);
					res.once('close', finished);
					// One listener for the socket, however many answers go through it. A queued response gets no
					// `close` of its own when its connection dies, this one tells.
					if (!e.watched.has(tcp)) {
						const gone = () => {
							e.tcp.delete(tcp);
							e.watched.delete(tcp);
						};
						e.watched.set(tcp, gone);
						tcp.once('close', gone);
					}
				} catch {
					// see above
				}
			});
			socket.on('upgrade', () => {
				try {
					e.ws = wsOf(socket) || e.ws;
				} catch {
					// see above
				}
			});
			socket.once('close', () => {
				try {
					entries.delete(socket);
					if (!entries.size && timer) {
						clearInterval(timer);
						timer = null;
					}
					// Engine.IO empties the queue after this event: what is in it is still what the connection held.
					if (totalled) {
						landed(e);
						for (const packet of socket.writeBuffer || []) thingsOf(packet, (thing) => release(numberOf(thing)));
					}
					// A connection that closes while it holds unwritten data keeps nothing for a close handshake.
					if (!e.dropped && held(e) > 0) destroyTcp(e, false);
					// A TCP connection outlives this connection when a client or a proxy keeps it for other requests: the
					// listeners go now, so that they do not pile up on it and keep this entry alive.
					for (const [tcp, gone] of e.watched) tcp.off('close', gone);
					e.watched.clear();
					e.tcp.clear();
				} catch {
					// see above
				}
			});
		} catch {
			// see above
		}
	}

	engine.on('connection', track);
	for (const socket of Object.values(engine.clients || {})) track(socket);
}
