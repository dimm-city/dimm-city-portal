/**
 * A browser opening a table, or joining one by its id, over its socket: who may (the site's hook, the `guestsCanCreate` and
 * `whoMayOpen` options, a person's list of tables), the hub's limits by address, and the new table or seat stored before the
 * socket is told it has it.
 */

import { addressWait } from './connections.js';
import { reply } from './connection.js';
import { refusal } from './limitsOption.js';
import { LIST_FULL, MAX_PLAYERS } from './limits.js';
import { newestPin } from './rulesets.js';
import { FIRST_SCENE, firstScenes } from './scenes.js';
import { freeColour, newOpaqueId, newPlayer, newSecret, seatOf } from './seats.js';
import { cleanName } from './values.js';
import { randomBytes } from 'crypto';

/** A person the host removed, trying to take a new seat. */
const REMOVED = 'The host removed you from this table.';
/** Anyone without a seat, at a table its host has locked. */
const LOCKED = 'This table is locked. Ask the host to let you in.';

/**
 * Why a new seat is refused at this table now, or null: the host removed this user, or locked the table. A seat that is theirs
 * already is never refused. @param {SessionRecord} session @param {{ id: string }|undefined} user
 */
const doorShut = (session, user) => (user && session.removed.some((r) => r.userId === user.id) ? REMOVED : session.locked ? LOCKED : null);

/** A name someone at the table already has, told at the name field. */
const NAME_TAKEN = 'Someone at this table already has that name. Choose another, or ask the host for a new link if it is your seat.';

/**
 * Whether a seat at the table has `name`, case and surrounding spaces aside. @param {SessionRecord} session @param {string} name
 */
const nameTaken = (session, name) => {
	const key = name.trim().toLocaleLowerCase();
	for (const p of session.players.values()) if (p.name.trim().toLocaleLowerCase() === key) return true;
	return false;
};

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./rateLimit.js').Rule} Rule */
/** @typedef {import('./rateLimit.js').Bucket} Bucket */

/**
 * @param {{
 *   tables: ReturnType<typeof import('./tables.js').createTables>,
 *   ended: Set<string>,
 *   users: import('./middlewares.js').Users,
 *   policy: { guestsCanCreate?: boolean, whoMayOpen?: 'anyone'|'sites'|'people', privateForGuests: boolean, autoDeleteDays: number|null },
 *   rules: { sessions: number, addressShare: number, createSession: Rule|null, joinSession: Rule|null },
 *   ruleSets: ReturnType<typeof import('./rulesets.js').installRuleSets>,
 *   writing: ReturnType<typeof import('./writers.js').createWriters>,
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   accountsOf: () => { people: { addTable: (person: string, room: string) => unknown }|null }|null,
 *   listFull: (person: string) => boolean,
 *   joinPayload: ReturnType<typeof import('./seatPayload.js').createJoinPayload>,
 *   whenLoaded: ReturnType<typeof import('./socketRejoin.js').createRejoin>['whenLoaded']
 * }} deps - `ended`: the browsers' tables that have ended (admin.js); `policy`: who may open a table here, from the options; `rules`: the hub's limits on tables and on opening and joining, by address
 */
export function createJoinHandlers({ tables, ended, users, policy, rules, ruleSets, writing, storage, sockets, accountsOf, listFull, joinPayload, whenLoaded }) {
	const { sessions } = tables;
	const { inOrder, store, metaOf, trackWriter, writers } = writing;
	const { bind, unbind, broadcastPlayers, note } = sockets;
	// Rate-limit buckets per client address, for `createSession` and `joinSession`.
	/** @type {Map<string, Bucket>} */
	const createBuckets = new Map();
	/** @type {Map<string, Bucket>} */
	const joinBuckets = new Map();

	/** @param {import('./connection.js').Connection} connection */
	return function registerJoin({ socket, on, sendError, address, tooFast }) {
		on('createSession', (data) => {
			if (socket.data.sessionId) return sendError('Already at a table.');
			const user = users.get(socket);
			if (user ? !user.canCreate : policy.guestsCanCreate === false) return sendError('You are not allowed to create a table.');
			if (policy.whoMayOpen === 'sites') return sendError('You can’t create a table here. To join one, open its invite link.');
			if (policy.whoMayOpen === 'people' && !user?.person) return sendError('Sign in to create a table here.');
			if (user?.person && listFull(user.id)) return sendError(LIST_FULL);
			if (sessions.size >= rules.sessions || (rules.sessions !== Infinity && tables.openedBy(address()) >= rules.sessions * rules.addressShare)) {
				return sendError('This server has reached its limit of tables. Try again later.', { action: 'createSession' });
			}
			const wait = addressWait(createBuckets, rules.createSession, address());
			if (wait) return tooFast('createSession', wait);
			const playerName = user ? user.name : cleanName(data?.player?.name);
			if (!playerName) return sendError('A name of 1 to 60 characters is required.');
			const sessionName = cleanName(data?.name) ?? 'Unnamed table';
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
				autoDeleteDays: policy.autoDeleteDays,
				privateForGuests: policy.privateForGuests,
				activeAt: Date.now(),
				targets: new Map(),
				gifts: null,
				epochs: new Map(),
				locked: false,
				removed: [],
				epoch: randomBytes(12).toString('base64url'),
				name: sessionName,
				scene: 0,
				scenes: firstScenes(),
				sceneId: FIRST_SCENE,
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
				turns: null,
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
					() => storage?.saveMeta(session.sessionId, metaOf(session), true),
					() => {
						socket.emit('sessionCreated', joinPayload(session, host, false, secret, socket.data.person ?? null, socket.data.zSlot));
						if (user?.person) accountsOf()?.people?.addTable(user.id, session.sessionId);
					},
					() => {
						sessions.delete(session.sessionId);
						writers.delete(session.sessionId);
						unbind(socket);
						sendError('The table could not be saved. Try again in a moment.');
					}
				)
			);
		});

		// What the form of an invite link says of its table before joining: its name, whether it is paused or locked, and whether whoever asks
		// (a user of the site, a signed-in person) has a seat there. Counted as a join is.
		on('tableName', (data, ack) => {
			const wait = addressWait(joinBuckets, rules.joinSession, address());
			if (wait) return reply(ack, refusal(wait));
			const sessionId = typeof data?.sessionId === 'string' ? data.sessionId : '';
			whenLoaded(socket, sessionId, (session) => {
				if (!session || session.api) return reply(ack, { ok: false, error: ended.has(sessionId) ? 'That table was deleted.' : 'No table has that ID.' });
				const user = users.get(socket);
				reply(ack, { ok: true, name: session.name, paused: session.paused, locked: session.locked, seated: !!user && !!seatOf(session, user.id) });
			});
		});

		on('joinSession', (data) => {
			if (socket.data.sessionId) return sendError('Already at a table.');
			const wait = addressWait(joinBuckets, rules.joinSession, address());
			if (wait) return tooFast('joinSession', wait);
			const sessionId = typeof data?.sessionId === 'string' ? data.sessionId : '';
			whenLoaded(socket, sessionId, (session) => {
				if (socket.data.sessionId) return sendError('Already at a table.');
				// The seats of a table the API opened are the site's to make.
				if (!session || session.api) return sendError(ended.has(sessionId) ? 'That table was deleted.' : 'No table has that ID.');
				const user = users.get(socket);
				const seat = user ? seatOf(session, user.id) : undefined;
				const shut = seat ? null : doorShut(session, user);
				if (shut) return sendError(shut);
				if (!seat) {
					let others = 0;
					for (const p of session.players.values()) if (!p.host) others += 1;
					if (others >= MAX_PLAYERS) return sendError('This table is full.');
				}
				const playerName = user ? user.name : cleanName(data?.player?.name);
				if (!playerName) return sendError('A name of 1 to 60 characters is required.');
				if (!seat && user?.person && listFull(user.id)) return sendError(LIST_FULL);
				// A typed name is the person's own choice: two at one table could not be told apart.
				if (!seat && !user && nameTaken(session, playerName)) return sendError(NAME_TAKEN, { field: 'name' });

				const announce = (/** @type {PlayerRecord} */ player, /** @type {string|undefined} */ secret) => {
					bind(socket, session, player);
					if (user?.person) accountsOf()?.people?.addTable(user.id, session.sessionId);
					socket.emit('sessionJoined', joinPayload(session, player, secret === undefined, secret, socket.data.person ?? null, socket.data.zSlot));
					broadcastPlayers(session, socket);
				};
				if (seat) return announce(seat, undefined);
				// A new seat is stored before the player is told they have it.
				const secret = newSecret();
				const player = newPlayer(playerName, false, user?.id ?? null, secret);
				inOrder(session, () => {
					if (session.sittingEnded) return sendError('That table was deleted.');
					// The user's other tab may have been given a seat meanwhile: it is theirs too.
					const given = user ? seatOf(session, user.id) : undefined;
					if (given) return socket.connected && !socket.data.sessionId ? announce(given, undefined) : undefined;
					// The host may have removed them, or locked the table, while this waited.
					const shut = doorShut(session, user);
					if (shut) return sendError(shut);
					let others = 0;
					for (const p of session.players.values()) if (!p.host) others += 1;
					if (others >= MAX_PLAYERS) return sendError('This table is full.');
					if (!user && nameTaken(session, playerName)) return sendError(NAME_TAKEN, { field: 'name' });
					player.colour = freeColour(session);
					const line = note(session, player, 'joined the table.');
					return store(
						session,
						() => storage?.saveMeta(session.sessionId, metaOf(session, { players: [...session.players.values(), player], ...line.change }), false),
						() => {
							session.players.set(player.id, player);
							line.tell();
							if (socket.connected && !socket.data.sessionId) announce(player, secret);
						},
						() => sendError('You could not be seated. Try again in a moment.')
					);
				});
			});
		});
	};
}
