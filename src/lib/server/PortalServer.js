/**
 * The Portal hub: sessions, players, the shared command log and dice, over Socket.IO.
 * All state lives inside `createPortalServer`, so two hubs in one process are independent.
 */

import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'crypto';

/**
 * @typedef {Object} PlayerRecord
 * @property {string} id
 * @property {string} name
 * @property {boolean} host
 * @property {string} secret
 * @property {string|null} tokenComponentId
 * @property {number} connections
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
 */

/**
 * @typedef {Object} SessionRecord
 * @property {string} sessionId
 * @property {string} name
 * @property {PlayerRecord} host
 * @property {Map<string, PlayerRecord>} players - every player including the host, by id
 * @property {DiceRoll[]} diceRolls
 * @property {Command[]} commands
 * @property {ReturnType<typeof setTimeout>|null} emptyTimer
 */

const DEFAULT_EMPTY_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_MAX_COMMANDS = 10000;
const MAX_NAME_LENGTH = 60;
const MAX_CLIENT_ID_LENGTH = 64;
const MAX_DICE_ROLLS = 50;
const MAX_DICE_THEME_JSON = 2048;
const MAX_COMMAND_DEPTH = 8;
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
 * @typedef {{ op: 'add'|'erase'|'transform', ids: string[], kinds: string[] }} Effect
 */

/**
 * Reduce a serialized js-draw command to an ordered list of effects.
 * @param {unknown} cmd
 * @param {number} depth
 * @param {Effect[]} out
 * @returns {boolean} false when the command is not reducible
 */
function collectEffects(cmd, depth, out) {
	if (depth > MAX_COMMAND_DEPTH) return false;
	if (!isPlainObject(cmd) || typeof cmd.commandType !== 'string') return false;
	const data = cmd.data;

	switch (cmd.commandType) {
		case 'add-element': {
			const elem = data?.elemData;
			if (!isPlainObject(elem) || typeof elem.id !== 'string' || typeof elem.name !== 'string') {
				return false;
			}
			out.push({ op: 'add', ids: [elem.id], kinds: [elem.name] });
			return true;
		}
		case 'erase': {
			if (!Array.isArray(data)) return false;
			const ids = [];
			const kinds = [];
			for (const elem of data) {
				if (!isPlainObject(elem) || typeof elem.id !== 'string' || typeof elem.name !== 'string') {
					return false;
				}
				ids.push(elem.id);
				kinds.push(elem.name);
			}
			out.push({ op: 'erase', ids, kinds });
			return true;
		}
		case 'transform-element': {
			if (!isPlainObject(data) || typeof data.id !== 'string') return false;
			out.push({ op: 'transform', ids: [data.id], kinds: [] });
			return true;
		}
		case 'selection-tool-transform': {
			if (!isPlainObject(data) || !Array.isArray(data.elems)) return false;
			if (!data.elems.every((id) => typeof id === 'string')) return false;
			out.push({ op: 'transform', ids: [...data.elems], kinds: [] });
			return true;
		}
		case 'union': {
			if (!isPlainObject(data) || !Array.isArray(data.data)) return false;
			for (const inner of data.data) {
				if (!collectEffects(inner, depth + 1, out)) return false;
			}
			return true;
		}
		case 'inverse': {
			/** @type {Effect[]} */
			const inner = [];
			if (!collectEffects(data, depth + 1, inner)) return false;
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
 * Decide whether a non-host may post a command.
 * @param {unknown} command
 * @param {string|null} tokenComponentId - the player's current token
 * @returns {{ ok: true, tokenComponentId: string|null } | { ok: false, error: string }}
 */
function checkPlayerCommand(command, tokenComponentId) {
	/** @type {Effect[]} */
	const effects = [];
	if (!collectEffects(command, 0, effects)) {
		return { ok: false, error: 'Players cannot post this kind of command.' };
	}
	let token = tokenComponentId;
	for (const effect of effects) {
		if (effect.op === 'add') {
			if (effect.ids.length !== 1 || effect.kinds[0] !== TOKEN_KIND) {
				return { ok: false, error: 'Players can only add their own token.' };
			}
			if (token !== null) {
				return { ok: false, error: 'You already have a token.' };
			}
			token = effect.ids[0];
		} else if (effect.op === 'erase') {
			if (token === null || effect.ids.length !== 1 || effect.ids[0] !== token) {
				return { ok: false, error: 'Players can only remove their own token.' };
			}
			token = null;
		} else {
			if (token === null || effect.ids.length === 0 || !effect.ids.every((id) => id === token)) {
				return { ok: false, error: 'Players can only move their own token.' };
			}
		}
	}
	return { ok: true, tokenComponentId: token };
}

/**
 * Create the hub and attach it to a Socket.IO server.
 * @param {import('socket.io').Server} io
 * @param {{ emptySessionTtlMs?: number, maxCommands?: number }} [options]
 */
export function createPortalServer(io, options = {}) {
	const emptySessionTtlMs = options.emptySessionTtlMs ?? DEFAULT_EMPTY_SESSION_TTL_MS;
	const maxCommands = options.maxCommands ?? DEFAULT_MAX_COMMANDS;

	/** @type {Map<string, SessionRecord>} */
	const sessions = new Map();

	function limits() {
		const max = /** @type {any} */ (io.engine)?.opts?.maxHttpBufferSize ?? 1e6;
		return { maxCommandBytes: Math.max(0, max - 16384) };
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
			diceRolls: session.diceRolls.slice(-MAX_DICE_ROLLS)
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
				tokenComponentId: player.tokenComponentId
			},
			secret: player.secret,
			rejoined,
			limits: limits()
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
	 * @returns {PlayerRecord}
	 */
	function newPlayer(name, host) {
		return {
			id: randomUUID(),
			name,
			host,
			secret: randomBytes(24).toString('base64url'),
			tokenComponentId: null,
			connections: 0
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

	/** @param {import('socket.io').Socket} socket */
	function tryRejoin(socket) {
		const auth = socket.handshake?.auth;
		if (!isPlainObject(auth) || typeof auth.sessionId !== 'string' || auth.sessionId === '') return;
		const session = sessions.get(auth.sessionId);
		const player =
			session && typeof auth.playerId === 'string' ? session.players.get(auth.playerId) : undefined;
		if (!session || !player || !secretMatches(auth.secret, player.secret)) {
			socket.emit('rejoinFailed', { sessionId: auth.sessionId });
			return;
		}
		bind(socket, session, player);
		socket.emit('sessionJoined', joinPayload(session, player, true));
		socket.to(session.sessionId).emit('playersUpdated', {
			sessionId: session.sessionId,
			...playersView(session)
		});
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

		try {
			tryRejoin(socket);
		} catch (e) {
			console.error('Portal rejoin failed', e);
		}

		on('createSession', (data) => {
			if (socket.data.sessionId) return sendError('Already in a session.');
			const playerName = cleanName(data?.player?.name);
			if (!playerName) return sendError('A name of 1 to 60 characters is required.');
			const sessionName = cleanName(data?.name) ?? 'Unnamed Session';

			const host = newPlayer(playerName, true);
			/** @type {SessionRecord} */
			const session = {
				sessionId: newSessionId(),
				name: sessionName,
				host,
				players: new Map([[host.id, host]]),
				diceRolls: [],
				commands: [],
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
			const playerName = cleanName(data?.player?.name);
			if (!playerName) return sendError('A name of 1 to 60 characters is required.');

			const player = newPlayer(playerName, false);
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
				if (s.data.playerId === player.id) unbind(s);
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
			if (!isPlainObject(payload) || !isPlainObject(payload.data)) {
				return reply(ack, { ok: false, error: 'Invalid command.' });
			}
			const { data, clientId } = payload;
			if (typeof data.commandType !== 'string') {
				return reply(ack, { ok: false, error: 'Invalid command.' });
			}
			if (typeof clientId !== 'string' || clientId.length > MAX_CLIENT_ID_LENGTH) {
				return reply(ack, { ok: false, error: 'Invalid client id.' });
			}

			let nextToken = player.tokenComponentId;
			if (!player.host) {
				const verdict = checkPlayerCommand(data, player.tokenComponentId);
				if (!verdict.ok) return reply(ack, { ok: false, error: verdict.error });
				nextToken = verdict.tokenComponentId;
			}
			if (session.commands.length >= maxCommands) {
				return reply(ack, {
					ok: false,
					error: 'This session has reached its command limit; no more changes can be saved.'
				});
			}

			player.tokenComponentId = nextToken;
			/** @type {Command} */
			const command = { id: session.commands.length + 1, playerId: player.id, clientId, data };
			session.commands.push(command);
			socket.to(session.sessionId).emit('newCommand', command);
			reply(ack, { ok: true, id: command.id });
		});

		on('commandsSince', (sinceId, ack) => {
			const ctx = context(socket);
			if (!ctx || !Number.isInteger(sinceId) || sinceId < 0) return reply(ack, { commands: [] });
			// Ids are 1-based log positions and nothing is ever dropped.
			reply(ack, { commands: ctx.session.commands.slice(sinceId) });
		});

		on('requestDiceRoll', (data) => {
			const ctx = context(socket);
			if (!ctx) return sendError('Not in a session.');
			const { session, player } = ctx;
			const match = typeof data?.expression === 'string' ? DICE_PATTERN.exec(data.expression) : null;
			if (!match) return sendError('Invalid dice expression.');
			const count = parseInt(match[1], 10);
			const sides = parseInt(match[2], 10);
			if (count < 1 || count > 50 || sides < 2 || sides > 1000) {
				return sendError('Dice count must be 1 to 50 and sides 2 to 1000.');
			}
			const expression = `${count}d${sides}${match[3].toLowerCase()}`;
			const values = [];
			for (let i = 0; i < count; i++) values.push(randomInt(1, sides + 1));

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
				expression,
				result: `${expression}@${values.join(',')}`,
				diceTheme,
				at: Date.now()
			};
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
