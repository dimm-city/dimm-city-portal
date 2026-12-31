/**
 * The Portal hub: tables, seats, the shared command log and dice, over Socket.IO, and the API over HTTP and function calls.
 * This file is the composition root: it checks the options, makes each part (one module each) with what that part needs, and wires
 * them together. All state lives inside `createPortalServer`, so two hubs in one process are independent. Every API command goes
 * through `api`, then `dispatch` (dispatch.js): `authorize` (callers.js) decides, `writeOp` (writeOp.js) stores before it confirms.
 */

export { createFileStorage } from './fileStorage.js';
export { DEFAULT_LIMITS } from './limitsOption.js';
export { CONTRACT } from './limits.js';

import { addressBlocked, addressReader, addressWait, limitConnections } from './connections.js';
import { checkOriginAndHook, signInPeople } from './middlewares.js';
import { importLimit } from './roomExport.js';
import { installRuleSets, newestPin, pinKey, titleOf } from './rulesets.js';
import { authorize, ID_PATTERN, tableCreationRefusal } from './callers.js';
import { createApiHandler, originOf } from './http.js';
import { createSignIns, operatorSessions } from './signins.js';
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
import { createRejoin } from './socketRejoin.js';
import { createJoinHandlers } from './socketJoin.js';
import { openConnection } from './connection.js';
import { createCommandHandlers } from './socketCommands.js';
import { createBoardHandlers } from './socketBoard.js';
import { createSnapshotHandlers } from './socketSnapshots.js';
import { createSceneHandlers } from './socketScenes.js';
import { createTurnHandlers } from './turns.js';
import { createIdentity } from './identity.js';
import { createDispatch } from './dispatch.js';
import { createFeedHandlers } from './socketFeed.js';
import { restoreSession } from './restore.js';
import { newOpaqueId } from './seats.js';
import { accountCommands } from './accounts/commands.js';
import { createAccountRoutes, PERSON_COOKIE } from './accounts/routes.js';
import { createAccounts } from './accounts/service.js';
import { readCookie } from './accounts/oauth.js';
import { CREATOR_LINK, PERSON_ID } from './accounts/people.js';
import { CONTRACT, VERSION, MAX_AUTO_DAYS, DAY_MS, DEFAULT_EMPTY_SESSION_TTL_MS, DEFAULT_MAX_COMMANDS, DEFAULT_COMPACT_AFTER_COMMANDS, DEFAULT_MAX_LOG_BYTES } from './limits.js';
import { resolveLimits } from './limitsOption.js';
import { fail, isPlainObject } from './values.js';

/** @typedef {import('./rateLimit.js').Bucket} Bucket */
/** @typedef {import('./callers.js').Caller} Caller */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').DiceRules} DiceRules */
/** @typedef {import('./types.js').Storage} Storage */

/**
 * Create the hub and attach it to a Socket.IO server.
 * @param {import('socket.io').Server} io
 * @param {{ privateForGuests?: boolean, autoEndDays?: number|null, autoDeleteDays?: number|null, emptySessionTtlMs?: number, maxCommands?: number, maxLogBytes?: number, compactAfterCommands?: number, ruleSets?: import('./rulesets.js').RuleSet[], allowedOrigins?: string[], authenticate?: (handshake: { headers: any, auth: any, query: any, address: string }) => unknown, isLocalAdministrator?: (request: import('node:http').IncomingMessage) => boolean, tableCreation?: import('./callers.js').TableCreation, guestsCanCreate?: boolean, whoMayOpen?: 'anyone'|'sites'|'people', accounts?: { clients?: Record<string, any> }, limits?: false | Record<string, any>, storage?: Storage }} [options]
 */
export function createPortalServer(io, options = {}) {
	const emptySessionTtlMs = options.emptySessionTtlMs ?? DEFAULT_EMPTY_SESSION_TTL_MS;
	const maxCommands = options.maxCommands ?? DEFAULT_MAX_COMMANDS;
	const compactAfterCommands = options.compactAfterCommands ?? DEFAULT_COMPACT_AFTER_COMMANDS;
	const maxLogBytes = options.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES;
	/** The rule sets this Portal has, by `name@version`: a table chooses one by name, a sitting pins it at Start and keeps it. */
	const ruleSets = installRuleSets(options.ruleSets);
	/**
	 * The rule set a table's sitting is pinned to, when this Portal has it. A table opened in the browser keeps no record to check and its
	 * one sitting never ends: it goes on with the version this Portal has now. @param {SessionRecord} session
	 */
	const ruleSetOf = ({ ruleset, api }) => {
		const pin = ruleset && !api ? newestPin(ruleSets, ruleset.name) : ruleset;
		return pin ? ruleSets.get(pinKey(pin)) : undefined;
	};
	/** The dice rules of the table's rule set: none, for a table with no rule set (it rolls what it is asked). @param {SessionRecord} session @returns {DiceRules|null} */
	const diceOf = (session) => /** @type {any} */ (ruleSetOf(session)?.dice ?? null);
	/** What belongs to no table (admin.js): made first, since which ids are API tables decides where a table is stored. */
	const adminState = createAdmin(options.storage);
	const { admin, opening, readAdmin, adminSettled } = adminState;
	const roomStorage = createRoomStorage(options.storage, { isApiRoom: adminState.isApiRoom });
	const { storage, fileBytes, keepsRecords } = roomStorage;
	/** People's sign-ins, in one file of the data folder (in memory without storage). */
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
	const tableCreation = options.tableCreation ?? (options.whoMayOpen === 'sites' ? 'disabled' : options.whoMayOpen === 'people' ? 'signed-in' : 'public');
	if (!['public', 'signed-in', 'invite', 'disabled'].includes(tableCreation)) {
		throw new TypeError("createPortalServer: tableCreation must be 'public', 'signed-in', 'invite' or 'disabled'");
	}
	// Section 8's defaults for a table opened without them: a sitting with no activity ends after 30 days, and a table the Portal
	// opened (not a site) is deleted after 180 days with no change. `null` turns each off.
	const autoEndDays = options.autoEndDays === undefined ? 30 : options.autoEndDays;
	const autoDeleteDays = options.autoDeleteDays === undefined ? 180 : options.autoDeleteDays;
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
	const sockets = createRoomSockets({ io, sessions, users, storage, emptySessionTtlMs, compactAfterCommands, writers, persist, persistMeta, persistRemoval, tableEnded: adminState.tableEnded });
	const { wantsSnapshot, wantCompaction, hasBoundSockets, letGo, destroySession, context, watchDisconnect } = sockets;
	const { boardFiles, boardsFiles, readFile, takenFiles, decideFile, named, dropBytes } = createTableFiles({ fileBytes, wantCompaction, readRule: lim.reads });
	const sitesCommand = createSiteCommands({ admin, saveAdmin: adminState.saveAdmin, sessions, dropTicketSockets: sockets.dropTicketSockets });
	const decisions = createDecisions({ ruleSetOf, sockets, boardsFiles, storage, maxLogBytes });
	const sittings = createSittings({ io, storage, fileBytes, keepsRecords, ruleSets, ruleSetOf, inOrder, sockets });
	const { isoNow, exportDoc } = sittings;
	/** A table from what storage holds. @param {string} sessionId @param {Parameters<typeof restoreSession>[1]} stored */
	const restore = (sessionId, stored) => restoreSession(sessionId, stored, { maxLogBytes });

	const joinPayload = createJoinPayload({ io, ruleSetOf, diceOf, wantsSnapshot });
	/** @param {SessionRecord} session */
	function afterLoad(session) {
		// Its board is stored before anything is added to it
		if (session.unstored) persistSnapshot(session);
		delete session.unstored;
		sockets.startEmptyTimerIfNeeded(session);
	}
	const { fetchSession, peekSession, loadingOf, loadable } = createLoader({ storage, sessions, admin, opening, ended, restore, trackWriter, afterLoad });
	const people = createTablePeople({ accountsOf: () => accounts, fetchSession, inOrder, store, storage, metaOf });
	const { seatCaller, listFull, personRooms, claimSeats, roomAbout, rememberPerson } = people;
	const rooms = createRooms({ writing, adminState, roomStorage, sockets, io, sessions, restore, peekSession, exportDoc, personRooms, ruleSets, defaults: { autoEndDays, autoDeleteDays, privateForGuests: options.privateForGuests !== false } });
	const { writeOp, recordLine, reductionsOnlyIn } = createWriteOp({ storage, store, inOrder, queueFull, QUEUE_FULL, metaOf, isoNow, hostRule: lim.hostCommands, playerRule: lim.playerCommands });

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
		// A table deleted is gone from the admin state before its folder is removed: a stop in between leaves the folder, which no
		// sweep looks at (an API table's is the site's). Each start removes the folders of the ids that are gone.
		for (const id of admin.gone.keys()) {
			adminState.apiIds.add(id);
			await storage?.remove(id).catch((e) => console.error('Portal could not remove a deleted table', e));
			adminState.apiIds.delete(id);
		}
	})();
	ready.catch((e) => console.error('Portal could not read its keys; the API is off', e));

	const identity = createIdentity({ ready, admin, accountsOf: () => accounts, sessions, fetchSession, seatCaller, isBound });
	const operator = operatorSessions(signIns, async () => {
		await ready;
		return admin.operatorKey;
	});
	/** @param {string|null} cookie @param {boolean} local @returns {Promise<'local'|'session'|null>} */
	async function browserAdministrator(cookie, local) {
		if (local) {
			const token = readCookie(cookie, PERSON_COOKIE);
			if (!token) return 'local';
			await ready;
			const session = await signIns.find(token);
			const person = session?.kind === 'person' ? accounts?.people?.get(session.subject) : null;
			// A localhost browser signed in with a creator link must still act as that creator.
			if (person && person.provider !== CREATOR_LINK && !person.revoked) return 'local';
		}
		return (await operator.holds(cookie)) ? 'session' : null;
	}
	/** @param {string|null} cookie @param {boolean} administrator @param {{ canCreate: boolean }|null} [siteUser] */
	async function browserCreation(cookie, administrator, siteUser = null) {
		await ready;
		const person = await accounts?.personOf(readCookie(cookie, PERSON_COOKIE));
		return tableCreationRefusal(tableCreation, { operator: administrator, person: !!person, creator: person?.provider === CREATOR_LINK, siteUser, guestAllowed: options.guestsCanCreate !== false });
	}
	/** @param {import('socket.io').Socket} socket */
	async function socketCreation(socket) {
		const { headers } = socket.handshake;
		const ownPage = !headers.origin || headers.origin === originOf(headers.host ?? '', headers['x-forwarded-proto'], socket.handshake.secure ? 'https:' : 'http:');
		const cookie = ownPage ? headers.cookie ?? null : null;
		const user = users.get(socket);
		const local = ownPage && options.isLocalAdministrator?.(socket.request) === true;
		return browserCreation(cookie, (await browserAdministrator(cookie, local)) !== null, user && !user.person ? user : null);
	}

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

	const runAccountCommand = accountCommands({
		get accounts() {
			return /** @type {any} */ (accounts);
		},
		why: authenticate ? 'site' : accountsFolder ? 'unreadable' : 'memory',
		creatorLinksEnabled: tableCreation !== 'disabled',
		dropSockets: (matches, reason) => {
			for (const s of io.sockets.sockets.values()) {
				const user = users.get(s);
				if (!user || !matches(user)) continue;
				s.emit('signedOut', { reason });
				s.disconnect(true);
			}
		}
	});
	/** @param {string} command @param {Caller} caller @param {Record<string, any>} p */
	async function accountCommand(command, caller, p) {
		const denied = authorize(caller, command);
		if (denied) return fail(denied.status, denied.error);
		if (command === 'account.claim') return claimSeats(/** @type {any} */ (caller).person, p);
		return runAccountCommand(command, caller, p);
	}

	/** The one gate (dispatch.js): every command, from a socket, a function call or an HTTP request, is authorized there and written by writeOp. */
	const dispatch = createDispatch({ admin, tables, opening, fetchSession, sitesCommand, accountCommand, rooms, people, decisions, sittings, files: { readFile, decideFile, fileBytes }, writeOp, destroySession, readRule: lim.reads });

	const registerFeed = createFeedHandlers({ sockets, inOrder, store, storage, metaOf, diceOf, recordLine, reductionsOnlyIn, diceRule: lim.diceRolls, chatRule: lim.chat });

	const { whenLoaded, registerRejoin } = createRejoin({ ready, sessions, users, isBound, storage, ended, gone: admin.gone, loader: { loadingOf, loadable }, sockets, joinPayload, identity, persistMeta, rememberPerson });
	const registerJoin = createJoinHandlers({ tables, users, ended: admin.ended, creationRefusal: socketCreation, defaults: { privateForGuests: options.privateForGuests !== false, autoDeleteDays }, rules: { sessions: lim.sessions, addressShare: lim.addressShare, createSession: lim.createSession, joinSession: lim.joinSession }, ruleSets, writing, storage, sockets, accountsOf: () => accounts, listFull, joinPayload, whenLoaded });
	const registerCommands = createCommandHandlers({ api, context, show: sockets.showTarget, hide: sockets.hideTarget, rules: lim });
	const registerBoard = createBoardHandlers({ tables, sockets, writing, storage, files: { boardFiles, takenFiles }, rules: { hostCommands: lim.hostCommands, playerCommands: lim.playerCommands, playerShare: lim.playerShare, fog: lim.fog, chat: lim.chat }, maxCommands });
	const registerSnapshots = createSnapshotHandlers({ tables, sockets, persistSnapshot, inOrder, files: { boardFiles, takenFiles }, readRule: lim.reads });
	const registerScenes = createSceneHandlers({ tables, sockets, writing, storage, files: { named, dropBytes }, rule: lim.hostCommands, recordLine, reductionsOnlyIn });
	const registerTurns = createTurnHandlers({ sockets, writing, storage, rule: lim.hostCommands });

	io.on('connection', (socket) => {
		const user = users.get(socket);
		if (user?.person && accounts?.people?.get(user.id)?.revoked) return socket.disconnect(true);
		const connection = openConnection(socket, { addressOf, seatCaller });

		registerRejoin(connection);
		registerJoin(connection);
		registerCommands(connection);
		registerBoard(connection);
		registerSnapshots(connection);
		registerScenes(connection);
		registerTurns(connection);
		registerFeed(connection);

		watchDisconnect(socket);
	});

	/**
	 * Section 8's two sweeps, through the same commands anyone else would send: a sitting with no activity for the table's
	 * `autoEndDays` ends (as the operator's End), and a table with no activity for its `autoDeleteDays` is deleted (as the
	 * operator's Delete). Activity is anything stored of the table (`activeAt`: a write, a message, a roll, the last seat
	 * leaving) or a seat being there now. A site's table with an ended sitting whose record is not acknowledged is not deleted:
	 * the record is kept until the site has it, also when the Portal ended the sitting by itself (section 4). A table the
	 * operator opened has no site to take its record, so its delete does not wait for one.
	 * @param {number} [now]
	 * @returns {Promise<{ ended: string[], deleted: string[] }>}
	 */
	async function sweep(now = Date.now()) {
		await ready;
		const operator = /** @type {Caller} */ ({ kind: 'operator' });
		const done = { ended: /** @type {string[]} */ ([]), deleted: /** @type {string[]} */ ([]) };
		/** What is due of a table: its sitting ends, it is deleted, or nothing. @param {string} room @param {SessionRecord} session */
		const dueOf = (room, session) => {
			const idle = now - session.activeAt;
			if (session.autoEndDays && !session.closed && !session.sittingEnded && idle > session.autoEndDays * DAY_MS) return 'end';
			const waits = admin.rooms.get(room)?.owner != null && [...session.records.values()].some((r) => r.state === 'ended');
			if (session.autoDeleteDays && idle > session.autoDeleteDays * DAY_MS && !waits) return 'delete';
			return null;
		};
		// A browser's table has no site and no record to wait for: it is deleted as a table the operator opened is, and its id is
		// random, so it leaves none behind (`destroySession`, the way an empty table goes).
		const browser = ((await storage?.browserTables?.()) ?? []).map((t) => t.id);
		for (const room of [...admin.rooms.keys(), ...browser]) {
			// Decided from what is stored, so a table that is not due is not loaded and stays out of memory; one that is, is loaded and checked again.
			const stored = await peekSession(room).catch(() => null);
			if (!stored || !dueOf(room, stored)) continue;
			const held = sessions.has(room);
			const session = await fetchSession(room).catch(() => null);
			if (!session || hasBoundSockets(session)) continue;
			const due = dueOf(room, session);
			if (due === 'end') {
				const ended = await api('sittings.change', operator, { room, op: `auto-${newOpaqueId()}`, sitting: session.sittingId, generation: session.generationId, state: 'ended' });
				if (ended.ok !== false) done.ended.push(room);
				// Loaded only to be ended: once what it has is stored it goes again.
				if (!held && storage) {
					await writers.get(room)?.tail;
					letGo(session);
				}
			} else if (due === 'delete' && !session.api) {
				await new Promise((resolve) => destroySession(session, () => resolve(undefined)));
				done.deleted.push(room);
			} else if (due === 'delete') {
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
		return address === null ? 0 : addressWait(signInBuckets, lim.joinSession, address);
	};
	// A request whose credential does not hold, or that names a table with none, may load that table from disk: such requests
	// are limited by address with the same rule, so a loop of guesses cannot fill the memory with tables. `take` counts one.
	/** @type {Map<string, Bucket>} */
	const failedBuckets = new Map();
	const failedWait = (/** @type {Headers} */ headers, /** @type {string|undefined} */ remote, /** @type {boolean} */ take) => {
		const address = addressOf(/** @type {any} */ ({ handshake: { headers: Object.fromEntries(headers), address: remote } }));
		if (address === null) return 0;
		return take ? addressWait(failedBuckets, lim.joinSession, address) : addressBlocked(failedBuckets, lim.joinSession, address);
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
	const handler = createApiHandler({
		api, identify, mayUpload, browserCreation, browserAdministrator, operatorSessions: operator, signInWait, failedWait, accountRoutes,
		redeemCreatorLink: async (credential, previous) => {
			await ready;
			return accounts?.redeemCreatorLink(credential, previous) ?? null;
		},
		importBytes: importLimit(maxLogBytes),
		portal: () => ({
			portal: admin.portalId, version: VERSION, contract: CONTRACT, tableCreation,
			whoMayOpen: tableCreation === 'public' ? 'anyone' : tableCreation === 'signed-in' ? 'people' : 'sites',
			accounts: accounts?.on() ?? [],
			ruleSets: [...ruleSets.values()].map((set) => ({ name: set.name, title: titleOf(set), version: set.version }))
		})
	});

	return {
		version: VERSION,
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
		browserAdministrator,
		handler,
		sweep,
		/** The same commands as the HTTP routes, as functions: `(caller, params) => answer`. `caller` comes from `identify` or `callers`. */
		api: {
			rooms: { list: call('rooms.list'), put: call('rooms.put'), get: call('rooms.get'), events: call('events.read'), delete: call('rooms.delete') },
			sittings: { start: call('sittings.start'), pause: sittingTo('paused'), resume: sittingTo('active'), end: sittingTo('ended') },
			seats: { put: call('seats.put'), delete: call('seats.delete'), invite: call('seats.invite') },
			items: { put: call('items.put'), audience: call('items.audience'), update: call('items.update'), delete: call('items.delete') },
			gifts: { put: call('gifts.put'), give: call('gifts.give') },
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
