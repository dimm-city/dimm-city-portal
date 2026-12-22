/**
 * A socket coming back to its seat: on connecting, its handshake names a seat (a guest's id and secret, a site's user, a signed-in
 * person, or a seat ticket) and it is bound to that seat once the table is loaded; and its Leave, also while that is still loading
 * (kept, and applied with the load). `whenLoaded` is the one way a socket waits for a stored table.
 */

import { reply } from './connection.js';
import { seatOf, socketPerson } from './seats.js';
import { isPlainObject, secretMatches } from './values.js';
import { playersView } from './views.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */

/**
 * @param {{
 *   sessions: Map<string, SessionRecord>,
 *   users: import('./middlewares.js').Users,
 *   isBound: (player: PlayerRecord) => boolean,
 *   storage: unknown,
 *   ended: ReturnType<typeof import('./writers.js').createWriters>['ended'],
 *   gone: Map<string, string|null>,
 *   loader: { loadingOf: (sessionId: string) => Promise<SessionRecord|null>, loadable: (sessionId: string) => boolean },
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   joinPayload: ReturnType<typeof import('./seatPayload.js').createJoinPayload>,
 *   identity: ReturnType<typeof import('./identity.js').createIdentity>,
 *   persistMeta: (session: SessionRecord) => void,
 *   leaving: ReturnType<typeof import('./leaving.js').createLeaving>,
 *   rememberPerson: ReturnType<typeof import('./tablePeople.js').createTablePeople>['rememberPerson']
 * }} deps - `gone`: the ids that are gone for good (the admin state's); `loader`: loader.js
 */
export function createRejoin({ sessions, users, isBound, storage, ended, gone, loader, sockets, joinPayload, identity, persistMeta, leaving, rememberPerson }) {
	const { loadingOf, loadable } = loader;
	const { bind, context } = sockets;
	const { ticketSeat, ticketHolds } = identity;
	const { leave, leaveLater } = leaving;

	/** Sockets whose handshake rejoin is waiting for a load; the ones among them whose user pressed Leave meanwhile. @type {WeakSet<object>} */
	const rejoining = new WeakSet();
	/** @type {WeakSet<object>} */
	const leftWhileLoading = new WeakSet();

	/** @param {import('socket.io').Socket} socket */
	function tryRejoin(socket) {
		const auth = socket.handshake?.auth;
		if (isPlainObject(auth) && typeof auth.ticket === 'string') return tryTicket(socket, auth.ticket);
		if (!isPlainObject(auth) || typeof auth.sessionId !== 'string' || auth.sessionId === '') return;
		rejoining.add(socket);
		whenLoaded(socket, auth.sessionId, (session) => {
			rejoining.delete(socket);
			// A Leave pressed meanwhile was kept (`leaveLater`) and is applied with the load: nothing is sent.
			if (leftWhileLoading.delete(socket)) return;
			if (socket.data.sessionId) return;
			const user = users.get(socket);
			// With a hook the seat belongs to the user; playerId and secret are not looked at. A signed-in person comes back to the seat bound
			// to them, or, with none here, to a guest seat by its secret as a guest does: coming back binds nothing (only `account.claim` does).
			const mine = session && user ? seatOf(session, user.id) : undefined;
			const player = mine ?? (session && (!user || user.person) && typeof auth.playerId === 'string' ? session.players.get(auth.playerId) : undefined);
			if (!session || session.closed || !player || (!mine && (isBound(player) || (session.api && !session.invites) || !secretMatches(auth.secret, player.secretHash)))) {
				socket.emit('rejoinFailed', session ? { sessionId: auth.sessionId } : { sessionId: auth.sessionId, gone: true });
				return;
			}
			bind(socket, session, player);
			// A holder by the seat's invite secret is the person that secret stands for (`socketPerson`), as long as it stays.
			if (!mine) socket.data.secretHash = player.secretHash;
			socket.emit('sessionJoined', joinPayload(session, player, true, undefined, socketPerson(player, socket.data)));
			socket.to(session.sessionId).emit('playersUpdated', {
				sessionId: session.sessionId,
				...playersView(session)
			});
		}, true);
	}

	/**
	 * A seat ticket takes its seat: checked as `ticketSeat` says, and the seat then follows the name on the ticket.
	 * @param {import('socket.io').Socket} socket
	 * @param {string} token
	 */
	function tryTicket(socket, token) {
		const sessionId = socket.handshake?.auth?.sessionId;
		const refuse = () => socket.emit('rejoinFailed', { sessionId: typeof sessionId === 'string' ? sessionId : null });
		rejoining.add(socket);
		ticketSeat(token).then(
			(found) => {
				const waited = () => rejoining.delete(socket);
				if (leftWhileLoading.delete(socket) || !socket.connected || socket.data.sessionId) return void waited();
				// Checked again now: the seat or the sitting may have changed while the ticket was looked at.
				if (!found || !ticketHolds(found.session, found.player, found.claims)) return void (waited(), refuse());
				const { session, player, claims } = found;
				// What the seat's invite secret stands for is stored before the holder is let in (`rememberPerson`); then checked again.
				// Still rejoining meanwhile, so a Leave pressed now is kept and the holder is not let in.
				rememberPerson(session, player, claims.person, (ok) => {
					waited();
					if (leftWhileLoading.delete(socket) || !socket.connected || socket.data.sessionId) return;
					if (!ok) return void socket.emit('rejoinUnavailable', { sessionId: session.sessionId, message: 'This portal could not be loaded right now. Try again in a moment.' });
					if (!ticketHolds(session, player, claims)) return refuse();
					bind(socket, session, player);
					socket.data.person = claims.person;
					socket.data.ticket = claims.site;
					if (player.name !== claims.name) {
						player.name = claims.name;
						persistMeta(session);
					}
					socket.emit('sessionJoined', joinPayload(session, player, true, undefined, claims.person));
					socket.to(session.sessionId).emit('playersUpdated', { sessionId: session.sessionId, ...playersView(session) });
				});
			},
			(e) => {
				console.error('Portal could not check a ticket', e);
				rejoining.delete(socket);
				if (socket.connected) socket.emit('rejoinUnavailable', { sessionId: typeof sessionId === 'string' ? sessionId : null, message: 'This portal could not be loaded right now. Try again in a moment.' });
			}
		);
	}

	/**
	 * Call `then` with the session an id names, or with undefined when there is none. A session that is
	 * only in storage is loaded first (one load however many ask); a socket that has gone away by then,
	 * or whose load failed, is not called back: it is told, as a rejoin (`rejoinUnavailable`, which the
	 * page answers by trying again) or as a request (`error`).
	 * @param {import('socket.io').Socket} socket
	 * @param {string} sessionId
	 * @param {(session: SessionRecord|undefined) => void} then
	 * @param {boolean} [rejoin]
	 */
	function whenLoaded(socket, sessionId, then, rejoin = false) {
		const live = sessions.get(sessionId);
		if (live || !storage || !loadable(sessionId) || ended.has(sessionId) || gone.has(sessionId)) return then(live);
		loadingOf(sessionId)
			.then(
				(session) => {
					if (socket.connected) then(session ?? undefined);
				},
				(e) => {
					console.error('Portal could not load a session', e);
					const message = 'This portal could not be loaded right now. Try again in a moment.';
					if (rejoin) rejoining.delete(socket);
					// A Leave pressed meanwhile is kept for the next load, and the page that pressed it is gone.
					if (rejoin && leftWhileLoading.delete(socket)) return;
					if (socket.connected) {
						if (rejoin) socket.emit('rejoinUnavailable', { sessionId, message });
						else socket.emit('error', { message });
					}
				}
			)
			.catch((e) => console.error('Portal handler failed', e));
	}

	/** @param {import('./connection.js').Connection} connection */
	function registerRejoin({ socket, on }) {
		try {
			tryRejoin(socket);
		} catch (e) {
			console.error('Portal rejoin failed', e);
		}

		on('leaveSession', (ack) => {
			const ctx = context(socket);
			if (!ctx) {
				if (rejoining.has(socket)) leftWhileLoading.add(socket);
				leaveLater(socket);
			} else return leave(socket, ctx.session, ctx.player, undefined, () => reply(ack, undefined));
			reply(ack, undefined); // handled: what the hub sends after this answers what the page did after the Leave
		});
	}

	return { whenLoaded, registerRejoin };
}
