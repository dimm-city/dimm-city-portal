/**
 * A table from what storage holds (or what an import carries): its derived numbers are worked out again here, and the commands after
 * the stored ownership go through `interpret` and `applyAccepted`, as during play.
 */

import { randomBytes } from 'crypto';
import { applyAccepted, interpret } from './boardCommands.js';
import { MAX_CLIENT_IDS_PER_SEAT, MAX_JSON_DEPTH } from './limits.js';
import { storedLines } from './records.js';
import { boardCost, FIRST_SCENE, firstScenes, takeBoard, withBoard } from './scenes.js';
import { costOf, countJsonNodes, digestOf, entryCost, fogCost, jsonBytes } from './values.js';

/** @typedef {import('./types.js').Command} Command */
/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./targets.js').Target} Target */

/**
 * Build a session from what storage holds. Its derived numbers are worked out again here, and the
 * commands after the stored ownership go through `interpret` and `applyAccepted`, as during play.
 * @param {string} sessionId
 * @param {{ meta: Record<string, any>, snapshot?: Record<string, any>|null, commands?: Command[], record?: string|string[]|null }} stored
 *   `record`: the current sitting's operations, as storage holds them (or as lines, from an import)
 * @param {{ maxLogBytes: number }} settings - this hub's
 * @returns {SessionRecord}
 */
export function restoreSession(sessionId, { meta, snapshot: snap = null, commands = [], record = null }, { maxLogBytes }) {
	/** @type {Map<string, PlayerRecord>} */
	const players = new Map();
	// A table kept before a seat had a colour of its own shows its players in the colours of their places, as it did
	let place = 0;
	for (const p of meta.players) {
		players.set(p.id, {
			id: p.id,
			incarnation: p.incarnation,
			name: p.name,
			host: p.host === true,
			secretHash: p.secretHash,
			userId: p.userId,
			colour: p.host ? 0 : (p.colour ?? place++),
			person: typeof p.person === 'string' ? p.person : null,
			personSecret: typeof p.personSecret === 'string' ? p.personSecret : null,
			tokenComponentId: null,
			tokenScene: p.tokenScene,
			diceState: p.diceState,
			connections: 0,
			sequences: new Map()
		});
	}
	const host = players.get(meta.hostId);
	if (!host) throw new Error('The stored session has no host');
	const sceneId = meta.sceneId ?? FIRST_SCENE;
	/** @type {import('./types.js').Scene[]} */
	const scenes = (meta.scenes ?? firstScenes()).map((/** @type {import('./types.js').Scene} */ s) => ({ ...s, cost: s.id === sceneId ? 0 : boardCost(s.board) }));
	/** @type {SessionRecord} */
	const session = {
		sessionId,
		sittingId: meta.sittingId,
		generationId: meta.generation,
		paused: meta.paused === true,
		sittingEnded: meta.sittingEnded === true,
		api: meta.api === true,
		owner: meta.owner,
		invites: meta.invites !== false,
		autoEndDays: meta.autoEndDays,
		autoDeleteDays: meta.autoDeleteDays,
		privateForGuests: meta.privateForGuests,
		activeAt: meta.activeAt,
		targets: new Map(meta.targets.map((/** @type {Target} */ t) => [t.id, t])),
		gifts: meta.gifts,
		epochs: new Map(meta.epochs),
		locked: meta.locked,
		removed: meta.removed,
		epoch: randomBytes(12).toString('base64url'),
		name: meta.name,
		scene: meta.scene,
		scenes,
		sceneId,
		host,
		players,
		diceRolls: meta.diceRolls,
		chat: meta.chat,
		chatId: meta.chatId,
		items: new Map(meta.items.map((/** @type {Item} */ item) => [item.id, item])),
		itemsGone: new Set(meta.itemsGone),
		itemOps: new Map(meta.itemOps),
		seq: meta.seq,
		records: new Map(meta.records),
		ruleset: meta.ruleset,
		ruleSetName: meta.ruleSetName,
		turns: meta.turns ?? null,
		files: new Map(meta.files),
		closed: meta.closed,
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
		wanted: false
	};
	// The current sitting's operations are held in memory: a write appends to them and a freeze reads them.
	const current = session.records.get(session.sittingId);
	if (current && current.state !== 'acknowledged') {
		session.records.set(session.sittingId, { ...current, lines: Array.isArray(record) ? record : storedLines(record, current.count) });
	}
	// A scene is shown in two writes, the scenes and then its board (`storeScene`, writers.js): stopped between them, the stored board is
	// still the one before, and the scene's own document is the board.
	const shown = /** @type {import('./types.js').Scene} */ (scenes.find((s) => s.id === sceneId));
	const laid = shown.board;
	shown.board = null;
	if (!laid || snap?.sceneId === sceneId) layBoard(session, snap, commands, meta.fog, maxLogBytes);
	else {
		session.lastId = Math.max(snap?.uptoId ?? 0, snap?.ownersUptoId ?? 0, ...commands.map((c) => c.id));
		takeBoard(session, withBoard(session, sceneId, laid, maxLogBytes), scenes);
		session.scene = meta.scene;
		session.unstored = true;
	}
	return session;
}

/**
 * Lay a board out as the session's: its snapshot and the commands after it, who owns what, the seats' tokens, the fog, and what it costs.
 * @param {SessionRecord} session @param {Record<string, any>|null} snap @param {Command[]} commands @param {Record<string, any>[]} fog
 * @param {number} maxLogBytes
 */
export function layBoard(session, snap, commands, fog, maxLogBytes) {
	const { players } = session;
	const tokens = snap?.tokens ?? {};
	Object.assign(session, { commands: [], commandSizes: [], commandCosts: [], logBytes: 0, snapshot: null, elements: new Map(), wanted: false, bound: undefined });
	for (const p of players.values()) p.tokenComponentId = tokens[p.id] ?? null;
	session.fog = fog.map((op) => ({ op, size: jsonBytes(op) }));
	session.fogBytes = session.fog.reduce((n, e) => n + fogCost(e.size), 0);
	const base = snap?.uptoId ?? 0;
	const ownersUptoId = snap?.ownersUptoId ?? 0;
	if (snap) {
		const sizes = snap.elements.map((/** @type {Record<string, any>} */ e) => jsonBytes(e));
		session.snapshot = { uptoId: base, elements: snap.elements, sizes };
		let cost = 0;
		snap.elements.forEach((/** @type {Record<string, any>} */ e, /** @type {number} */ i) => {
			cost += costOf(sizes[i], countJsonNodes(e, MAX_JSON_DEPTH));
		});
		for (const [id, owner, live] of snap.owners) {
			session.elements.set(id, { owner, live });
			cost += entryCost(id);
		}
		session.logBytes = cost;
	}
	// A seat that has left since is still a seat while its commands are replayed: a host's erase clears its token as it did during play.
	/** @type {Set<string>} */
	const departed = new Set();
	const seatFor = (/** @type {string} */ id) => {
		let seat = players.get(id);
		if (!seat) {
			seat = /** @type {PlayerRecord} */ ({ id, host: false, tokenComponentId: tokens[id] ?? null });
			players.set(id, seat);
			departed.add(id);
		}
		return seat;
	};
	for (const id of Object.keys(tokens)) seatFor(id);
	for (const [playerId, clientId, lastSeq, lastAnswer, lastCommandId, digest] of snap?.sequences ?? []) {
		players.get(playerId)?.sequences?.set(clientId, { lastSeq, lastAnswer, lastCommandId, digest });
	}
	// The commands the snapshot holds come first; the stored log may repeat them, and may repeat ones the snapshot covers.
	// An id is stored twice with different commands only when a write was reported failed but reached the disk:
	// that command was refused and its id given to the next one, so the last line of an id is the one confirmed.
	/** @type {Map<number, Record<string, any>>} */
	const byId = new Map();
	for (const command of [...(snap?.commands ?? []), ...commands]) byId.set(command.id, command);
	let next = base + 1;
	for (const command of [...byId.values()].sort((a, b) => a.id - b.id)) {
		if (command.id < next) continue;
		if (command.id > next) throw new Error('The stored log has a gap');
		next += 1;
		const author = seatFor(command.playerId);
		const size = jsonBytes(command);
		const cost = costOf(size, countJsonNodes(command.data, MAX_JSON_DEPTH));
		session.commands.push(command);
		session.commandSizes.push(size);
		session.commandCosts.push(cost);
		session.logBytes += cost;
		// The command is its operation's answer: asking again gets this one.
		if (typeof command.clientId === 'string' && Number.isSafeInteger(command.seq)) {
			const seen = author.sequences?.get(command.clientId);
			if (!seen || command.seq >= seen.lastSeq) {
				author.sequences?.delete(command.clientId);
				author.sequences?.set(command.clientId, {
					lastSeq: command.seq,
					lastAnswer: { ok: true, id: command.id },
					lastCommandId: command.id,
					digest: digestOf(command.data)
				});
			}
		}
		if (command.id > ownersUptoId) {
			const judged = interpret(session, author, command.data);
			if (judged.ok) applyAccepted(session, author, judged);
		}
	}
	for (const id of departed) players.delete(id);
	for (const p of players.values()) {
		// Bounded as during play.
		while (p.sequences.size > MAX_CLIENT_IDS_PER_SEAT) p.sequences.delete(p.sequences.keys().next().value);
	}
	session.lastId = Math.max(base, ownersUptoId, next - 1);
	// A board stored over the bound (a table saved under a larger `maxLogBytes`, or with its pictures as data URLs, as before
	// pictures were files) gets the bound's room on top of what it holds, so its host can erase, compact and play on. It is the
	// table's bound until a compaction brings the board under `maxLogBytes`, which is wanted from the start.
	if (session.logBytes > maxLogBytes) {
		session.bound = session.logBytes + maxLogBytes;
		session.wanted = true;
	}
}
