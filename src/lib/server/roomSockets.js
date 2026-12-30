/**
 * A table's sockets: who is in its room, binding a socket to a seat and unbinding it, telling the table or some of its seats what
 * changed (each seat only what it may see), dropping a socket, ending a table, and the timer that unloads an empty table.
 */

import { itemFor } from './items.js';
import { targetFor } from './targets.js';
import { owns } from './callers.js';
import { newOpaqueId, socketPerson } from './seats.js';
import { MAX_CHAT_MESSAGES, Z_SLOTS } from './limits.js';
import { feedTime, isForSeat, playersView, removedView, seatsTarget, shownSheets, trimFeed, viewer } from './views.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./targets.js').Target} Target */

/**
 * @param {{
 *   io: import('socket.io').Server,
 *   sessions: Map<string, SessionRecord>,
 *   users: WeakMap<object, { id: string, name: string, canCreate: boolean, person?: string }>,
 *   storage: unknown,
 *   emptySessionTtlMs: number,
 *   compactAfterCommands: number,
 *   writers: ReturnType<typeof import('./writers.js').createWriters>['writers'],
 *   persist: (session: SessionRecord) => void,
 *   persistMeta: (session: SessionRecord) => void,
 *   persistRemoval: (session: SessionRecord, afterRemoval?: () => void) => void,
 *   tableEnded: (id: string) => void
 * }} deps - `tableEnded`: a browser's table was deleted (admin.js) - `users`: what the site's hook said about each socket (read, never written, here)
 */
export function createRoomSockets({ io, sessions, users, storage, emptySessionTtlMs, compactAfterCommands, writers, persist, persistMeta, persistRemoval, tableEnded }) {
	/**
	 * @param {SessionRecord} session
	 * @param {import('socket.io').Socket} [except] - a socket that is told some other way
	 */
	function tellHostSnapshotWanted(session, except) {
		for (const s of socketsInRoom(session.sessionId)) {
			if (s !== except && !s.data.aside && s.data.playerId === session.host.id) s.emit('snapshotWanted', { sessionId: session.sessionId });
		}
	}

	/**
	 * Send each socket at the table the roster as its seat is shown it (`playersView`).
	 * @param {SessionRecord} session
	 * @param {import('socket.io').Socket} [except] - a socket that is told some other way
	 */
	function broadcastPlayers(session, except) {
		for (const s of socketsInRoom(session.sessionId)) {
			if (s !== except) s.emit('playersUpdated', { sessionId: session.sessionId, ...playersView(session, session.players.get(s.data.playerId)) });
		}
	}

	/** Tell the host's sockets who is removed from the table now (`removedView`): nobody else is told. @param {SessionRecord} session */
	function tellRemoved(session) {
		sendWhere(session, 'removedUpdated', { sessionId: session.sessionId, removed: removedView(session) }, (seat) => seat.host);
	}

	/**
	 * Send an event to the sockets of the seats `wanted` picks, and to no one else.
	 * @param {SessionRecord} session
	 * @param {string} event
	 * @param {unknown} payload
	 * @param {(seat: PlayerRecord) => boolean} wanted
	 */
	function sendWhere(session, event, payload, wanted) {
		for (const s of socketsInRoom(session.sessionId)) {
			const seat = session.players.get(s.data.playerId);
			if (seat && wanted(seat)) s.emit(event, payload);
		}
	}

	/**
	 * A line the hub puts in the chat itself, of what a seat did (joined, showed a handout, changed a character): `change` is stored with
	 * the change it tells of, and `tell` sends it once that is done. @param {SessionRecord} session @param {{ id: string, name: string }} by @param {string} text - what they did, to read after their name
	 * @param {{ to?: string[], sheet?: boolean, chat?: import('./types.js').ChatMessage[] }} [options] - `to`: the seats that may know of it, as a private message's; `sheet`: it is about a character's sheet; `chat`: the feed it is put after
	 */
	function note(session, by, text, { to, sheet = false, chat = session.chat } = {}) {
		const message = { id: to ? newOpaqueId() : session.chatId + 1, playerId: by.id, playerName: by.name, text, at: feedTime(session), ...(to ? { to } : {}), note: sheet ? 'sheet' : 'table' };
		const change = { chat: trimFeed([...chat, message], MAX_CHAT_MESSAGES, session.players), chatId: to ? session.chatId : session.chatId + 1 };
		return {
			change,
			tell() {
				Object.assign(session, change);
				sendWhere(session, 'chatMessage', message, (seat) => isForSeat(seat, message));
			}
		};
	}

	/**
	 * Tell each seat what an item change is to it, through `itemFor` alone: the item as it now stands
	 * for a seat whose view of it changed, its removal for a seat that saw it and may not now, nothing for
	 * the rest (a seat whose view is as it was is not told that something it cannot see changed).
	 * @param {SessionRecord} session
	 * @param {Item|null} before
	 * @param {Item|null} after
	 */
	function tellItem(session, before, after) {
		tellView(session, itemFor, 'itemChanged', 'itemRemoved', before, after);
	}

	/**
	 * Tell each seat what a participation change is to it, as `tellItem` does: through `seatsTarget` alone. A seat
	 * that loses the copy and the totals (the audience narrowed, the participation left) is sent the smaller view.
	 * @param {SessionRecord} session
	 * @param {Target|null} before
	 * @param {Target|null} after
	 */
	function tellTarget(session, before, after) {
		tellView(session, (who, t) => seatsTarget(session, who, t), 'targetChanged', 'targetRemoved', before, after);
	}

	/**
	 * Tell the owner of a participation, in words, what someone else changed on it (`targetNotice`): sent only to the sockets
	 * `seatsTarget` names its owner (`mine`: the seat at its incarnation, as its person, in its audience), never stored.
	 * @param {SessionRecord} session @param {import('./targets.js').Target} target @param {string} text
	 */
	function tellOwner(session, target, text) {
		for (const s of socketsInRoom(session.sessionId)) {
			const seat = session.players.get(s.data.playerId);
			if (seat && targetFor(viewer(seat, socketPerson(seat, s.data)), target)?.mine) s.emit('targetNotice', { target: target.id, text });
		}
	}

	/**
	 * A player shows their own participation's sheet, once, to every other seat connected now (`targetShown`). Nothing is stored or
	 * recorded and no audience changes: a later join, a reconnect or a replacement is sent nothing of it, and no file is granted.
	 * @param {SessionRecord} session @param {import('./callers.js').Caller} caller @param {unknown} id
	 */
	function showTarget(session, caller, id) {
		const target = typeof id === 'string' ? session.targets.get(id) : undefined;
		if (!target || target.state !== 'present' || !owns(caller, target)) return { ok: false, error: 'You can show only a character you play here.' };
		const at = Date.now();
		const shown = { id: target.id, basics: target.basics, values: target.values, rev: target.rev, sheet: target.sheet, by: session.players.get(target.seat)?.name, at };
		for (const s of socketsInRoom(session.sessionId)) {
			const seat = session.players.get(s.data.playerId);
			if (seat && seat.id !== target.seat) s.emit('targetShown', shown);
		}
		shownSheets(session).set(target.id, at);
		return { ok: true, at };
	}

	/**
	 * The owner hides a sheet they showed: every other seat connected now drops its copy at once (`targetHidden`). @param {SessionRecord} session
	 * @param {import('./callers.js').Caller} caller @param {unknown} id
	 */
	function hideTarget(session, caller, id) {
		const target = typeof id === 'string' ? session.targets.get(id) : undefined;
		if (!target || !owns(caller, target)) return { ok: false, error: 'You can hide only a character you play here.' };
		for (const s of socketsInRoom(session.sessionId)) {
			const seat = session.players.get(s.data.playerId);
			if (seat && seat.id !== target.seat) s.emit('targetHidden', { id: target.id });
		}
		shownSheets(session).delete(target.id);
		return { ok: true };
	}

	/**
	 * @param {SessionRecord} session
	 * @param {(seat: PlayerRecord, thing: any) => any} view - what a seat is sent of a thing, or null
	 * @param {string} changed
	 * @param {string} removed
	 * @param {any} before
	 * @param {any} after
	 */
	function tellView(session, view, changed, removed, before, after) {
		for (const s of socketsInRoom(session.sessionId)) {
			const seat = session.players.get(s.data.playerId);
			if (!seat) continue;
			const who = viewer(seat, socketPerson(seat, s.data));
			const now = view(who, after);
			const then = view(who, before);
			if (now && JSON.stringify(now) !== JSON.stringify(then)) s.emit(changed, now);
			else if (!now && then) s.emit(removed, { id: then.id });
		}
	}

	/** @param {SessionRecord} session */
	function hasBoundSockets(session) {
		for (const p of session.players.values()) if (p.connections > 0) return true;
		return false;
	}

	/** @param {SessionRecord} session */
	function cancelEmptyTimer(session) {
		if (session.emptyTimer) clearTimeout(session.emptyTimer);
		session.emptyTimer = null;
	}

	/** @param {SessionRecord} session */
	function startEmptyTimerIfNeeded(session) {
		// Without storage a table the API opened has nowhere to come back from: it stays until it is deleted.
		if (session.emptyTimer || hasBoundSockets(session) || (session.api && !storage)) return;
		session.emptyTimer = setTimeout(() => {
			session.emptyTimer = null;
			letGo(session);
		}, emptySessionTtlMs);
		session.emptyTimer.unref();
	}

	/**
	 * Take a table nobody is at out of memory. With storage it is only unloaded, and only once everything it has is stored:
	 * while a write is pending, the empty timer tries again.
	 * @param {SessionRecord} session
	 */
	function letGo(session) {
		if (sessions.get(session.sessionId) !== session || hasBoundSockets(session)) return;
		const w = writers.get(session.sessionId);
		if (w && (w.running || w.busy || w.meta || w.snapshot)) {
			persist(session);
			startEmptyTimerIfNeeded(session);
			return;
		}
		cancelEmptyTimer(session);
		sessions.delete(session.sessionId);
		writers.delete(session.sessionId);
	}

	/**
	 * Sockets currently in a session's room.
	 * @param {string} sessionId
	 */
	function socketsInRoom(sessionId) {
		const ids = io.sockets.adapter.rooms.get(sessionId);
		if (!ids) return [];
		return [...ids].map((id) => io.sockets.sockets.get(id)).filter((s) => s !== undefined);
	}

	// A page of the host's that looks at a scene set aside (`data.aside`) is in two rooms more: that scene's, and the one of all such pages.
	/** @param {import('socket.io').Socket} socket @param {string} [id] - the scene set aside it looks at now; none: the table's */
	function lookAt(socket, id) {
		const { sessionId, aside } = socket.data;
		if (aside) {
			socket.leave(`${sessionId}/${aside}`);
			socket.leave(`${sessionId}/aside`);
			delete socket.data.aside;
		}
		if (!id) return;
		socket.data.aside = id;
		socket.join([`${sessionId}/${id}`, `${sessionId}/aside`]);
	}

	/**
	 * The pages that show a scene: everybody at the table but those that look at another, or the host's that look at this one.
	 * @param {SessionRecord} session @param {string} id @param {import('socket.io').Socket} [from] - not told: the change is its own
	 */
	function pagesAt(session, id, from) {
		const to = from ?? io;
		return id === session.sceneId ? to.to(session.sessionId).except(`${session.sessionId}/aside`) : to.to(`${session.sessionId}/${id}`);
	}

	/** Leave the table's rooms. @param {import('socket.io').Socket} socket */
	function leaveRooms(socket) {
		if (typeof socket.data.sessionId !== 'string') return;
		lookAt(socket);
		socket.leave(socket.data.sessionId);
	}

	/** @param {import('socket.io').Socket} socket */
	function unbind(socket) {
		leaveRooms(socket);
		delete socket.data.sessionId;
		delete socket.data.playerId;
		delete socket.data.incarnation;
		delete socket.data.person;
		delete socket.data.zSlot;
		delete socket.data.secretHash;
		delete socket.data.ticket;
	}

	/**
	 * Bind a socket to a player record. The only place that sets who a socket is.
	 * @param {import('socket.io').Socket} socket
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 */
	function bind(socket, session, player) {
		socket.data.sessionId = session.sessionId;
		socket.data.playerId = player.id;
		socket.data.incarnation = player.incarnation;
		const user = users.get(socket);
		// The user's own seat (a site's user with the hook, a signed-in person) is held as that person.
		if (user && player.userId === user.id) socket.data.person = user.id;
		// The seat follows the name the site has for the user now.
		if (user && player.userId === user.id && player.name !== user.name) {
			player.name = user.name;
			persistMeta(session);
		}
		player.connections += 1;
		// The smallest z-index class no other page at the table has now (`Z_SLOTS`): a page that goes gives its class back.
		const taken = new Set(socketsInRoom(session.sessionId).map((s) => s.data.zSlot));
		let slot = 0;
		while (taken.has(slot)) slot += 1;
		socket.data.zSlot = slot % Z_SLOTS;
		cancelEmptyTimer(session);
		socket.join(session.sessionId);
	}

	/**
	 * @param {SessionRecord} session
	 * @param {() => void} [done] - called once the end is stored
	 */
	function destroySession(session, done) {
		cancelEmptyTimer(session);
		session.sittingEnded = true;
		sessions.delete(session.sessionId);
		if (!session.api) tableEnded(session.sessionId);
		// The table, and the host, are told once the end is stored: a restart before that finds the sitting still going.
		persistRemoval(session, () => {
			io.to(session.sessionId).emit('sessionEnded', { sessionId: session.sessionId });
			for (const s of socketsInRoom(session.sessionId)) unbind(s);
			done?.();
		});
	}

	/**
	 * Disconnect a socket from its seat at once, telling it what happened (`event`) and, when its seat has ended, why in words
	 * (`reason`, which the page shows). Its seat counts one connection fewer.
	 * @param {SessionRecord} session
	 * @param {import('socket.io').Socket} s
	 * @param {string} event
	 * @param {string} [reason]
	 */
	function dropSocket(session, s, event, reason) {
		const player = session.players.get(s.data.playerId);
		s.emit(event, { sessionId: session.sessionId, ...(reason ? { reason } : {}) });
		unbind(s);
		if (player) player.connections = Math.max(0, player.connections - 1);
		s.disconnect(true);
	}

	/**
	 * A ticket is checked when it is presented. What makes it no longer good closes the door behind it too: the sockets it
	 * let in (of one site, or of any) are disconnected, and come back with a fresh ticket.
	 * @param {SessionRecord} session
	 * @param {string} [site]
	 * @param {string} [reason] - why their seats have ended, when they have (not at a Resume, after which they come back)
	 */
	function dropTicketSockets(session, site, reason) {
		let dropped = false;
		for (const s of socketsInRoom(session.sessionId)) {
			if (!s.data.ticket || (site !== undefined && s.data.ticket !== site)) continue;
			dropSocket(session, s, 'ticketEnded', reason);
			dropped = true;
		}
		if (!dropped) return;
		broadcastPlayers(session);
		startEmptyTimerIfNeeded(session);
	}

	/**
	 * The session and player a socket is bound to, or null.
	 * @param {import('socket.io').Socket} socket
	 */
	function context(socket) {
		const sessionId = socket.data.sessionId;
		if (typeof sessionId !== 'string') return null;
		const session = sessions.get(sessionId);
		const player = session?.players.get(socket.data.playerId);
		// A seat taken away and added again is another incarnation: a socket of the old one is nobody.
		if (!session || !player || player.incarnation !== socket.data.incarnation) {
			unbind(socket);
			return null;
		}
		return { session, player };
	}

	/**
	 * A session wants the host to send a snapshot while it holds more retained commands than `compactAfterCommands`,
	 * or after a command was refused because something it counts toward is full (`wantCompaction`).
	 * @param {SessionRecord} session
	 */
	function wantsSnapshot(session) {
		return session.wanted || session.commands.length > compactAfterCommands;
	}

	/**
	 * A command that cost `cost` was refused because something is full: each of `sessions` that counts toward it
	 * and holds retained commands that cost at least as much wants a snapshot, and its host is told. Less retained
	 * than the command's own cost, a compaction could not make room for it.
	 * @param {Iterable<SessionRecord>} sessions
	 * @param {number} cost
	 */
	function wantCompaction(sessions, cost) {
		for (const s of sessions) {
			if (wantsSnapshot(s)) continue;
			let retained = 0;
			for (const c of s.commandCosts) retained += c;
			if (retained < cost) continue;
			s.wanted = true;
			tellHostSnapshotWanted(s);
		}
	}

	/**
	 * A socket gets up from its seat: its page closed, or its person pressed Leave. The seat stays, for whoever holds it to come back
	 * to, and counts one connection less.
	 * @param {import('socket.io').Socket} socket
	 */
	function getUp(socket) {
		const ctx = context(socket);
		unbind(socket);
		if (!ctx) return;
		const { session, player } = ctx;
		if (session.upload?.socket === socket) session.upload = null;
		player.connections = Math.max(0, player.connections - 1);
		if (player.connections === 0) broadcastPlayers(session);
		// The last seat leaving is activity, stored so that a restart does not lose a sitting played without writes.
		if (!hasBoundSockets(session)) persistMeta(session);
		startEmptyTimerIfNeeded(session);
	}

	/**
	 * What happens when a socket goes: it leaves its table's room before Socket.IO keeps the rooms of a lost connection, and gets up
	 * from its seat.
	 * @param {import('socket.io').Socket} socket
	 */
	function watchDisconnect(socket) {
		// Socket.IO stores the rooms of a lost connection right after this event, and replays to a recovered one
		// what was sent to them meanwhile. A session is never part of that: it leaves the room first, and the
		// handshake binds the connection to its seat again (and sends what it missed) or does not.
		socket.on('disconnecting', () => {
			try {
				leaveRooms(socket);
			} catch (e) {
				console.error('Portal disconnect failed', e);
			}
		});

		socket.on('disconnect', () => {
			try {
				getUp(socket);
			} catch (e) {
				console.error('Portal disconnect failed', e);
			}
		});
	}

	return { note, getUp, watchDisconnect, wantsSnapshot, wantCompaction, hasBoundSockets, letGo, startEmptyTimerIfNeeded, socketsInRoom, lookAt, pagesAt, unbind, bind, destroySession, dropSocket, dropTicketSockets, context, broadcastPlayers, tellRemoved, sendWhere, tellItem, tellTarget, tellOwner, showTarget, hideTarget, tellHostSnapshotWanted };
}
