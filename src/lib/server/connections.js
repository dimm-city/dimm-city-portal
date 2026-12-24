/**
 * A hub's connections and their addresses: the client address of a connection (as the `limits.address` option says), a rate limit by
 * address, and the bounds on connections, counted per address when the handshake request arrives, and on what is held for a
 * connection that does not read (unreadBound.js).
 */

import { forgetFull, takeToken } from './rateLimit.js';
import { boundUnread } from './unreadBound.js';

/** @typedef {import('./rateLimit.js').Rule} Rule */
/** @typedef {import('./rateLimit.js').Bucket} Bucket */
/** @typedef {ReturnType<typeof import('./limitsOption.js').resolveLimits>} Limits */

/** @param {unknown} a */
const known = (a) => (a === undefined || a === null ? null : String(a));
/**
 * The client address of a connection, as `limits.address` says; a throw falls back to the connection's own. Null when none
 * is known (a request handed to the API in-process with no address).
 * @param {Limits} lim
 * @returns {(socket: { handshake: any }) => string|null}
 */
export const addressReader = (lim) => (socket) => {
	try {
		return known(lim.address(socket.handshake));
	} catch {
		return known(socket.handshake?.address);
	}
};

/**
 * Take one of an address's tokens for a rule.
 * @param {Map<string, Bucket>} buckets
 * @param {Rule|null} rule
 * @param {string} address
 * @returns {number} 0 when allowed, else the milliseconds to wait
 */
export function addressWait(buckets, rule, address) {
	if (!rule) return 0;
	forgetFull(buckets, rule);
	return takeToken(buckets, address, rule);
}

/**
 * What `addressWait` would answer now, taking nothing: 0 when the address has a token left.
 * @param {Map<string, Bucket>} buckets @param {Rule|null} rule @param {string} address
 */
export function addressBlocked(buckets, rule, address) {
	const bucket = rule && buckets.get(address);
	if (!rule || !bucket) return 0;
	const tokens = Math.min(rule.burst, bucket.tokens + (Math.max(0, Date.now() - bucket.at) * rule.perSecond) / 1000);
	return tokens >= 1 ? 0 : Math.ceil(((1 - tokens) * 1000) / rule.perSecond);
}

/**
 * Bound the connections an engine takes, in all and per address, and what it holds for connections that do not read.
 * @param {import('socket.io').Server} io
 * @param {Limits} lim
 * @param {(socket: { handshake: any }) => string|null} addressOf
 */
export function limitConnections(io, lim, addressOf) {
	// Engine.IO connections, counted when the handshake request arrives: before Socket.IO's connect, and
	// whatever the transport. An engine without `use` (or no engine yet) is left unbounded.
	const engine = /** @type {any} */ (io).engine;
	if (lim.connections !== Infinity && typeof engine?.use === 'function') {
		/** The address of each open connection's handshake request, until it closes. @type {Map<string, number>} */
		const connectionsByAddress = new Map();
		/** @type {WeakMap<object, string>} */
		const handshakeAddress = new WeakMap();
		// The same fields as a Socket.IO handshake, without the `auth` that does not exist yet.
		const addressOfRequest = (/** @type {any} */ req) =>
			addressOf(/** @type {any} */ ({ handshake: { headers: req.headers, address: req.socket?.remoteAddress, query: req._query } }));
		engine.use((/** @type {any} */ req, /** @type {any} */ _res, /** @type {(e?: Error) => void} */ next) => {
			// Requests of a connection that exists (polling, the upgrade) are not new.
			if (req._query?.sid) return next();
			const address = addressOfRequest(req);
			handshakeAddress.set(req, address);
			const perAddress = lim.connections * lim.addressShare;
			if (engine.clientsCount >= lim.connections || (connectionsByAddress.get(address) ?? 0) >= perAddress) {
				return next(new Error('Too many connections'));
			}
			next();
		});
		engine.on('connection', (/** @type {any} */ conn) => {
			const address = handshakeAddress.get(conn.request) ?? addressOfRequest(conn.request);
			connectionsByAddress.set(address, (connectionsByAddress.get(address) ?? 0) + 1);
			conn.once('close', () => {
				const left = (connectionsByAddress.get(address) ?? 1) - 1;
				if (left > 0) connectionsByAddress.set(address, left);
				else connectionsByAddress.delete(address);
			});
		});
	}
	// What the hub holds for a connection that does not read (see unreadBound.js). No engine: nothing to bound.
	boundUnread(/** @type {any} */ (io).engine, { unreadBytes: lim.unreadBytes, totalUnreadBytes: lim.totalUnreadBytes });
}
