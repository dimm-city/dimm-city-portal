/**
 * The Portal hub: sessions, players, the shared command log and dice, over Socket.IO.
 * All state lives inside `createPortalServer`, so two hubs in one process are independent.
 */

export { createFileStorage } from './fileStorage.js';
export { DEFAULT_LIMITS } from './limitsOption.js';
export { CONTRACT } from './limits.js';

import { randomBytes } from 'crypto';
import { addressReader, addressWait, limitConnections } from './connections.js';
import { checkOriginAndHook, signInPeople } from './middlewares.js';
import { decideGive } from './items.js';
import { sha256 } from './records.js';
import { importLimit } from './roomExport.js';
import { installRuleSets, newestPin, pinKey } from './rulesets.js';
import { authorize, ID_PATTERN, NO_CALLER } from './callers.js';
import { createApiHandler } from './http.js';
import { createSignIns } from './signins.js';
import { createRoomStorage } from './roomStorage.js';
import { createWriters } from './writers.js';
import { createRoomSockets } from './roomSockets.js';
import { createSittings } from './sittings.js';
import { createTableFiles } from './tableFiles.js';
import { createDecisions } from './decisions.js';
import { createAdmin, createSiteCommands } from './admin.js';
import { createWriteOp } from './writeOp.js';
import { createLoader } from './loader.js';
import { createTablePeople } from './tablePeople.js';
import { createRooms } from './rooms.js';
import { createTables } from './tables.js';
import { openConnection, reply } from './connection.js';
import { createBoardHandlers } from './socketBoard.js';
import { createSnapshotHandlers } from './socketSnapshots.js';
import { createIdentity } from './identity.js';
import { createFeedHandlers } from './socketFeed.js';
import { restoreSession } from './restore.js';
import { newOpaqueId, newPlayer, newSecret, seatOf, seatWait } from './seats.js';
import { eventsFor, playersView, sessionState } from './views.js';
import { accountCommands } from './accounts/commands.js';
import { createAccountRoutes } from './accounts/routes.js';
import { createAccounts } from './accounts/service.js';
import { PERSON_ID } from './accounts/people.js';
import { CONTRACT, SESSION_ID_PATTERN, MAX_AUTO_DAYS, DAY_MS, DEFAULT_EMPTY_SESSION_TTL_MS, DEFAULT_MAX_COMMANDS, DEFAULT_COMPACT_AFTER_COMMANDS, DEFAULT_MAX_LOG_BYTES, MAX_PLAYERS, LIST_FULL, MAX_PLAYER_COMMAND_JSON, MAX_RULESET_TEXT } from './limits.js';
import { resolveLimits, refusal } from './limitsOption.js';
import { fail, isPlainObject, cleanName, secretMatches } from './values.js';

/** @typedef {import('./rateLimit.js').Rule} Rule */
/** @typedef {import('./rateLimit.js').Bucket} Bucket */
/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./targets.js').Target} Target */
/** @typedef {import('./callers.js').Caller} Caller */
/** @typedef {import('./records.js').SittingRecord} SittingRecord */

/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./types.js').Command} Command */
/** @typedef {import('./types.js').DiceRoll} DiceRoll */
/** @typedef {import('./types.js').ChatMessage} ChatMessage */
/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').Effect} Effect */
/** @typedef {import('./types.js').DiceRules} DiceRules */
/** @typedef {import('./types.js').Storage} Storage */


/**
 * Create the hub and attach it to a Socket.IO server.
 * @param {import('socket.io').Server} io
 * @param {{ privateForGuests?: boolean, autoEndDays?: number|null, autoDeleteDays?: number|null, emptySessionTtlMs?: number, maxCommands?: number, maxLogBytes?: number, compactAfterCommands?: number, ruleSets?: import('./rulesets.js').RuleSet[], allowedOrigins?: string[], authenticate?: (handshake: { headers: any, auth: any, query: any, address: string }) => unknown, guestsCanCreate?: boolean, whoMayOpen?: 'anyone'|'sites'|'people', accounts?: { clients?: Record<string, any> }, limits?: false | Record<string, any>, storage?: Storage }} [options]
 */
export function createPortalServer(io, options = {}) {
	const emptySessionTtlMs = options.emptySessionTtlMs ?? DEFAULT_EMPTY_SESSION_TTL_MS;
	const maxCommands = options.maxCommands ?? DEFAULT_MAX_COMMANDS;
	const compactAfterCommands = options.compactAfterCommands ?? DEFAULT_COMPACT_AFTER_COMMANDS;
	const maxLogBytes = options.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES;
	/** The rule sets this Portal has, by `name@version`: a table chooses one by name, a sitting pins it at Start and keeps it. */
	const ruleSets = installRuleSets(options.ruleSets);
	/** The rule set a table's sitting is pinned to, when this Portal has it. @param {SessionRecord} session */
	const ruleSetOf = (session) => (session.ruleset ? ruleSets.get(pinKey(session.ruleset)) : undefined);
	/** The dice rules of the table's rule set: none, for a table with no rule set (it rolls what it is asked). @param {SessionRecord} session @returns {DiceRules|null} */
	const diceOf = (session) => /** @type {any} */ (ruleSetOf(session)?.dice ?? null);
	/** What belongs to no table (admin.js): made first, since which ids are API tables decides where a table is stored. */
	const adminState = createAdmin(options.storage);
	const { admin, opening, readAdmin, adminSettled } = adminState;
	const roomStorage = createRoomStorage(options.storage, { isApiRoom: adminState.isApiRoom });
	const { keyOf, storage, fileBytes, keepsRecords } = roomStorage;
	/** Everyone's sign-ins, the operator's and the people's, in one file of the data folder (in memory without storage). */
	const signIns = createSignIns({ store: storage?.loadSignIns && storage.saveSignIns ? { load: storage.loadSignIns, save: storage.saveSignIns } : null });
	const allowedOrigins = options.allowedOrigins;
	if (
		allowedOrigins !== undefined &&
		(!Array.isArray(allowedOrigins) || allowedOrigins.some((o) => typeof o !== 'string'))
	) {
		throw new TypeError('createPortalServer: allowedOrigins must be an array of origin strings');
	}
	if (options.whoMayOpen !== undefined && !['anyone', 'sites', 'people'].includes(options.whoMayOpen)) {
		throw new TypeError("createPortalServer: whoMayOpen must be 'anyone', 'sites' or 'people'");
	}
	// Section 8's defaults for a table opened without them: a sitting with no activity ends after 30 days, and a table the Portal
	// opened (not a site) is deleted after 30 days with no change. `null` turns each off.
	const autoEndDays = options.autoEndDays === undefined ? 30 : options.autoEndDays;
	const autoDeleteDays = options.autoDeleteDays === undefined ? 30 : options.autoDeleteDays;
	for (const days of [autoEndDays, autoDeleteDays]) {
		if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= MAX_AUTO_DAYS)) throw new TypeError('createPortalServer: autoEndDays and autoDeleteDays are whole days or null');
	}
	const authenticate = options.authenticate;
	if (authenticate !== undefined && typeof authenticate !== 'function') {
		throw new TypeError('createPortalServer: authenticate must be a function');
	}
	// A connection recovered by Socket.IO skips `io.use` unless `skipMiddlewares` is false, so it would
	// act without the hook having seen it. Socket.IO has no way to forget a stored session, so refuse
	// the combination here instead of closing such sockets later.
	if (authenticate && /** @type {any} */ (io)._opts?.connectionStateRecovery?.skipMiddlewares) {
		throw new Error(
			"createPortalServer: with authenticate, Socket.IO's connectionStateRecovery needs skipMiddlewares: false, because a recovered connection would skip the hook"
		);
	}

	const lim = resolveLimits(options.limits);
	const addressOf = addressReader(lim);

	limitConnections(io, lim, addressOf);

	const tables = createTables({ totalLogBytes: lim.totalLogBytes, addressShare: lim.addressShare, maxLogBytes });
	const { sessions } = tables;
	// Rate-limit buckets per client address, for `createSession` and `joinSession`.
	/** @type {Map<string, Bucket>} */
	const createBuckets = new Map();
	/** @type {Map<string, Bucket>} */
	const joinBuckets = new Map();

	// What the hook, or a person's cookie, said about each socket (middlewares.js). Kept here, not on `socket.data`, which a site's own
	// middleware may write to.
	/** @type {WeakMap<object, { id: string, name: string, canCreate: boolean, person?: string }>} */
	const users = new WeakMap();
	/**
	 * Accounts on a standalone Portal (accounts/service.js): null until the data folder is read. A Portal whose people a site signs in
	 * (`authenticate`) has none of its own, and one with no data folder cannot keep any.
	 * @type {Awaited<ReturnType<typeof createAccounts>>|null}
	 */
	let accounts = null;
	const accountsFolder = authenticate ? undefined : /** @type {any} */ (options.storage)?.directory;
	/**
	 * Whether a seat is held back from whoever has only its secret: it belongs to a site's user (with the hook) or to a person of this
	 * Portal (an id of `PERSON_ID`'s shape). Read from the seat alone, so a file of people that cannot be read gives nobody a bound seat
	 * back; a seat a site's user had is given back by its secret once the hook is gone, as before.
	 * @param {PlayerRecord} player
	 */
	const isBound = (player) => !!player.userId && (!!authenticate || PERSON_ID.test(player.userId));

	// Origin first, then the site's hook; then a signed-in person's cookie.
	checkOriginAndHook(io, { allowedOrigins, authenticate, users });
	if (typeof accountsFolder === 'string') {
		signInPeople(io, {
			users,
			sessionOf: async (token) => {
				await ready;
				return accounts?.sessionOf(token) ?? null;
			}
		});
	}

	/**
	 * The dice rules' label for a state, '' when the table has none or they misbehave.
	 * @param {SessionRecord} session
	 * @param {unknown} state
	 */
	function safeLabel(session, state) {
		try {
			const text = diceOf(session)?.label(structuredClone(state));
			return typeof text === 'string' && text.length <= MAX_RULESET_TEXT ? text : '';
		} catch {
			return '';
		}
	}

	/** @param {boolean} host */
	function limits(host) {
		const max = /** @type {any} */ (io.engine)?.opts?.maxHttpBufferSize ?? 1e6;
		const bytes = Math.max(0, max - 16384);
		return { maxCommandBytes: host ? bytes : Math.min(bytes, MAX_PLAYER_COMMAND_JSON) };
	}

	/**
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 * @param {boolean} rejoined
	 * @param {string} [secret] - only when the seat was just made
	 * @param {string|null} [person] - the person the seat's ticket named
	 */
	function joinPayload(session, player, rejoined, secret, person = null) {
		return {
			...sessionState(session, player, person, ruleSetOf(session)),
			epoch: session.epoch,
			now: Date.now(),
			player: {
				id: player.id,
				name: player.name,
				host: player.host,
				tokenComponentId: player.tokenComponentId,
				...(diceOf(session) ? { diceNext: safeLabel(session, player.diceState) } : {})
			},
			...(secret ? { secret } : {}),
			rejoined,
			limits: limits(player.host),
			...(player.host && wantsSnapshot(session) ? { snapshotWanted: true } : {})
		};
	}

	/** Sockets whose handshake rejoin is waiting for a load; the ones among them whose user pressed Leave meanwhile. @type {WeakSet<object>} */
	const rejoining = new WeakSet();
	/** @type {WeakSet<object>} */
	const leftWhileLoading = new WeakSet();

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
		const held = !mine && !(intent.userId && authenticate) && typeof intent.playerId === 'string' ? session.players.get(intent.playerId) : undefined;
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
			if (!session || !player || (!mine && (isBound(player) || (session.api && !session.invites) || !secretMatches(auth.secret, player.secretHash)))) {
				socket.emit('rejoinFailed', session ? { sessionId: auth.sessionId } : { sessionId: auth.sessionId, gone: true });
				return;
			}
			bind(socket, session, player);
			socket.emit('sessionJoined', joinPayload(session, player, true));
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
				rejoining.delete(socket);
				if (leftWhileLoading.delete(socket) || !socket.connected || socket.data.sessionId) return;
				// Checked again now: the seat or the sitting may have changed while the ticket was looked at.
				if (!found || !ticketHolds(found.session, found.player, found.claims)) return refuse();
				const { session, player, claims } = found;
				bind(socket, session, player);
				socket.data.person = claims.person;
				socket.data.ticket = claims.site;
				if (player.name !== claims.name) {
					player.name = claims.name;
					persistMeta(session);
				}
				socket.emit('sessionJoined', joinPayload(session, player, true, undefined, claims.person));
				socket.to(session.sessionId).emit('playersUpdated', { sessionId: session.sessionId, ...playersView(session) });
			},
			(e) => {
				console.error('Portal could not check a ticket', e);
				rejoining.delete(socket);
				if (socket.connected) socket.emit('rejoinUnavailable', { sessionId: typeof sessionId === 'string' ? sessionId : null, message: 'This portal could not be loaded right now. Try again in a moment.' });
			}
		);
	}

	const writing = createWriters({ storage });
	const { writers, ended, trackWriter, metaOf, inOrder, queueFull, QUEUE_FULL, store, persist, persistMeta, persistRemoval, persistSnapshot, flush } = writing;
	const sockets = createRoomSockets({ io, sessions, users, storage, emptySessionTtlMs, compactAfterCommands, writers, persist, persistMeta, persistRemoval });
	const { wantsSnapshot, wantCompaction, hasBoundSockets, startEmptyTimerIfNeeded, socketsInRoom, unbind, bind, destroySession, context, broadcastPlayers } = sockets;
	const { boardFiles, readFile, takenFiles, decideFile } = createTableFiles({ fileBytes, wantCompaction, readRule: lim.reads });
	const sitesCommand = createSiteCommands({ admin, saveAdmin: adminState.saveAdmin, sessions, dropTicketSockets: sockets.dropTicketSockets });
	const { decideSeat, decideItems, correctable, decideTargets, actionWho, decideActionOp } = createDecisions({ ruleSetOf, sockets, boardFiles });
	const { isoNow, decideStart, decideSitting, decideClose, decideAck, readRecord, exportDoc, exportRoom } = createSittings({ io, storage, fileBytes, keepsRecords, ruleSets, ruleSetOf, inOrder, sockets });
	/** A table from what storage holds, with this hub's defaults for what it stored without them. @param {string} sessionId @param {Parameters<typeof restoreSession>[1]} stored */
	const restore = (sessionId, stored) => restoreSession(sessionId, stored, { autoEndDays, autoDeleteDays, privateForGuests: options.privateForGuests !== false, maxLogBytes });

	/** What follows a load: the leaves pressed while the table was not there, and the timer of a table nobody is at. @param {SessionRecord} session */
	const afterLoad = (session) => {
		const sessionId = session.sessionId;
		for (const intent of pendingLeaves.get(sessionId) ?? []) applyLeave(session, intent);
		pendingLeaves.delete(sessionId);
		if (!sessions.has(sessionId)) return null; // its host left
		startEmptyTimerIfNeeded(session);
		return session;
	};
	const { loads, fetchSession, loadingOf, loadable } = createLoader({ storage, sessions, admin, opening, ended, restore, trackWriter, persistMeta, afterLoad });
	const { personSeat, roomAbout, seatCaller, listFull, personRooms, claimSeats } = createTablePeople({ accountsOf: () => accounts, fetchSession, inOrder, store, storage, metaOf });
	const { openRoom, importRoom, updateRoom, deleteRoom, deleted, roomView, roomsList } = createRooms({ writing, adminState, roomStorage, sockets, sessions, restore, fetchSession, exportDoc, personRooms, ruleSets, defaults: { autoEndDays, autoDeleteDays, privateForGuests: options.privateForGuests !== false }, dispatch });
	const { writeOp, recordLine, reductionsOnlyIn } = createWriteOp({ storage, store, inOrder, queueFull, QUEUE_FULL, metaOf, isoNow, hostRule: lim.hostCommands, playerRule: lim.playerCommands });

	// A session the hub holds, in memory or being loaded, is not the storage's to delete.
	if (typeof storage?.setHeld === 'function') storage.setHeld((key) => [...sessions.keys(), ...loads.keys()].some((id) => keyOf(id) === key));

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
		if (live || !storage || !loadable(sessionId) || ended.has(sessionId) || admin.gone.has(sessionId)) return then(live);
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

	// ---- The API: operator, sites, tables, sittings, seats, items and participations ----
	// Sockets, function calls and HTTP requests all end in `api(command, caller, params)`: `authorize` (callers.js)
	// decides what the caller may do, and the write goes through `writeOp`, which stores before it confirms.

	/** Resolves when the admin state is read (or made on first start: the operator key is kept in the storage's folder, never in a setting). */
	const ready = (async () => {
		accounts = await createAccounts({ directory: accountsFolder, clients: options.accounts?.clients, signIns }).catch(async (e) => {
			// An unreadable file of providers or people must not take the whole Portal down, and nothing is written over it.
			console.error('Portal could not read its sign-in providers or people; accounts are off', e?.code ?? e?.name);
			return createAccounts({ signIns });
		});
		await readAdmin();
	})();
	ready.catch((e) => console.error('Portal could not read its keys; the API is off', e));

	const { ticketSeat, ticketHolds, identify } = createIdentity({ ready, admin, accountsOf: () => accounts, sessions, fetchSession, seatCaller, isBound });

	/** What a socket's ack carries: the answer without the HTTP status. @param {Record<string, any>} result */
	const wire = ({ status: _status, ...answer }) => answer;

	/**
	 * Run a command. The one entry: a socket's handler, a function call and an HTTP request all come here.
	 * @param {string} command - 'rooms.put', 'items.put', 'values.correct' ...
	 * @param {Caller} caller
	 * @param {Record<string, any>} params
	 * @returns {Promise<Record<string, any> & { ok: boolean, status?: number }>}
	 */
	async function api(command, caller, params) {
		try {
			await ready;
			return await dispatch(command, caller, isPlainObject(params) ? params : {});
		} catch (e) {
			console.error('Portal command failed', e);
			return fail(503, 'That could not be done right now. Try again in a moment.');
		}
	}

	/** @param {string} command @param {Caller} caller @param {Record<string, any>} p */
	async function dispatch(command, caller, p) {
		if (command === 'rooms.list') return roomsList(caller);
		if (command.startsWith('sites.')) return sitesCommand(command, caller, p);
		if (command.startsWith('account.') || command.startsWith('providers.')) return accountCommand(command, caller, p);
		const room = p.room;
		if (typeof room !== 'string' || !ID_PATTERN.test(room)) {
			const denied = authorize(caller, command);
			if (denied) return fail(denied.status, denied.error);
			return command === 'rooms.put' ? fail(400, 'A table id is 1 to 64 letters, digits, - or _.') : fail(404, 'No such table.');
		}
		const session = await fetchSession(room);
		if (!session) {
			const gone = admin.gone.has(room);
			const opens = command === 'rooms.put' || command === 'rooms.import';
			const denied = authorize(caller, command, opens ? {} : { room: gone ? { id: room, owner: admin.gone.get(room) ?? null } : null });
			if (denied) return fail(denied.status, denied.error);
			// A repeated delete answers as the first did, and so does a repeated close, with its receipt.
			if (gone && command === 'rooms.delete') return deleted(room);
			if (gone && command === 'rooms.close' && admin.receipts.has(room)) return admin.receipts.get(room) ?? fail(410, 'That table id was used and is gone.');
			if (gone) return fail(410, 'That table id was used and is gone; it cannot be used again.');
			return command === 'rooms.import' ? importRoom(caller, p) : openRoom(caller, p);
		}
		// A seat that has been taken away, or replaced, is nobody.
		if (caller.kind === 'seat' && caller.room === room) {
			const seat = session.players.get(caller.seat);
			// And a table closed from outside sends no seat anything, an invite link's included.
			if (!seat || seat.incarnation !== caller.incarnation || session.closed) caller = NO_CALLER;
		}
		// A signed-in person is placed at the table (`authorize` says whether they may), and from there acts as the seat that is theirs.
		// Where that table sends no seat anything (closed), they are nobody, as a seat is.
		const seat = caller.kind === 'person' ? personSeat(session, caller.person) : null;
		if (caller.kind === 'person' && seat && session.closed) caller = NO_CALLER;
		// A command that is about a seat's own participation is asked of the seat the person is.
		const asked = seat && caller.kind === 'person' && (command === 'values.correct' || command === 'actions.use') ? seat : caller;
		const denied = authorize(asked, command, {
			room: roomAbout(session),
			...(command === 'values.correct' || command === 'actions.use' ? { target: correctable(session, asked, p.target) } : {}),
			...(command === 'actions.use' ? { who: actionWho(session, p.action) } : {})
		});
		if (denied) return fail(denied.status, denied.error);
		if (caller.kind === 'person') caller = seat ?? NO_CALLER;
		switch (command) {
			case 'rooms.get': {
				const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
				const wait = seat ? seatWait(seat, 'read', lim.reads) : 0;
				if (wait) return { ...refusal(wait), status: 429 };
				return roomView(session, caller);
			}
			case 'rooms.put':
				return updateRoom(session, p);
			case 'events.read': {
				const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
				const wait = seat ? seatWait(seat, 'read', lim.reads) : 0;
				if (wait) return { ...refusal(wait), status: 429 };
				return eventsFor(session, seat, p.after);
			}
			case 'rooms.delete':
				return deleteRoom(session);
			case 'rooms.close':
				return writeOp(session, caller, command, 'close', p, 'none', () => decideClose(session, p));
			case 'rooms.import':
				return fail(409, 'That table id is in use.');
			case 'rooms.export':
				return exportRoom(session, p);
			case 'records.header':
			case 'records.operations':
				return readRecord(session, command, p);
			case 'sittings.ack':
				return writeOp(session, caller, command, 'ack', p, 'none', () => decideAck(session, p));
			case 'files.get':
				return readFile(session, caller, p);
			case 'files.put':
			case 'files.delete': {
				if (!fileBytes) return fail(501, 'This storage cannot keep files.');
				const { bytes, ...rest } = p;
				if (command === 'files.put' && !Buffer.isBuffer(bytes)) return fail(400, 'A file is sent as its bytes.');
				const named = command === 'files.put' ? { ...rest, size: bytes.length, sha256: sha256(bytes) } : rest;
				return writeOp(session, caller, command, command, named, 'active', () => decideFile(session, command === 'files.put' ? 'put' : 'delete', p, caller));
			}
			case 'actions.use':
				return writeOp(session, caller, command, 'target.action', p, 'active', () => decideActionOp(session, caller, p));
			case 'sittings.start':
				return writeOp(session, caller, command, 'start', p, 'none', () => decideStart(session, p));
			case 'sittings.change':
				// A browser's table ends at once, ahead of what waits to be stored: what is queued behind it is refused.
				if (p.state === 'ended' && !session.api && !session.sittingEnded && p.sitting === session.sittingId) {
					const { answer } = /** @type {{ answer: Record<string, any> }} */ (await decideSitting(session, p));
					return new Promise((resolve) => destroySession(session, () => resolve(answer)));
				}
				return writeOp(session, caller, command, 'sitting', p, 'any', () => decideSitting(session, p));
			case 'seats.put':
				return writeOp(session, caller, command, 'seat.put', p, 'active', () => decideSeat(session, 'put', p));
			case 'seats.delete':
				return writeOp(session, caller, command, 'seat.delete', p, 'active', () => decideSeat(session, 'delete', p));
			case 'seats.invite':
				// Between sittings (before the first Start, after an End) a link names no sitting: the host is handed one before play.
				return writeOp(session, caller, command, 'seat.invite', p, session.sittingEnded ? 'none' : 'active', () => decideSeat(session, 'invite', p));
			case 'items.put':
			case 'items.audience':
			case 'items.update':
			case 'items.delete': {
				const kind = /** @type {'put'|'audience'|'update'|'delete'} */ (command.slice(6));
				return writeOp(session, caller, command, kind, p, 'active', () => decideItems(session, kind, p));
			}
			case 'items.give':
				return writeOp(session, caller, command, 'item.give', p, 'active', () => decideGive(session, p));
			case 'targets.put':
			case 'targets.delete':
			case 'targets.audience':
			case 'values.correct': {
				const kind = /** @type {'put'|'delete'|'audience'|'correct'} */ (command === 'values.correct' ? 'correct' : command.slice(8));
				return writeOp(session, caller, command, `target.${kind}`, p, 'active', () => decideTargets(session, kind, p, caller));
			}
			default:
				return fail(404, 'No such command.');
		}
	}

	const runAccountCommand = accountCommands({
		get accounts() {
			return /** @type {any} */ (accounts);
		},
		why: authenticate ? 'site' : accountsFolder ? 'unreadable' : 'memory',
		dropSockets: (key) => {
			for (const s of io.sockets.sockets.values()) if (users.get(s)?.person === key) s.disconnect(true);
		}
	});
	/** @param {string} command @param {Caller} caller @param {Record<string, any>} p */
	async function accountCommand(command, caller, p) {
		const denied = authorize(caller, command);
		if (denied) return fail(denied.status, denied.error);
		if (command === 'account.claim') return claimSeats(/** @type {any} */ (caller).person, p);
		return runAccountCommand(command, caller, p);
	}

	const registerFeed = createFeedHandlers({ sockets, inOrder, store, storage, metaOf, diceOf, recordLine, reductionsOnlyIn, diceRule: lim.diceRolls, chatRule: lim.chat });

	const registerBoard = createBoardHandlers({ io, tables, sockets, writing, storage, files: { boardFiles, takenFiles }, rules: { hostCommands: lim.hostCommands, playerCommands: lim.playerCommands, playerShare: lim.playerShare, fog: lim.fog }, maxCommands, compactAfterCommands });
	const registerSnapshots = createSnapshotHandlers({ tables, sockets, persistSnapshot, inOrder, files: { boardFiles, takenFiles }, readRule: lim.reads });

	io.on('connection', (socket) => {
		const connection = openConnection(socket, { addressOf, seatCaller });
		const { on, sendError, address, tooFast, callerOf } = connection;

		try {
			tryRejoin(socket);
		} catch (e) {
			console.error('Portal rejoin failed', e);
		}

		on('createSession', (data) => {
			if (socket.data.sessionId) return sendError('Already in a session.');
			const user = users.get(socket);
			if (user ? !user.canCreate : options.guestsCanCreate === false) return sendError('You are not allowed to create a portal.');
			if (options.whoMayOpen === 'sites') return sendError('Tables here are opened by sites and the operator.');
			if (options.whoMayOpen === 'people' && !user?.person) return sendError('Sign in to open a table here.');
			if (user?.person && listFull(user.id)) return sendError(LIST_FULL);
			if (sessions.size >= lim.sessions || (lim.sessions !== Infinity && tables.openedBy(address()) >= lim.sessions * lim.addressShare)) {
				return sendError('This server has reached its limit of portals. Try again later.', { action: 'createSession' });
			}
			const wait = addressWait(createBuckets, lim.createSession, address());
			if (wait) return tooFast('createSession', wait);
			const playerName = user ? user.name : cleanName(data?.player?.name);
			if (!playerName) return sendError('A name of 1 to 60 characters is required.');
			const sessionName = cleanName(data?.name) ?? 'Unnamed Session';
			// A browser's table starts its sitting here, so it pins the rule set it asks for (by name: the newest installed version).
			const ruleset = data?.ruleset === undefined ? null : typeof data.ruleset === 'string' ? newestPin(ruleSets, data.ruleset) : null;
			if (data?.ruleset !== undefined && !ruleset) return sendError('This server does not have that rule set.');

			const secret = newSecret();
			const host = newPlayer(playerName, true, user?.id ?? null, secret);
			/** @type {SessionRecord} */
			const session = {
				sessionId: tables.newId(),
				sittingId: newOpaqueId(),
				generationId: newOpaqueId(),
				paused: false,
				sittingEnded: false,
				api: false,
				owner: null,
				invites: true,
				autoEndDays: null,
				autoDeleteDays: null,
				privateForGuests: options.privateForGuests !== false,
				activeAt: Date.now(),
				targets: new Map(),
				epochs: new Map(),
				epoch: randomBytes(12).toString('base64url'),
				name: sessionName,
				host,
				players: new Map([[host.id, host]]),
				diceRolls: [],
				chat: [],
				chatId: 0,
				items: new Map(),
				itemsGone: new Set(),
				itemOps: new Map(),
				seq: 0,
				records: new Map(),
				ruleset,
				ruleSetName: null,
				files: new Map(),
				closed: null,
				commands: [],
				commandSizes: [],
				commandCosts: [],
				lastId: 0,
				logBytes: 0,
				snapshot: null,
				upload: null,
				elements: new Map(),
				fog: [],
				fogBytes: 0,
				emptyTimer: null,
				wanted: false,
				address: address()
			};
			sessions.set(session.sessionId, session);
			trackWriter(session);
			bind(socket, session, host);
			// The table exists once it is stored; what the host sends meanwhile waits behind this write.
			inOrder(session, () =>
				store(
					session,
					() => storage?.saveMeta(session.sessionId, metaOf(session)),
					() => {
						socket.emit('sessionCreated', joinPayload(session, host, false, secret));
						if (user?.person) accounts?.people?.addTable(user.id, session.sessionId);
					},
					() => {
						sessions.delete(session.sessionId);
						writers.delete(session.sessionId);
						unbind(socket);
						sendError('The portal could not be saved. Try again in a moment.');
					}
				)
			);
		});

		on('joinSession', (data) => {
			if (socket.data.sessionId) return sendError('Already in a session.');
			const wait = addressWait(joinBuckets, lim.joinSession, address());
			if (wait) return tooFast('joinSession', wait);
			const sessionId = typeof data?.sessionId === 'string' ? data.sessionId : '';
			whenLoaded(socket, sessionId, (session) => {
				if (socket.data.sessionId) return sendError('Already in a session.');
				// The seats of a table the API opened are the site's to make.
				if (!session || session.api) return sendError('Invalid portal ID');
				const user = users.get(socket);
				const seat = user ? seatOf(session, user.id) : undefined;
				if (!seat) {
					let others = 0;
					for (const p of session.players.values()) if (!p.host) others += 1;
					if (others >= MAX_PLAYERS) return sendError('This session is full.');
				}
				const playerName = user ? user.name : cleanName(data?.player?.name);
				if (!playerName) return sendError('A name of 1 to 60 characters is required.');
				if (!seat && user?.person && listFull(user.id)) return sendError(LIST_FULL);

				const announce = (/** @type {PlayerRecord} */ player, /** @type {string|undefined} */ secret) => {
					bind(socket, session, player);
					if (user?.person) accounts?.people?.addTable(user.id, session.sessionId);
					socket.emit('sessionJoined', joinPayload(session, player, secret === undefined, secret));
					socket.to(session.sessionId).emit('playersUpdated', {
						sessionId: session.sessionId,
						...playersView(session)
					});
				};
				if (seat) return announce(seat, undefined);
				// A new seat is stored before the player is told they have it.
				const secret = newSecret();
				const player = newPlayer(playerName, false, user?.id ?? null, secret);
				inOrder(session, () => {
					if (session.sittingEnded) return sendError('Invalid portal ID');
					// The user's other tab may have been given a seat meanwhile: it is theirs too.
					const given = user ? seatOf(session, user.id) : undefined;
					if (given) return socket.connected && !socket.data.sessionId ? announce(given, undefined) : undefined;
					let others = 0;
					for (const p of session.players.values()) if (!p.host) others += 1;
					if (others >= MAX_PLAYERS) return sendError('This session is full.');
					return store(
						session,
						() => storage?.saveMeta(session.sessionId, metaOf(session, { players: [...session.players.values(), player] })),
						() => {
							session.players.set(player.id, player);
							if (socket.connected && !socket.data.sessionId) announce(player, secret);
						},
						() => sendError('You could not be seated. Try again in a moment.')
					);
				});
			});
		});

		on('leaveSession', (ack) => {
			const ctx = context(socket);
			if (!ctx) {
				if (rejoining.has(socket)) leftWhileLoading.add(socket);
				leaveLater(socket);
			} else return leave(socket, ctx.session, ctx.player, undefined, () => reply(ack, undefined));
			reply(ack, undefined); // handled: what the hub sends after this answers what the page did after the Leave
		});

		/**
		 * Run a command for this socket's seat through `api`, the one code path, and answer the ack with what it answered.
		 * @param {string} event
		 * @param {string} name
		 * @param {(payload: Record<string, any>, session: SessionRecord) => Record<string, any>} [shape] - what the event's payload becomes
		 * @param {(answer: Record<string, any>) => Record<string, any>} [short] - what the ack carries of an answer
		 */
		const through = (event, name, shape = (payload) => payload, short = (answer) => answer) =>
			on(event, (...args) => {
				const ack = args.at(-1); // an event with no payload has the ack first
				const ctx = context(socket);
				if (!ctx) return reply(ack, { ok: false, error: 'Not in a session.' });
				const payload = isPlainObject(args[0]) ? args[0] : {};
				api(name, callerOf(ctx), { ...shape(payload, ctx.session), room: ctx.session.sessionId }).then((answer) => reply(ack, short(wire(answer))));
			});

		// The browser's Pause, Resume and End carry no operation id or generation yet: the hub makes them, so a repeat is not recognised.
		/** @param {'paused'|'active'|'ended'} state */
		const sitting = (state) => (/** @type {Record<string, any>} */ payload, /** @type {SessionRecord} */ session) => ({
			op: typeof payload.op === 'string' ? payload.op : newOpaqueId(),
			sitting: session.sittingId,
			generation: typeof payload.generation === 'string' ? payload.generation : session.generationId,
			state
		});
		/** The browser's ack for a sitting change: the sitting, the generation, whether it is paused. @param {Record<string, any>} a */
		const shortSitting = (a) => (a.ok === false ? a : { ok: true, sitting: a.sitting, generation: a.generation, paused: a.state === 'paused' });
		through('pauseSitting', 'sittings.change', sitting('paused'), shortSitting);
		through('resumeSitting', 'sittings.change', sitting('active'), shortSitting);
		through('endSession', 'sittings.change', sitting('ended'), shortSitting);


		// The host changes items; the commands name their operation, sitting and generation (see `writeOp`).
		// A picture is a file: put by one command (the browser sends the bytes) and read, for one seat, as the table's audiences allow.
		through('filePut', 'files.put', (payload, session) => ({
			op: typeof payload.op === 'string' ? payload.op : newOpaqueId(),
			sitting: session.sittingId,
			generation: session.generationId,
			file: payload.file,
			type: payload.type,
			bytes: payload.bytes instanceof ArrayBuffer ? Buffer.from(payload.bytes) : payload.bytes
		}));
		through('fileGet', 'files.get', (payload) => ({ file: payload.file }));
		through('itemPut', 'items.put');
		through('itemAudience', 'items.audience');
		through('itemUpdate', 'items.update');
		through('itemDelete', 'items.delete');
		// A seat's owner corrects a tracked value of a participation of its own.
		through('valuesCorrect', 'values.correct');
		// A seat takes an action of the table's rule set on a participation; the rule set says who may and computes the result.
		through('actionUse', 'actions.use');

		registerBoard(connection);
		registerSnapshots(connection);
		registerFeed(connection);

		// Socket.IO stores the rooms of a lost connection right after this event, and replays to a recovered one
		// what was sent to them meanwhile. A session is never part of that: it leaves the room first, and the
		// handshake binds the connection to its seat again (and sends what it missed) or does not.
		socket.on('disconnecting', () => {
			try {
				const sessionId = socket.data.sessionId;
				if (typeof sessionId === 'string') socket.leave(sessionId);
			} catch (e) {
				console.error('Portal disconnect failed', e);
			}
		});

		socket.on('disconnect', () => {
			try {
				const sessionId = socket.data.sessionId;
				const session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
				const player = session?.players.get(socket.data.playerId);
				delete socket.data.sessionId;
				delete socket.data.playerId;
				if (!session || !player) return;
				if (session.upload?.socket === socket) session.upload = null;
				player.connections = Math.max(0, player.connections - 1);
				if (player.connections === 0) broadcastPlayers(session);
				// The last seat leaving is activity, stored so that a restart does not lose a sitting played without writes.
				if (session.api && !hasBoundSockets(session)) persistMeta(session);
				startEmptyTimerIfNeeded(session);
			} catch (e) {
				console.error('Portal disconnect failed', e);
			}
		});
	});

	/**
	 * Section 8's two sweeps, through the same commands anyone else would send: a sitting with no activity for the table's
	 * `autoEndDays` ends (as the operator's End), and a table with no activity for its `autoDeleteDays` is deleted (as the
	 * operator's Delete). Activity is anything stored of the table (`activeAt`: a write, a message, a roll, the last seat
	 * leaving) or a seat being there now. A table with an ended sitting whose record is not acknowledged is never deleted:
	 * the record is kept until it is, also when the Portal ended the sitting by itself (section 4).
	 * @param {number} [now]
	 * @returns {Promise<{ ended: string[], deleted: string[] }>}
	 */
	async function sweep(now = Date.now()) {
		await ready;
		const operator = /** @type {Caller} */ ({ kind: 'operator' });
		const done = { ended: /** @type {string[]} */ ([]), deleted: /** @type {string[]} */ ([]) };
		for (const room of [...admin.rooms.keys()]) {
			const session = await fetchSession(room).catch(() => null);
			if (!session || hasBoundSockets(session)) continue;
			const idle = now - session.activeAt;
			if (session.autoEndDays && !session.closed && !session.sittingEnded && idle > session.autoEndDays * DAY_MS) {
				const ended = await api('sittings.change', operator, { room, op: `auto-${newOpaqueId()}`, sitting: session.sittingId, generation: session.generationId, state: 'ended' });
				if (ended.ok !== false) done.ended.push(room);
			} else if (session.autoDeleteDays && idle > session.autoDeleteDays * DAY_MS && ![...session.records.values()].some((r) => r.state === 'ended')) {
				if ((await api('rooms.delete', operator, { room })).ok) done.deleted.push(room);
			}
		}
		return done;
	}
	setInterval(() => sweep().catch((e) => console.error('Portal sweep failed', e)), 60 * 60 * 1000).unref();

	const call = (/** @type {string} */ name) => (/** @type {Caller} */ caller, /** @type {Record<string, any>} */ params) => api(name, caller, params);
	const sittingTo = (/** @type {"paused"|"active"|"ended"} */ to) => (/** @type {Caller} */ caller, /** @type {Record<string, any>} */ params) => api('sittings.change', caller, { ...params, state: to });

	/** The HTTP layer: `(Request) => Promise<Response>`, for a SvelteKit `+server` file or Node's http server. */
	/**
	 * Whether a caller may send a picture (`files.put`) or a whole room (`rooms.import`) to a table, asked by the HTTP handler
	 * before it reads a body that large: the role, and the table's owner where the table exists. What else the command
	 * needs is checked once the body is read.
	 * @param {string} command @param {Caller} caller @param {string} room
	 */
	async function mayUpload(command, caller, room) {
		await ready;
		const session = typeof room === 'string' && ID_PATTERN.test(room) ? await fetchSession(room) : null;
		if (command === 'rooms.import' && !session) return authorize(caller, command);
		return authorize(caller, command, { room: session && roomAbout(session) });
	}
	// A sign-in from the built-in screens is limited by address as a join is: a sign-in replaces the oldest when the handler holds
	// as many as it keeps, so this bounds how fast anyone can push others out. No address known: no limit to share.
	/** @type {Map<string, Bucket>} */
	const signInBuckets = new Map();
	const signInWait = (/** @type {Headers} */ headers, /** @type {string|undefined} */ remote) => {
		const address = addressOf(/** @type {any} */ ({ handshake: { headers: Object.fromEntries(headers), address: remote } }));
		return address && address !== 'undefined' ? addressWait(signInBuckets, lim.joinSession, address) : 0;
	};
	/** The sign-in's two navigations, made once the data folder is read; only an address under `/accounts` waits for it. @type {ReturnType<typeof createAccountRoutes>|null} */
	let accountRoutesOf = null;
	const accountRoutes = async (/** @type {Request} */ request, /** @type {string[]} */ parts, /** @type {any} */ where) => {
		if (parts[0] !== 'accounts') return null;
		await ready;
		accountRoutesOf ??= createAccountRoutes({ accounts: /** @type {any} */ (accounts), signInWait });
		return accountRoutesOf(request, parts, where);
	};
	const handler = createApiHandler({ api, identify, mayUpload, signInWait, signIns, operatorHeader: () => `Bearer ${admin.operatorKey}`, accountRoutes, importBytes: importLimit(maxLogBytes), portal: () => ({ portal: admin.portalId, version: '0.1.0', contract: CONTRACT, whoMayOpen: options.whoMayOpen ?? 'anyone', accounts: accounts?.on() ?? [], ruleSets: [...ruleSets.values()].map(({ name, version }) => ({ name, version })) }) });

	return {
		version: '0.1.0',
		io,
		flush: async () => {
			await flush();
			await adminSettled();
		},
		/** Resolves when the keys are read. Await it before `operatorKey`. */
		ready,
		/** The operator key, kept in the storage's folder (`operator` callers present it as `Authorization: Bearer <key>`). */
		get operatorKey() {
			return admin.operatorKey;
		},
		/** This Portal's id, which a seat ticket names. */
		get portalId() {
			return admin.portalId;
		},
		identify,
		handler,
		sweep,
		/** The same commands as the HTTP routes, as functions: `(caller, params) => answer`. `caller` comes from `identify` or `callers`. */
		api: {
			rooms: { list: call('rooms.list'), put: call('rooms.put'), get: call('rooms.get'), events: call('events.read'), delete: call('rooms.delete') },
			sittings: { start: call('sittings.start'), pause: sittingTo('paused'), resume: sittingTo('active'), end: sittingTo('ended') },
			seats: { put: call('seats.put'), delete: call('seats.delete'), invite: call('seats.invite') },
			items: { put: call('items.put'), audience: call('items.audience'), update: call('items.update'), delete: call('items.delete'), give: call('items.give') },
			targets: { put: call('targets.put'), delete: call('targets.delete'), audience: call('targets.audience') },
			values: { correct: call('values.correct') },
			actions: { use: call('actions.use') },
			sites: { create: call('sites.create'), list: call('sites.list'), revoke: call('sites.revoke') }
		},
		/** Callers this process may name itself: the code that imports the Portal is trusted. */
		callers: {
			operator: /** @type {Caller} */ ({ kind: 'operator' }),
			/** @param {string} site */
			site: (site) => /** @type {Caller} */ ({ kind: 'site', site })
		}
	};
}
