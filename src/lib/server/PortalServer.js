/**
 * The Portal hub: sessions, players, the shared command log and dice, over Socket.IO.
 * All state lives inside `createPortalServer`, so two hubs in one process are independent.
 */

export { createFileStorage } from './fileStorage.js';
export { DEFAULT_LIMITS } from './limitsOption.js';
export { CONTRACT } from './limits.js';

import { addressReader, addressWait, limitConnections } from './connections.js';
import { checkOriginAndHook, signInPeople } from './middlewares.js';
import { decideGive } from './items.js';
import { sha256 } from './records.js';
import { importLimit } from './roomExport.js';
import { installRuleSets, pinKey } from './rulesets.js';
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
import { createJoinPayload } from './seatPayload.js';
import { createLeaving } from './leaving.js';
import { createRejoin } from './socketRejoin.js';
import { createJoinHandlers } from './socketJoin.js';
import { openConnection } from './connection.js';
import { createCommandHandlers } from './socketCommands.js';
import { createBoardHandlers } from './socketBoard.js';
import { createSnapshotHandlers } from './socketSnapshots.js';
import { createIdentity } from './identity.js';
import { createFeedHandlers } from './socketFeed.js';
import { restoreSession } from './restore.js';
import { newOpaqueId, seatWait } from './seats.js';
import { eventsFor } from './views.js';
import { accountCommands } from './accounts/commands.js';
import { createAccountRoutes } from './accounts/routes.js';
import { createAccounts } from './accounts/service.js';
import { PERSON_ID } from './accounts/people.js';
import { CONTRACT, MAX_AUTO_DAYS, DAY_MS, DEFAULT_EMPTY_SESSION_TTL_MS, DEFAULT_MAX_COMMANDS, DEFAULT_COMPACT_AFTER_COMMANDS, DEFAULT_MAX_LOG_BYTES } from './limits.js';
import { resolveLimits, refusal } from './limitsOption.js';
import { fail, isPlainObject } from './values.js';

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

	const writing = createWriters({ storage });
	const { writers, ended, trackWriter, metaOf, inOrder, queueFull, QUEUE_FULL, store, persist, persistMeta, persistRemoval, persistSnapshot, flush } = writing;
	const sockets = createRoomSockets({ io, sessions, users, storage, emptySessionTtlMs, compactAfterCommands, writers, persist, persistMeta, persistRemoval });
	const { wantsSnapshot, wantCompaction, hasBoundSockets, startEmptyTimerIfNeeded, destroySession, context, broadcastPlayers } = sockets;
	const { boardFiles, readFile, takenFiles, decideFile } = createTableFiles({ fileBytes, wantCompaction, readRule: lim.reads });
	const sitesCommand = createSiteCommands({ admin, saveAdmin: adminState.saveAdmin, sessions, dropTicketSockets: sockets.dropTicketSockets });
	const { decideSeat, decideItems, correctable, decideTargets, actionWho, decideActionOp } = createDecisions({ ruleSetOf, sockets, boardFiles });
	const { isoNow, decideStart, decideSitting, decideClose, decideAck, readRecord, exportDoc, exportRoom } = createSittings({ io, storage, fileBytes, keepsRecords, ruleSets, ruleSetOf, inOrder, sockets });
	/** A table from what storage holds, with this hub's defaults for what it stored without them. @param {string} sessionId @param {Parameters<typeof restoreSession>[1]} stored */
	const restore = (sessionId, stored) => restoreSession(sessionId, stored, { autoEndDays, autoDeleteDays, privateForGuests: options.privateForGuests !== false, maxLogBytes });

	const joinPayload = createJoinPayload({ io, ruleSetOf, diceOf, wantsSnapshot });
	const leaving = createLeaving({ sessions, users, isBound, hook: !!authenticate, storage, ended, sockets, writers, persistMeta });
	const { loads, fetchSession, loadingOf, loadable } = createLoader({ storage, sessions, admin, opening, ended, restore, trackWriter, persistMeta, afterLoad: leaving.afterLoad });
	const { personSeat, roomAbout, seatCaller, listFull, personRooms, claimSeats } = createTablePeople({ accountsOf: () => accounts, fetchSession, inOrder, store, storage, metaOf });
	const { openRoom, importRoom, updateRoom, deleteRoom, deleted, roomView, roomsList } = createRooms({ writing, adminState, roomStorage, sockets, sessions, restore, fetchSession, exportDoc, personRooms, ruleSets, defaults: { autoEndDays, autoDeleteDays, privateForGuests: options.privateForGuests !== false }, dispatch });
	const { writeOp, recordLine, reductionsOnlyIn } = createWriteOp({ storage, store, inOrder, queueFull, QUEUE_FULL, metaOf, isoNow, hostRule: lim.hostCommands, playerRule: lim.playerCommands });

	// A session the hub holds, in memory or being loaded, is not the storage's to delete.
	if (typeof storage?.setHeld === 'function') storage.setHeld((key) => [...sessions.keys(), ...loads.keys()].some((id) => keyOf(id) === key));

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

	const identity = createIdentity({ ready, admin, accountsOf: () => accounts, sessions, fetchSession, seatCaller, isBound });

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

	const { whenLoaded, registerRejoin } = createRejoin({ sessions, users, isBound, storage, ended, gone: admin.gone, loader: { loadingOf, loadable }, sockets, joinPayload, identity, persistMeta, leaving });
	const registerJoin = createJoinHandlers({ tables, users, policy: { guestsCanCreate: options.guestsCanCreate, whoMayOpen: options.whoMayOpen, privateForGuests: options.privateForGuests !== false }, rules: { sessions: lim.sessions, addressShare: lim.addressShare, createSession: lim.createSession, joinSession: lim.joinSession }, ruleSets, writing, storage, sockets, accountsOf: () => accounts, listFull, joinPayload, whenLoaded });
	const registerCommands = createCommandHandlers({ api, context });
	const registerBoard = createBoardHandlers({ io, tables, sockets, writing, storage, files: { boardFiles, takenFiles }, rules: { hostCommands: lim.hostCommands, playerCommands: lim.playerCommands, playerShare: lim.playerShare, fog: lim.fog }, maxCommands, compactAfterCommands });
	const registerSnapshots = createSnapshotHandlers({ tables, sockets, persistSnapshot, inOrder, files: { boardFiles, takenFiles }, readRule: lim.reads });

	io.on('connection', (socket) => {
		const connection = openConnection(socket, { addressOf, seatCaller });

		registerRejoin(connection);
		registerJoin(connection);
		registerCommands(connection);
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
	const { identify } = identity;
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
