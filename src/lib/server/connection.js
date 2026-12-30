/**
 * One socket's connection to the hub: its handlers, which never throw out into the process, its errors, its client address (found
 * when first needed) and the caller its seat is. Made when it connects; every socket handler module registers on it.
 */

import { slowDown } from './limitsOption.js';
import { socketPerson } from './seats.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./callers.js').Caller} Caller */

/**
 * @typedef {{
 *   socket: import('socket.io').Socket,
 *   on: (event: string, fn: (...args: any[]) => unknown) => void,
 *   sendError: (message: string, more?: Record<string, any>) => void,
 *   address: () => string,
 *   tooFast: (event: string, ms: number) => void,
 *   callerOf: (ctx: { session: SessionRecord, player: PlayerRecord }) => Caller
 * }} Connection
 */

/**
 * Answer an ack, if there is one; an ack that throws is logged, not thrown.
 * @param {unknown} fn
 * @param {unknown} value
 */
export function reply(fn, value) {
	if (typeof fn !== 'function') return;
	try {
		fn(value);
	} catch (e) {
		console.error('Portal ack failed', e);
	}
}

/**
 * @param {import('socket.io').Socket} socket
 * @param {{ addressOf: (socket: import('socket.io').Socket) => string|null, seatCaller: (session: SessionRecord, player: PlayerRecord, person: string|null) => Caller }} deps
 * @returns {Connection}
 */
export function openConnection(socket, { addressOf, seatCaller }) {
	socket.data ??= {};
	// A recovered connection is bound to no seat until its handshake binds it. With an adapter that copies the stored session data,
	// `socket.data` still names the seat it had.
	if (socket.recovered) {
		delete socket.data.sessionId;
		delete socket.data.playerId;
	}

	/**
	 * Register a handler that can never throw out into the process.
	 * @param {string} event
	 * @param {(...args: any[]) => unknown} fn
	 */
	const on = (event, fn) => {
		socket.on(event, (...args) => {
			try {
				const done = fn(...args);
				if (done instanceof Promise) done.catch((e) => console.error(`Portal handler ${event} failed`, e));
			} catch (e) {
				console.error(`Portal handler ${event} failed`, e);
			}
		});
	};

	/** @param {string} message @param {Record<string, any>} [more] */
	const sendError = (message, more) => socket.emit('error', { message, ...more });
	let addressCache = '';
	/** The client address of this connection, found when first needed. */
	const address = () => (addressCache ||= addressOf(socket));
	/** An event with no ack that is over a rate limit. @param {string} event @param {number} ms */
	const tooFast = (event, ms) => sendError(slowDown(ms), { action: event, retryAfterMs: ms });
	/** A caller for the seat this socket is bound to. @param {{ session: SessionRecord, player: PlayerRecord }} ctx @returns {Caller} */
	const callerOf = ({ session, player }) => seatCaller(session, player, socketPerson(player, socket.data));

	return { socket, on, sendError, address, tooFast, callerOf };
}
