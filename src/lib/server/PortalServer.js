/**
 * The Portal hub: sessions, players, the shared command log and dice, over Socket.IO.
 * All state lives inside `createPortalServer`, so two hubs in one process are independent.
 */

export { dimmCityDice } from './dimmCityDice.js';

import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'crypto';

/**
 * @typedef {Object} PlayerRecord
 * @property {string} id
 * @property {string} name
 * @property {boolean} host
 * @property {string} secret
 * @property {string|null} tokenComponentId
 * @property {number} connections
 * @property {unknown} diceState - the ruleset's state for this seat (opaque; '' when there is none)
 * @property {string|null} userId - the signed-in user this seat was created by (see `authenticate`), null for a guest
 */

/**
 * @typedef {Object} Command
 * @property {number} id
 * @property {string} playerId
 * @property {string} clientId
 * @property {Object} data
 */

/**
 * @typedef {Object} DiceRoll
 * @property {string} sessionId
 * @property {string} playerId
 * @property {string} playerName
 * @property {string} expression
 * @property {string} result
 * @property {Object|null} diceTheme
 * @property {number} at
 * Ruleset only (see `diceRules`):
 * @property {string} [asked]
 * @property {string} [name]
 * @property {number[]} [dice]
 * @property {number} [kept]
 * @property {boolean} [picked]
 * @property {string} [outcome]
 * @property {string} [description]
 * @property {string} [note]
 * @property {string} [next]
 */

/**
 * @typedef {Object} SessionRecord
 * @property {string} sessionId
 * @property {string} name
 * @property {PlayerRecord} host
 * @property {Map<string, PlayerRecord>} players - every player including the host, by id
 * @property {DiceRoll[]} diceRolls
 * @property {Command[]} commands
 * @property {number[]} commandSizes - JSON length of each stored command, same order as `commands`
 * @property {number} logBytes - sum of each command's cost (JSON length plus a charge per node)
 * @property {Map<string, { owner: string, live: boolean }>} elements - every element id seen
 * @property {ReturnType<typeof setTimeout>|null} emptyTimer
 */

const DEFAULT_EMPTY_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_MAX_COMMANDS = 10000;
const MAX_NAME_LENGTH = 60;
const MAX_CLIENT_ID_LENGTH = 64;
const MAX_DICE_ROLLS = 50;
const MAX_DICE_THEME_JSON = 2048;
const MAX_COMMAND_DEPTH = 8;
const MAX_JSON_DEPTH = 64;
const DEFAULT_MAX_LOG_BYTES = 256 * 1024 * 1024;
const MAX_PLAYERS = 64;
const MAX_PLAYER_COMMAND_JSON = 1000000;
const PAGE_BYTES = 8 * 1024 * 1024;
const MAX_ELEMENT_ID_LENGTH = 128;
const MAX_Z_INDEX = 1e9;
const MAX_UNION_COMMANDS = 8;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_LOAD_SAVE_DATA_JSON = 256;
const NODE_COST = 32;
const MAX_RULESET_TEXT = 200;
const MAX_STATE_JSON = 1000;
const MAX_USER_ID_LENGTH = 255;
const TOKEN_KIND = 'image-component';
const DICE_PATTERN = /^(\d{1,3})d(\d{1,4})((?:\{[a-z]{1,16}\}){0,4})$/i;

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlainObject(value) {
	if (value === null || typeof value !== 'object') return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/**
 * @param {unknown} value
 * @returns {string|null} the trimmed name, or null when it is not a valid name
 */
function cleanName(value) {
	if (typeof value !== 'string') return null;
	const name = value.trim();
	return name.length >= 1 && name.length <= MAX_NAME_LENGTH ? name : null;
}

/**
 * @param {unknown} given
 * @param {string} expected
 */
function secretMatches(given, expected) {
	if (typeof given !== 'string') return false;
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * True when `value` is JSON-safe all the way down (null, booleans, finite numbers, strings,
 * arrays, plain objects) and at most `maxDepth` levels deep. Iterative, so depth cannot overflow
 * the stack.
 * @param {unknown} value
 * @param {number} maxDepth
 * @returns {number} the number of nodes (every array, object, string, number, boolean and null),
 *   or -1 when the value is not JSON-safe
 */
function countJsonNodes(value, maxDepth) {
	let nodes = 0;
	/** @type {[unknown, number][]} */
	const stack = [[value, 1]];
	while (stack.length) {
		const [v, depth] = /** @type {[unknown, number]} */ (stack.pop());
		nodes += 1;
		if (v === null || typeof v === 'boolean' || typeof v === 'string') continue;
		if (typeof v === 'number') {
			if (!Number.isFinite(v)) return -1;
			continue;
		}
		if (depth > maxDepth) return -1;
		if (Array.isArray(v)) {
			for (const item of v) stack.push([item, depth + 1]);
		} else if (isPlainObject(v)) {
			for (const key of Object.keys(v)) stack.push([v[key], depth + 1]);
		} else {
			return -1;
		}
	}
	return nodes;
}

/** @param {unknown} v */
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
/** @param {unknown} v */
const isZIndex = (v) => isFiniteNumber(v) && Math.abs(/** @type {number} */ (v)) <= MAX_Z_INDEX;
/** @param {unknown} v */
const isMatrix = (v) => Array.isArray(v) && v.length === 9 && v.every(isFiniteNumber);
/** @param {unknown} v */
const isElementId = (v) => typeof v === 'string' && v.length >= 1 && v.length <= MAX_ELEMENT_ID_LENGTH;

/**
 * Whether a serialized element is something js-draw can load and the hub will let a player
 * place: an image component with a data URL, positive size and a 9 number transform.
 * @param {any} elem
 */
function isPlayerElement(elem) {
	if (!isPlainObject(elem) || elem.name !== TOKEN_KIND) return false;
	if (!isElementId(elem.id) || !isZIndex(elem.zIndex)) return false;
	const d = elem.data;
	if (!isPlainObject(d)) return false;
	if (typeof d.src !== 'string' || !d.src.startsWith('data:image/')) return false;
	if (!isFiniteNumber(d.width) || d.width <= 0 || !isFiniteNumber(d.height) || d.height <= 0) {
		return false;
	}
	if (d.label !== undefined && typeof d.label !== 'string') return false;
	const lsd = elem.loadSaveData;
	if (lsd !== undefined) {
		if (!isPlainObject(lsd) || JSON.stringify(lsd).length > MAX_LOAD_SAVE_DATA_JSON) return false;
	}
	return isMatrix(d.transform);
}

/**
 * @typedef {{ op: 'add'|'erase'|'transform', ids: string[], kinds: string[] }} Effect
 */

/**
 * Reduce a serialized js-draw command to an ordered list of effects.
 * With `strict`, also enforce the shape rules for players: anything js-draw would choke on, or
 * could loop on, is not reducible.
 * @param {unknown} cmd
 * @param {number} depth
 * @param {Effect[] & { bad?: boolean }} out - `bad` is set when the command must be refused
 *   whoever sent it (a union that would make js-draw loop forever)
 * @param {boolean} strict
 * @returns {boolean} false when the command is not reducible
 */
function collectEffects(cmd, depth, out, strict) {
	if (depth > MAX_COMMAND_DEPTH) return false;
	if (!isPlainObject(cmd) || typeof cmd.commandType !== 'string') return false;
	const data = cmd.data;

	switch (cmd.commandType) {
		case 'add-element': {
			const elem = data?.elemData;
			if (!isPlainObject(elem) || typeof elem.id !== 'string' || typeof elem.name !== 'string') {
				return false;
			}
			if (strict && !isPlayerElement(elem)) return false;
			out.push({ op: 'add', ids: [elem.id], kinds: [elem.name] });
			return true;
		}
		case 'erase': {
			if (!Array.isArray(data)) return false;
			const ids = [];
			const kinds = [];
			for (const elem of data) {
				if (!strict && typeof elem === 'string') {
					// js-draw's erase also accepts bare id strings; only the host may use them.
					ids.push(elem);
					kinds.push('');
					continue;
				}
				if (!isPlainObject(elem) || typeof elem.id !== 'string' || typeof elem.name !== 'string') {
					return false;
				}
				if (strict && !isPlayerElement(elem)) return false;
				ids.push(elem.id);
				kinds.push(elem.name);
			}
			out.push({ op: 'erase', ids, kinds });
			return true;
		}
		case 'transform-element': {
			if (!isPlainObject(data) || typeof data.id !== 'string') return false;
			if (strict) {
				if (!isElementId(data.id) || !isMatrix(data.transfm) || !isZIndex(data.targetZIndex)) {
					return false;
				}
				if (data.origZIndex != null && !isZIndex(data.origZIndex)) return false;
			}
			out.push({ op: 'transform', ids: [data.id], kinds: [] });
			return true;
		}
		case 'selection-tool-transform': {
			if (!isPlainObject(data) || !Array.isArray(data.elems)) return false;
			if (!data.elems.every((id) => typeof id === 'string')) return false;
			if (strict) {
				if (!data.elems.every(isElementId)) return false;
				if (data.elems.length !== 1) return false;
				if (!isMatrix(data.transform) || !isZIndex(data.deltaZIndex)) return false;
			}
			out.push({ op: 'transform', ids: [...data.elems], kinds: [] });
			return true;
		}
		case 'union': {
			if (!isPlainObject(data) || !Array.isArray(data.data)) return false;
			const chunk = data.applyChunkSize;
			if (chunk !== undefined && !(Number.isInteger(chunk) && chunk > 0)) {
				out.bad = true;
				return false;
			}
			if (strict) {
				if (data.data.length < 1 || data.data.length > MAX_UNION_COMMANDS) return false;
				const desc = data.description;
				if (desc !== undefined && (typeof desc !== 'string' || desc.length > MAX_DESCRIPTION_LENGTH)) {
					return false;
				}
			}
			for (const inner of data.data) {
				// For the host an unreadable part is skipped; the readable parts are still tracked.
				if (!collectEffects(inner, depth + 1, out, strict) && strict) return false;
			}
			return true;
		}
		case 'inverse': {
			/** @type {Effect[]} */
			const inner = [];
			if (!collectEffects(data, depth + 1, inner, strict) && strict) return false;
			if (/** @type {any} */ (inner).bad) out.bad = true;
			for (let i = inner.length - 1; i >= 0; i--) {
				const effect = inner[i];
				const op = effect.op === 'add' ? 'erase' : effect.op === 'erase' ? 'add' : effect.op;
				out.push({ ...effect, op });
			}
			return true;
		}
		default:
			return false;
	}
}

/**
 * Decide whether a non-host may post a command, against the session's element ownership.
 * Does not change anything; the caller applies the returned `elements` changes on acceptance.
 * @param {unknown} command
 * @param {Effect[]} effects - receives the command's effects
 * @param {string} playerId
 * @param {string|null} tokenComponentId - the player's current token
 * @param {Map<string, { owner: string, live: boolean }>} elements
 * @returns {{ ok: true, tokenComponentId: string|null, changes: Map<string, { owner: string, live: boolean }> } | { ok: false, error: string }}
 */
function checkPlayerCommand(command, effects, playerId, tokenComponentId, elements) {
	if (!collectEffects(command, 0, effects, true) || effects.length === 0) {
		return { ok: false, error: 'Players cannot post this kind of command.' };
	}
	/** @type {Map<string, { owner: string, live: boolean }>} */
	const changes = new Map();
	const known = (/** @type {string} */ id) => changes.get(id) ?? elements.get(id);
	let token = tokenComponentId;
	for (const effect of effects) {
		if (effect.op === 'add') {
			if (effect.ids.length !== 1 || effect.kinds[0] !== TOKEN_KIND) {
				return { ok: false, error: 'Players can only add their own token.' };
			}
			if (token !== null) {
				return { ok: false, error: 'You already have a token.' };
			}
			const id = effect.ids[0];
			const existing = known(id);
			if (existing && (existing.owner !== playerId || existing.live)) {
				return { ok: false, error: 'That element already exists.' };
			}
			changes.set(id, { owner: playerId, live: true });
			token = id;
		} else if (effect.op === 'erase') {
			if (token === null || effect.ids.length !== 1 || effect.ids[0] !== token) {
				return { ok: false, error: 'Players can only remove their own token.' };
			}
			changes.set(token, { owner: playerId, live: false });
			token = null;
		} else {
			if (token === null || effect.ids.length === 0 || !effect.ids.every((id) => id === token)) {
				return { ok: false, error: 'Players can only move their own token.' };
			}
		}
	}
	return { ok: true, tokenComponentId: token, changes };
}

/**
 * A dice ruleset: pure functions the hub calls on every roll. See `dimmCityDice`.
 * @typedef {Object} DiceRules
 * @property {string} id
 * @property {(asked: string, state: any, who: { host: boolean }) => { expression: string, note?: string }} resolve
 * @property {(result: string) => { name: string, dice: number[], kept: number, picked: boolean, outcome?: string, description?: string }} read
 * @property {(summary: any, state: any, who: { host: boolean }) => any} after
 * @property {(state: any) => string} label
 */

/**
 * Parse and cap-check a dice expression.
 * @param {unknown} text
 * @returns {{ expression: string, count: number, sides: number } | { error: string }}
 */
function parseDice(text) {
	const match = typeof text === 'string' ? DICE_PATTERN.exec(text) : null;
	if (!match) return { error: 'Invalid dice expression.' };
	const count = parseInt(match[1], 10);
	const sides = parseInt(match[2], 10);
	if (count < 1 || count > 50 || sides < 2 || sides > 1000) {
		return { error: 'Dice count must be 1 to 50 and sides 2 to 1000.' };
	}
	return { expression: `${count}d${sides}${match[3].toLowerCase()}`, count, sides };
}

/**
 * Tells the hub which signed-in user a connection belongs to. It is given the handshake's `auth`
 * object and returns the user, or null for a guest. See `authenticate` in `createPortalServer`.
 * @typedef {(handshakeAuth: Record<string, any>) => { id: string, name?: string } | null} Authenticate
 */

/**
 * Create the hub and attach it to a Socket.IO server.
 * @param {import('socket.io').Server} io
 * @param {{ emptySessionTtlMs?: number, maxCommands?: number, maxLogBytes?: number, diceRules?: DiceRules, authenticate?: Authenticate }} [options]
 */
export function createPortalServer(io, options = {}) {
	const emptySessionTtlMs = options.emptySessionTtlMs ?? DEFAULT_EMPTY_SESSION_TTL_MS;
	const maxCommands = options.maxCommands ?? DEFAULT_MAX_COMMANDS;
	const maxLogBytes = options.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES;
	const rules = options.diceRules ?? null;
	if (
		rules !== null &&
		(typeof rules !== 'object' ||
			typeof rules.id !== 'string' ||
			['resolve', 'read', 'after', 'label'].some((k) => typeof rules[k] !== 'function'))
	) {
		throw new TypeError(
			'createPortalServer: diceRules must be an object with an id and resolve, read, after and label functions'
		);
	}
	const authenticate = options.authenticate ?? null;
	if (authenticate !== null && typeof authenticate !== 'function') {
		throw new TypeError('createPortalServer: authenticate must be a function');
	}

	/** @type {Map<string, SessionRecord>} */
	const sessions = new Map();

	/**
	 * The ruleset's label for a state, '' when there is no ruleset or it misbehaves.
	 * @param {unknown} state
	 */
	function safeLabel(state) {
		try {
			const text = rules?.label(structuredClone(state));
			return typeof text === 'string' && text.length <= MAX_RULESET_TEXT ? text : '';
		} catch {
			return '';
		}
	}

	/**
	 * The id of the signed-in user behind a connection, null for a guest. `authenticate` is the
	 * host site's code: whatever it throws or returns, the connection is at worst a guest.
	 * @param {import('socket.io').Socket} socket
	 * @returns {string|null}
	 */
	function userOf(socket) {
		if (!authenticate) return null;
		try {
			const auth = socket.handshake?.auth;
			const user = /** @type {any} */ (authenticate(isPlainObject(auth) ? { ...auth } : {}));
			if (typeof user?.then === 'function') {
				// Not supported: nothing may wait for it. Its failure must not go unhandled either.
				user.then(undefined, () => {});
				throw new TypeError('authenticate returned a promise; it has to answer at once');
			}
			const id = user?.id;
			return typeof id === 'string' && id.length >= 1 && id.length <= MAX_USER_ID_LENGTH ? id : null;
		} catch (e) {
			console.error('Portal authenticate failed', e);
			return null;
		}
	}

	/** @param {boolean} host */
	function limits(host) {
		const max = /** @type {any} */ (io.engine)?.opts?.maxHttpBufferSize ?? 1e6;
		const bytes = Math.max(0, max - 16384);
		return { maxCommandBytes: host ? bytes : Math.min(bytes, MAX_PLAYER_COMMAND_JSON) };
	}

	/** @param {PlayerRecord} p */
	function publicPlayer(p) {
		return { id: p.id, name: p.name, connected: p.connections > 0 };
	}

	/** @param {SessionRecord} session */
	function playersView(session) {
		return {
			host: publicPlayer(session.host),
			players: [...session.players.values()].filter((p) => !p.host).map(publicPlayer)
		};
	}

	/** @param {SessionRecord} session */
	function sessionState(session) {
		return {
			sessionId: session.sessionId,
			name: session.name,
			...playersView(session),
			diceRolls: [...session.diceRolls]
		};
	}

	/**
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 * @param {boolean} rejoined
	 */
	function joinPayload(session, player, rejoined) {
		return {
			...sessionState(session),
			player: {
				id: player.id,
				name: player.name,
				host: player.host,
				tokenComponentId: player.tokenComponentId,
				...(rules ? { diceNext: safeLabel(player.diceState) } : {})
			},
			secret: player.secret,
			rejoined,
			limits: limits(player.host)
		};
	}

	/** @param {SessionRecord} session */
	function broadcastPlayers(session) {
		io.to(session.sessionId).emit('playersUpdated', {
			sessionId: session.sessionId,
			...playersView(session)
		});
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
		if (session.emptyTimer || hasBoundSockets(session)) return;
		session.emptyTimer = setTimeout(() => {
			if (sessions.get(session.sessionId) === session) sessions.delete(session.sessionId);
			session.emptyTimer = null;
		}, emptySessionTtlMs);
		session.emptyTimer.unref();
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

	/** @param {import('socket.io').Socket} socket */
	function unbind(socket) {
		const sessionId = socket.data.sessionId;
		if (sessionId) socket.leave(sessionId);
		delete socket.data.sessionId;
		delete socket.data.playerId;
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
		player.connections += 1;
		cancelEmptyTimer(session);
		socket.join(session.sessionId);
	}

	/**
	 * @param {SessionRecord} session
	 */
	function destroySession(session) {
		cancelEmptyTimer(session);
		io.to(session.sessionId).emit('sessionEnded', { sessionId: session.sessionId });
		for (const s of socketsInRoom(session.sessionId)) unbind(s);
		sessions.delete(session.sessionId);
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
		if (!session || !player) {
			unbind(socket);
			return null;
		}
		return { session, player };
	}

	function newSessionId() {
		for (;;) {
			const id = randomBytes(12).toString('base64url');
			if (!sessions.has(id)) return id;
		}
	}

	/**
	 * @param {string} name
	 * @param {boolean} host
	 * @param {string|null} userId
	 * @returns {PlayerRecord}
	 */
	function newPlayer(name, host, userId) {
		return {
			id: randomUUID(),
			name,
			host,
			secret: randomBytes(24).toString('base64url'),
			tokenComponentId: null,
			diceState: '',
			connections: 0,
			userId
		};
	}

	/**
	 * @param {unknown} fn
	 * @param {unknown} value
	 */
	function reply(fn, value) {
		if (typeof fn !== 'function') return;
		try {
			fn(value);
		} catch (e) {
			console.error('Portal ack failed', e);
		}
	}

	/**
	 * @param {import('socket.io').Socket} socket
	 * @param {string|null} userId - the connection's signed-in user, null for a guest
	 */
	function tryRejoin(socket, userId) {
		const auth = socket.handshake?.auth;
		if (!isPlainObject(auth) || typeof auth.sessionId !== 'string' || auth.sessionId === '') return;
		const session = sessions.get(auth.sessionId);
		const player =
			session && typeof auth.playerId === 'string' ? session.players.get(auth.playerId) : undefined;
		// A seat saved in a browser that someone else has since signed in to is not theirs.
		const otherUser = player && player.userId !== null && userId !== null && player.userId !== userId;
		if (!session || !player || !secretMatches(auth.secret, player.secret) || otherUser) {
			socket.emit('rejoinFailed', { sessionId: auth.sessionId });
			return;
		}
		resume(socket, session, player);
	}

	/**
	 * Put a connection back in a seat that already exists.
	 * @param {import('socket.io').Socket} socket
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 */
	function resume(socket, session, player) {
		bind(socket, session, player);
		socket.emit('sessionJoined', joinPayload(session, player, true));
		socket.to(session.sessionId).emit('playersUpdated', {
			sessionId: session.sessionId,
			...playersView(session)
		});
	}

	/**
	 * Update element ownership and player tokens from an accepted host command.
	 * @param {SessionRecord} session
	 * @param {Effect[]} effects
	 */
	function trackHostEffects(session, effects) {
		for (const effect of effects) {
			if (effect.op === 'add') {
				for (const id of effect.ids) {
					const prior = session.elements.get(id);
					session.elements.set(id, { owner: prior?.owner ?? session.host.id, live: true });
					const owner = prior && session.players.get(prior.owner);
					if (owner && !owner.host && owner.tokenComponentId === null) owner.tokenComponentId = id;
				}
			} else if (effect.op === 'erase') {
				for (const id of effect.ids) {
					const prior = session.elements.get(id);
					session.elements.set(id, { owner: prior?.owner ?? session.host.id, live: false });
					for (const p of session.players.values()) {
						if (!p.host && p.tokenComponentId === id) p.tokenComponentId = null;
					}
				}
			}
		}
	}

	io.on('connection', (socket) => {
		socket.data ??= {};

		/**
		 * Register a handler that can never throw out into the process.
		 * @param {string} event
		 * @param {(...args: any[]) => void} fn
		 */
		const on = (event, fn) => {
			socket.on(event, (...args) => {
				try {
					fn(...args);
				} catch (e) {
					console.error(`Portal handler ${event} failed`, e);
				}
			});
		};

		const sendError = (message) => socket.emit('error', { message });

		// Asked once per connection. A guest (null) is treated exactly as before there were users.
		const userId = userOf(socket);

		try {
			tryRejoin(socket, userId);
		} catch (e) {
			console.error('Portal rejoin failed', e);
		}

		on('createSession', (data) => {
			if (socket.data.sessionId) return sendError('Already in a session.');
			const playerName = cleanName(data?.player?.name);
			if (!playerName) return sendError('A name of 1 to 60 characters is required.');
			const sessionName = cleanName(data?.name) ?? 'Unnamed Session';

			const host = newPlayer(playerName, true, userId);
			/** @type {SessionRecord} */
			const session = {
				sessionId: newSessionId(),
				name: sessionName,
				host,
				players: new Map([[host.id, host]]),
				diceRolls: [],
				commands: [],
				commandSizes: [],
				logBytes: 0,
				elements: new Map(),
				emptyTimer: null
			};
			sessions.set(session.sessionId, session);
			bind(socket, session, host);
			socket.emit('sessionCreated', joinPayload(session, host, false));
		});

		on('joinSession', (data) => {
			if (socket.data.sessionId) return sendError('Already in a session.');
			const session = typeof data?.sessionId === 'string' ? sessions.get(data.sessionId) : undefined;
			if (!session) return sendError('Invalid portal ID');
			if (userId !== null) {
				// A signed-in user who already has a seat here (the host's included) gets it back,
				// from any device, instead of becoming a second player.
				for (const seat of session.players.values()) {
					if (seat.userId === userId) return resume(socket, session, seat);
				}
			}
			let others = 0;
			for (const p of session.players.values()) if (!p.host) others += 1;
			if (others >= MAX_PLAYERS) return sendError('This session is full.');
			const playerName = cleanName(data?.player?.name);
			if (!playerName) return sendError('A name of 1 to 60 characters is required.');

			const player = newPlayer(playerName, false, userId);
			session.players.set(player.id, player);
			bind(socket, session, player);
			socket.emit('sessionJoined', joinPayload(session, player, false));
			socket.to(session.sessionId).emit('playersUpdated', {
				sessionId: session.sessionId,
				...playersView(session)
			});
		});

		on('leaveSession', () => {
			const ctx = context(socket);
			if (!ctx) return;
			const { session, player } = ctx;
			if (player.host) return destroySession(session);

			session.players.delete(player.id);
			for (const s of socketsInRoom(session.sessionId)) {
				if (s.data.playerId !== player.id) continue;
				// Other tabs of the leaver must not sit on a dead canvas.
				if (s !== socket) s.emit('rejoinFailed', { sessionId: session.sessionId });
				unbind(s);
			}
			player.connections = 0;
			broadcastPlayers(session);
			startEmptyTimerIfNeeded(session);
		});

		on('endSession', () => {
			const ctx = context(socket);
			if (!ctx || !ctx.player.host) return;
			destroySession(ctx.session);
		});

		on('postCommand', (payload, ack) => {
			const ctx = context(socket);
			if (!ctx) return reply(ack, { ok: false, error: 'Not in a session.' });
			const { session, player } = ctx;
			// A player always learns their token from the hub's decision, accepted or refused.
			const answer = (/** @type {Record<string, any>} */ result) =>
				reply(ack, player.host ? result : { ...result, tokenComponentId: player.tokenComponentId ?? null });
			if (!isPlainObject(payload) || !isPlainObject(payload.data)) {
				return answer({ ok: false, error: 'Invalid command.' });
			}
			const { data, clientId } = payload;
			if (typeof data.commandType !== 'string') {
				return answer({ ok: false, error: 'Invalid command.' });
			}
			if (typeof clientId !== 'string' || clientId.length > MAX_CLIENT_ID_LENGTH) {
				return answer({ ok: false, error: 'Invalid client id.' });
			}

			const nodes = countJsonNodes(data, MAX_JSON_DEPTH);
			if (nodes < 0) {
				return answer({ ok: false, error: 'Invalid command.' });
			}
			if (!player.host && JSON.stringify(data).length > MAX_PLAYER_COMMAND_JSON) {
				return answer({ ok: false, error: 'That command is too large.' });
			}

			/** @type {Effect[]} */
			const effects = [];
			let nextToken = player.tokenComponentId;
			/** @type {Map<string, { owner: string, live: boolean }>|null} */
			let changes = null;
			if (!player.host) {
				const verdict = checkPlayerCommand(data, effects, player.id, player.tokenComponentId, session.elements);
				if (!verdict.ok) return answer({ ok: false, error: verdict.error });
				nextToken = verdict.tokenComponentId;
				changes = verdict.changes;
			} else {
				// Host commands are never refused for their content, but are tracked when readable.
				collectEffects(data, 0, effects, false);
				if (effects.bad) return answer({ ok: false, error: 'Invalid command.' });
			}

			if (session.commands.length >= maxCommands) {
				return answer({
					ok: false,
					error: 'This session has reached its command limit; no more changes can be saved.'
				});
			}
			/** @type {Command} */
			const command = { id: session.commands.length + 1, playerId: player.id, clientId, data };
			const size = JSON.stringify(command).length;
			// Parsed data costs far more memory than its JSON length when it is many tiny nodes.
			const cost = size + NODE_COST * nodes;
			if (session.logBytes + cost > maxLogBytes) {
				return answer({
					ok: false,
					error: 'This session has reached its size limit; no more changes can be saved.'
				});
			}

			// Broadcast first: if it throws the command is refused and never stored.
			try {
				socket.to(session.sessionId).emit('newCommand', command);
			} catch (e) {
				console.error('Portal broadcast failed', e);
				return answer({ ok: false, error: 'Invalid command.' });
			}
			session.commands.push(command);
			session.commandSizes.push(size);
			session.logBytes += cost;

			if (changes) {
				for (const [id, state] of changes) {
					const prior = session.elements.get(id);
					session.elements.set(id, { owner: prior?.owner ?? state.owner, live: state.live });
				}
				player.tokenComponentId = nextToken;
			} else {
				trackHostEffects(session, effects);
			}
			answer({ ok: true, id: command.id });
		});

		on('commandsSince', (sinceId, ack) => {
			const ctx = context(socket);
			if (!ctx || !Number.isInteger(sinceId) || sinceId < 0) {
				return reply(ack, { commands: [], hasMore: false });
			}
			const { commands, commandSizes } = ctx.session;
			// Ids are 1-based log positions and nothing is ever dropped.
			let end = sinceId;
			let bytes = 0;
			while (end < commands.length && (end === sinceId || bytes <= PAGE_BYTES)) {
				bytes += commandSizes[end];
				end += 1;
			}
			reply(ack, { commands: commands.slice(sinceId, end), hasMore: end < commands.length });
		});

		on('requestDiceRoll', (data) => {
			const ctx = context(socket);
			if (!ctx) return sendError('Not in a session.');
			const { session, player } = ctx;
			const asked = parseDice(data?.expression);
			if ('error' in asked) return sendError(asked.error);

			// With a ruleset, what is rolled is decided by it. Every call is guarded and nothing is
			// stored until all of them have succeeded, so a bad ruleset changes nothing.
			let rolled = asked;
			let note = '';
			/** @type {any} */
			let extra = null;
			let nextState = player.diceState;
			if (rules) {
				try {
					const who = { host: player.host };
					const resolved = rules.resolve(asked.expression, structuredClone(player.diceState), who);
					if (!isPlainObject(resolved)) throw new Error('resolve returned no object');
					if (resolved.note !== undefined && typeof resolved.note !== 'string') {
						throw new Error('note is not a string');
					}
					note = resolved.note ?? '';
					if (note.length > MAX_RULESET_TEXT) throw new Error('note too long');
					const parsed = parseDice(resolved.expression);
					if ('error' in parsed) throw new Error(parsed.error);
					rolled = parsed;
				} catch (e) {
					console.error('Portal dice rules failed', e);
					return sendError('The dice rules could not roll that.');
				}
			}
			const values = [];
			for (let i = 0; i < rolled.count; i++) values.push(randomInt(1, rolled.sides + 1));
			const result = `${rolled.expression}@${values.join(',')}`;
			if (rules) {
				try {
					const who = { host: player.host };
					const summary = rules.read(result);
					if (!isPlainObject(summary) || typeof summary.name !== 'string') throw new Error('bad summary');
					if (!Array.isArray(summary.dice) || summary.dice.length > 50 || !summary.dice.every(isFiniteNumber)) {
						throw new Error('bad dice');
					}
					if (!isFiniteNumber(summary.kept)) throw new Error('bad kept');
					if (typeof summary.picked !== 'boolean') throw new Error('bad picked');
					for (const key of ['outcome', 'description']) {
						if (summary[key] !== undefined && (typeof summary[key] !== 'string' || summary[key].length > MAX_RULESET_TEXT)) {
							throw new Error(`bad ${key}`);
						}
					}
					if (summary.name.length > MAX_RULESET_TEXT) throw new Error('name too long');
					const newState = rules.after(
						{ ...summary, dice: [...summary.dice] },
						structuredClone(player.diceState),
						who
					);
					if (countJsonNodes(newState, 8) < 0 || JSON.stringify(newState ?? null).length > MAX_STATE_JSON) {
						throw new Error('bad state');
					}
					nextState = structuredClone(newState);
					const next = rules.label(structuredClone(nextState));
					if (typeof next !== 'string' || next.length > MAX_RULESET_TEXT) throw new Error('bad label');
					extra = {
						asked: asked.expression,
						name: summary.name,
						dice: [...summary.dice],
						kept: summary.kept,
						picked: summary.picked,
						outcome: summary.outcome ?? '',
						description: summary.description ?? '',
						note,
						next
					};
				} catch (e) {
					console.error('Portal dice rules failed', e);
					return sendError('The dice rules could not roll that.');
				}
			}

			let diceTheme = null;
			if (isPlainObject(data.diceTheme)) {
				try {
					if (JSON.stringify(data.diceTheme).length <= MAX_DICE_THEME_JSON) {
						diceTheme = data.diceTheme;
					}
				} catch {
					diceTheme = null;
				}
			}

			/** @type {DiceRoll} */
			const roll = {
				sessionId: session.sessionId,
				playerId: player.id,
				playerName: player.name,
				expression: rolled.expression,
				result,
				diceTheme,
				at: Date.now(),
				...(extra ?? {})
			};
			player.diceState = nextState;
			session.diceRolls = [...session.diceRolls, roll].slice(-MAX_DICE_ROLLS);
			io.to(session.sessionId).emit('diceRollResult', roll);
		});

		socket.on('disconnect', () => {
			try {
				const sessionId = socket.data.sessionId;
				const session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
				const player = session?.players.get(socket.data.playerId);
				delete socket.data.sessionId;
				delete socket.data.playerId;
				if (!session || !player) return;
				player.connections = Math.max(0, player.connections - 1);
				if (player.connections === 0) broadcastPlayers(session);
				startEmptyTimerIfNeeded(session);
			} catch (e) {
				console.error('Portal disconnect failed', e);
			}
		});
	});

	return {
		version: '0.1.0',
		io
	};
}
