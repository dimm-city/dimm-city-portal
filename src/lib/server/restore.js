/**
 * A table from what storage holds (or what an import carries): its derived numbers are worked out again here, and the commands after
 * the stored ownership go through `interpret` and `applyAccepted`, as during play.
 */

import { randomBytes } from 'crypto';
import { applyAccepted, interpret } from './boardCommands.js';
import { MAX_CLIENT_IDS_PER_SEAT, MAX_JSON_DEPTH } from './limits.js';
import { storedLines } from './records.js';
import { newOpaqueId } from './seats.js';
import { costOf, countJsonNodes, digestOf, entryCost, fogCost, jsonBytes } from './values.js';

/** @typedef {import('./types.js').Command} Command */
/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./types.js').ChatMessage} ChatMessage */
/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./targets.js').Target} Target */

/**
 * Build a session from what storage holds. Its derived numbers are worked out again here, and the
 * commands after the stored ownership go through `interpret` and `applyAccepted`, as during play.
 * @param {string} sessionId
 * @param {{ meta: Record<string, any>, snapshot?: Record<string, any>|null, commands?: Command[], record?: string|string[]|null }} stored
 *   `record`: the current sitting's operations, as storage holds them (or as lines, from an import)
 * @param {{ autoEndDays: number|null, autoDeleteDays: number|null, privateForGuests: boolean, maxLogBytes: number }} settings - what a table stored without them is given: this hub's defaults
 * @returns {SessionRecord}
 */
export function restoreSession(sessionId, { meta, snapshot: snap = null, commands = [], record = null }, { autoEndDays, autoDeleteDays, privateForGuests, maxLogBytes }) {
	const tokens = snap?.tokens ?? {};
	/** @type {Map<string, PlayerRecord>} */
	const players = new Map();
	for (const p of meta.players) {
		players.set(p.id, {
			id: p.id,
			incarnation: p.incarnation ?? 1,
			name: p.name,
			host: p.host === true,
			secretHash: p.secretHash,
			userId: p.userId ?? null,
			person: typeof p.person === 'string' ? p.person : null,
			personSecret: typeof p.personSecret === 'string' ? p.personSecret : null,
			tokenComponentId: tokens[p.id] ?? null,
			diceState: p.diceState ?? '',
			connections: 0,
			sequences: new Map()
		});
	}
	const host = players.get(meta.hostId);
	if (!host) throw new Error('The stored session has no host');
	const fog = meta.fog.map((/** @type {Record<string, any>} */ op) => {
		const size = JSON.stringify(op).length;
		return { op, size };
	});
	/** @type {SessionRecord} */
	const session = {
		sessionId,
		// A session stored before sittings had no id: it gets one now (`load` stores it).
		sittingId: typeof meta.sittingId === 'string' ? meta.sittingId : newOpaqueId(),
		generationId: typeof meta.generation === 'string' ? meta.generation : newOpaqueId(),
		paused: meta.paused === true,
		sittingEnded: meta.sittingEnded === true,
		api: meta.api === true,
		owner: typeof meta.owner === 'string' ? meta.owner : null,
		invites: meta.invites !== false,
		autoEndDays: meta.autoEndDays === undefined ? autoEndDays : meta.autoEndDays,
		autoDeleteDays: meta.autoDeleteDays === undefined ? (meta.owner ? null : autoDeleteDays) : meta.autoDeleteDays,
		privateForGuests: meta.privateForGuests === undefined ? privateForGuests : meta.privateForGuests,
		activeAt: Number.isFinite(meta.activeAt) ? meta.activeAt : Date.now(),
		targets: new Map((meta.targets ?? []).map((/** @type {Target} */ t) => [t.id, { ...t, audienceVersion: t.audienceVersion ?? 1 }])),
		gifts: Array.isArray(meta.gifts) ? meta.gifts : null,
		epochs: new Map(meta.epochs ?? []),
		epoch: randomBytes(12).toString('base64url'),
		name: meta.name,
		host,
		players,
		diceRolls: meta.diceRolls,
		chat: meta.chat,
		chatId: Number.isSafeInteger(meta.chatId) ? meta.chatId : Math.max(0, ...meta.chat.map((/** @type {ChatMessage} */ m) => (typeof m.id === 'number' ? m.id : 0))),
		items: new Map((meta.items ?? []).map((/** @type {Item} */ item) => [item.id, item])),
		itemsGone: new Set(meta.itemsGone ?? []),
		itemOps: new Map(meta.itemOps ?? []),
		seq: Number.isSafeInteger(meta.seq) ? meta.seq : 0,
		records: new Map(meta.records ?? []),
		ruleset: meta.ruleset ?? null,
		ruleSetName: typeof meta.ruleSetName === 'string' ? meta.ruleSetName : null,
		files: new Map(meta.files ?? []),
		closed: meta.closed ?? null,
		commands: [],
		commandSizes: [],
		commandCosts: [],
		lastId: 0,
		logBytes: 0,
		snapshot: null,
		upload: null,
		elements: new Map(),
		fog,
		fogBytes: fog.reduce((/** @type {number} */ n, /** @type {{ size: number }} */ e) => n + fogCost(e.size), 0),
		emptyTimer: null,
		wanted: false
	};
	// The current sitting's operations are held in memory: a write appends to them and a freeze reads them.
	const current = session.records.get(session.sittingId);
	if (current && current.state !== 'acknowledged') {
		session.records.set(session.sittingId, { ...current, lines: Array.isArray(record) ? record : storedLines(record, current.count) });
	}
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
	return session;
}
