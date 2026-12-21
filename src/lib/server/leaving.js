/**
 * Leaving a seat: a player's seat goes for good (a site's user, or a person, keeps theirs), the host's ends a browser's table. A Leave
 * pressed by a page that is in no table (its table was still loading, or could not be) is kept and applied when the table is next
 * loaded, if what the page showed for the seat holds.
 */

import { MAX_PLAYERS, SESSION_ID_PATTERN } from './limits.js';
import { seatOf } from './seats.js';
import { isPlainObject, secretMatches } from './values.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */

/**
 * @param {{
 *   sessions: Map<string, SessionRecord>,
 *   users: import('./middlewares.js').Users,
 *   isBound: (player: PlayerRecord) => boolean,
 *   hook: boolean,
 *   storage: unknown,
 *   ended: ReturnType<typeof import('./writers.js').createWriters>['ended'],
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   writers: ReturnType<typeof import('./writers.js').createWriters>['writers'],
 *   persistMeta: (session: SessionRecord) => void
 * }} deps - `hook`: a site's `authenticate` hook names who a socket is
 */
export function createLeaving({ sessions, users, isBound, hook, storage, ended, sockets, writers, persistMeta }) {
	const { socketsInRoom, unbind, broadcastPlayers, startEmptyTimerIfNeeded, destroySession } = sockets;

	/**
	 * Leaves pressed by a page that was not in the session (the load failed, or had not ended), kept until
	 * the session is next loaded: who left, and what they can show for the seat.
	 * @type {Map<string, { playerId?: string, secret?: string, userId?: string }[]>}
	 */
	const pendingLeaves = new Map();

	/**
	 * A leave from a socket that is in no session: it is applied to the seat its handshake names when the
	 * session is there and the credentials check out, else when it is next loaded.
	 * @param {import('socket.io').Socket} socket
	 */
	function leaveLater(socket) {
		const auth = socket.handshake?.auth;
		if (!isPlainObject(auth) || typeof auth.sessionId !== 'string' || !SESSION_ID_PATTERN.test(auth.sessionId)) return;
		const intent = { playerId: auth.playerId, secret: auth.secret, userId: users.get(socket)?.id };
		const live = sessions.get(auth.sessionId);
		if (live) return applyLeave(live, intent);
		// With no storage no load will come to apply it.
		if (!storage || ended.has(auth.sessionId)) return;
		const list = pendingLeaves.get(auth.sessionId) ?? [];
		if (list.length < MAX_PLAYERS) list.push(intent);
		pendingLeaves.set(auth.sessionId, list);
		// Few and short-lived, but not unbounded: the oldest session's go first.
		if (pendingLeaves.size > 500) pendingLeaves.delete(pendingLeaves.keys().next().value);
	}

	/**
	 * @param {SessionRecord} session
	 * @param {{ playerId?: string, secret?: string, userId?: string }} intent
	 */
	function applyLeave(session, intent) {
		const mine = intent.userId ? seatOf(session, intent.userId) : undefined;
		// With the hook a user has only their own seat; a signed-in person with none here may leave a guest seat they hold the secret of.
		const held = !mine && !(intent.userId && hook) && typeof intent.playerId === 'string' ? session.players.get(intent.playerId) : undefined;
		if (mine) leave(null, session, mine, true);
		else if (held && !isBound(held) && secretMatches(intent.secret, held.secretHash)) leave(null, session, held, false);
	}

	/**
	 * A seat is left: a player's goes for good (with a hook it stays), the host's ends the session.
	 * @param {import('socket.io').Socket|null} socket - null: a leave told to the hub by a socket that is gone
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 * @param {boolean} [keepSeat] - with a hook the seat stays
	 * @param {() => void} [done] - called once the end is stored, or what is pending for the session has been tried
	 */
	function leave(socket, session, player, keepSeat = !!socket && !!player.userId && users.get(socket)?.id === player.userId, done) {
		// A table the API opened is the site's: its seats are the site's to add and take away, and it ends when the site deletes it.
		if (player.host && !session.api) return destroySession(session, done);

		// With a hook the seat stays, so the user finds it again; without one it is gone for good.
		if (!keepSeat && !session.api) {
			session.epochs.set(player.id, player.incarnation);
			session.players.delete(player.id);
			persistMeta(session);
		}
		for (const s of socketsInRoom(session.sessionId)) {
			if (s.data.playerId !== player.id) continue;
			// Other tabs of the leaver must not sit on a dead canvas.
			if (s !== socket) s.emit('rejoinFailed', { sessionId: session.sessionId });
			unbind(s);
		}
		player.connections = 0;
		broadcastPlayers(session);
		startEmptyTimerIfNeeded(session);
		const w = writers.get(session.sessionId);
		if (done) w ? w.tail.then(done) : done();
	}

	/** What follows a load: the leaves pressed while the table was not there, and the timer of a table nobody is at. @param {SessionRecord} session */
	function afterLoad(session) {
		const sessionId = session.sessionId;
		for (const intent of pendingLeaves.get(sessionId) ?? []) applyLeave(session, intent);
		pendingLeaves.delete(sessionId);
		if (!sessions.has(sessionId)) return null; // its host left
		startEmptyTimerIfNeeded(session);
		return session;
	}

	return { leave, leaveLater, applyLeave, afterLoad };
}
