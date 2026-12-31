/**
 * Sittings: a sitting's start, pause, resume and end, the close of a table, the acknowledgement of a record, and the reads of a frozen
 * sitting's record and export. Each `decide…` answers what to store and what to do once it is stored; `writeOp` stores it.
 */

import { CODES } from './codes.js';
import { retiredFiles } from './files.js';
import { RESERVE_MISSING } from './limits.js';
import { freezeHeader, kept, newRecord, operationsRefusal, operationsText, receiptOf, reserveMissing, resumed, sha256, storedLines } from './records.js';
import { MAX_GENERATIONS, exportText } from './roomExport.js';
import { newestPin, pinKey } from './rulesets.js';
import { newOpaqueId, seatsOf, socketPerson } from './seats.js';
import { fail, isPlainObject } from './values.js';
import { sessionState } from './views.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./records.js').SittingRecord} SittingRecord */

/**
 * @param {{
 *   io: import('socket.io').Server,
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   fileBytes: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['fileBytes'],
 *   keepsRecords: boolean,
 *   ruleSets: ReturnType<typeof import('./rulesets.js').installRuleSets>,
 *   ruleSetOf: (session: SessionRecord) => any,
 *   inOrder: ReturnType<typeof import('./writers.js').createWriters>['inOrder'],
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>
 * }} deps
 */
export function createSittings({ io, storage, fileBytes, keepsRecords, ruleSets, ruleSetOf, inOrder, sockets }) {
	const { socketsInRoom, dropTicketSockets, dropSocket, broadcastPlayers, startEmptyTimerIfNeeded } = sockets;

	const isoNow = () => new Date().toISOString();

	/**
	 * A sitting begins in a table with none under way. The items are the table's material and stay (a deleted one stays
	 * deleted); participations belong to one sitting, so it starts with none: the site registers them. The sitting may pin a
	 * rule set this Portal has (`ruleset: { name, version }`): it keeps it to its end, here or on another Portal. The last
	 * sitting's record, if it is not acknowledged yet, stays in storage, read from there when it is asked for.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function decideStart(session, p) {
		if (!session.api) return { error: 'A table opened in a browser has no sittings to start.', status: 409 };
		if (!session.sittingEnded) return { error: 'A sitting is under way.', status: 409 };
		if (!keepsRecords) return { error: 'This Portal\u2019s storage cannot keep a sitting\u2019s record.', status: 501 };
		// The table's chosen rule set gives the pin unless the Start names a version of it (another rule set than the table's is refused).
		const pin = p.ruleset ?? (session.ruleSetName ? newestPin(ruleSets, session.ruleSetName) ?? undefined : undefined);
		if (session.ruleSetName && pin?.name !== session.ruleSetName) return { error: `This table plays by the rule set ${session.ruleSetName}: the Start must name it, and this Portal must have it.`, status: 409 };
		if (pin !== undefined && !(isPlainObject(pin) && typeof pin.name === 'string' && typeof pin.version === 'string' && ruleSets.has(pinKey(/** @type {any} */ (pin))))) {
			return { error: 'This Portal does not have that rule set at that version.', status: 409 };
		}
		const ruleset = pin === undefined ? null : { name: pin.name, version: pin.version };
		const sitting = newOpaqueId();
		const generation = newOpaqueId();
		const targets = new Map();
		// The ended sitting's participations go, and so do the files only they named (an item's stay). The ended sitting's record is its
		// header and operation lines, which hold no file bytes, and only the room's current sitting is exported: nothing recovers from them.
		const retired = retiredFiles(session.items.values(), session.targets.values(), session.files);
		const files = new Map(session.files);
		for (const f of retired) files.delete(f);
		const records = new Map(session.records);
		const last = records.get(session.sittingId);
		if (last && storage) records.set(session.sittingId, kept(last));
		records.set(sitting, newRecord(generation));
		return {
			change: { sittingId: sitting, sittingEnded: false, generationId: generation, paused: false, targets, gifts: null, turns: null, files, ruleset, records },
			answer: { ok: true, op: p.op, room: session.sessionId, sitting, generation, state: 'active', paused: false, at: isoNow(), ...(ruleset ? { ruleset } : {}) },
			apply() {
				Object.assign(session, { sittingId: sitting, sittingEnded: false, generationId: generation, paused: false, targets, gifts: null, turns: null, files, ruleset });
				// The new table is stored by now: the bytes go last, and a failure here leaves harmless orphans (no metadata names them).
				for (const f of retired) fileBytes?.drop(session.sessionId, f).catch((e) => console.error('Portal could not remove a file', e));
				for (const s of socketsInRoom(session.sessionId)) {
					const seat = session.players.get(s.data.playerId);
					if (seat) s.emit('sittingStarted', sessionState(session, seat, socketPerson(seat, s.data), ruleSetOf(session)));
				}
			}
		};
	}

	/**
	 * Pause, resume (the same sitting, a new generation) or end. On an API table a Pause or an End freezes the sitting's record:
	 * its header (with the digest of the operations and of the room export it pairs with) is made and stored with the change,
	 * and the Pause or End answers the header's first fields, the same on a retry. The seats are kept as they were at the
	 * freeze, so the export stays the bytes the header names while a seat comes back under another name. A Resume is refused
	 * when the sitting's rule set is not installed here.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	async function decideSitting(session, p) {
		const { state } = p;
		if (!['paused', 'active', 'ended'].includes(state)) return { error: 'A sitting is changed to paused, active or ended.', status: 400 };
		if (state === 'paused' && session.paused) return { error: 'The sitting is already paused.', status: 409 };
		if (state === 'active' && !session.paused) return { error: 'The sitting is not paused.', status: 409 };
		// Every generation is in the record and in a paused export: past MAX_GENERATIONS the sitting is ended, not resumed.
		if (state === 'active' && (session.records.get(session.sittingId)?.generations.length ?? 0) >= MAX_GENERATIONS) {
			return { error: `A sitting has at most ${MAX_GENERATIONS} generations: end it, and start another.`, status: 409 };
		}
		if (state === 'active' && session.ruleset && !ruleSets.has(pinKey(session.ruleset))) {
			return { error: `This Portal does not have the rule set ${pinKey(session.ruleset)}: the sitting cannot be resumed here.`, status: 409 };
		}
		// A table stored before the reserve may have none left: it is Ended or closed, not resumed.
		const held = { targets: session.targets.values(), seats: session.players.size - 1, items: session.items.values() };
		if (state === 'active' && session.api && reserveMissing(session.records.get(session.sittingId) ?? newRecord(session.generationId), held)) return { error: RESERVE_MISSING, status: 409, code: CODES.reserveMissing };
		const generation = state === 'active' ? newOpaqueId() : session.generationId;
		const at = isoNow();
		/** @type {Record<string, any>} */
		let answer = { ok: true, op: p.op, room: session.sessionId, sitting: session.sittingId, generation, state, paused: state === 'paused', at };
		if (state === 'ended' && !session.api) return { answer, apply() {} };
		let records = session.records;
		if (session.api) {
			const rec = session.records.get(session.sittingId) ?? newRecord(session.generationId);
			/** @type {SittingRecord} */
			let next;
			if (state === 'active') next = resumed(rec, generation);
			else {
				const frozen = { ...rec, seats: rec.seats ?? seatsOf(session.players.values()) };
				const pause = state === 'paused' ? { op: p.op, at } : null;
				const exportDigest = sha256(await exportDoc(session, state, frozen, pause));
				const header = freezeHeader(frozen, { op: p.op, room: session.sessionId, sitting: session.sittingId, generation, state, at, finalSeq: session.seq, exportDigest, ruleset: session.ruleset, targets: session.targets.values() });
				next = { ...frozen, state, header };
				answer = receiptOf(header);
			}
			records = new Map(records).set(session.sittingId, next);
		}
		const change = { ...(state === 'ended' ? { sittingEnded: true, paused: false } : { paused: state === 'paused', generationId: generation }), records };
		return {
			change,
			answer,
			apply() {
				if (state === 'ended') Object.assign(session, { sittingEnded: true, paused: false });
				else Object.assign(session, { paused: state === 'paused', generationId: generation });
				io.to(session.sessionId).emit('sittingChanged', { sitting: session.sittingId, generation: session.generationId, paused: session.paused, ...(state === 'ended' ? { ended: true } : {}) });
				// A ticket names its sitting and generation: once they are over, the sockets it let in go (Pause keeps both).
				// A Resume lets them go a turn later, so that the host's own acknowledgement is sent before its socket closes.
				if (state === 'active') setImmediate(() => dropTicketSockets(session));
				else if (state === 'ended') dropTicketSockets(session, undefined, 'The session has ended.');
			}
		};
	}

	/**
	 * Close the table from outside: nothing more is accepted, the unfinished sitting is discarded whole (its record, its
	 * participations, every Pause) and the receipt, which holds no gameplay, is the only evidence. It names no generation and
	 * works in any state. A repeat answers the first receipt.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function decideClose(session, p) {
		if (p.state !== 'closed') return { error: 'A change of a table is a close: { op, state: "closed" }.', status: 400 };
		if (session.closed) return { answer: session.closed, apply() {} };
		const unfinished = !!session.sittingId && !session.sittingEnded;
		const receipt = { op: p.op, room: session.sessionId, sitting: session.sittingId || null, generation: session.generationId || null, state: 'closed', at: isoNow(), finalSeq: session.seq, discarded: unfinished };
		const records = new Map(session.records);
		if (unfinished) records.delete(session.sittingId);
		// An ended sitting is kept whole, its participations too: its export is still the bytes its header names.
		const targets = unfinished ? new Map() : session.targets;
		return {
			change: { closed: receipt, sittingEnded: true, paused: false, targets, records },
			answer: receipt,
			apply() {
				const sitting = session.sittingId;
				Object.assign(session, { closed: receipt, sittingEnded: true, paused: false, targets });
				if (unfinished) storage?.removeRecord?.(session.sessionId, sitting).catch((e) => console.error('Portal could not remove a record', e));
				io.to(session.sessionId).emit('sittingChanged', { sitting, generation: session.generationId, paused: false, ended: true });
				for (const s of socketsInRoom(session.sessionId)) dropSocket(session, s, 'ticketEnded', 'The table was closed.');
				broadcastPlayers(session);
				startEmptyTimerIfNeeded(session);
			}
		};
	}

	/**
	 * The site has committed an ended sitting's record. It must name the record's generation, final sequence and digest; the
	 * operations are then dropped and the header stays, `acknowledged`, for good. The same acknowledgement again answers the
	 * same: `{ state: "acknowledged" }`.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function decideAck(session, p) {
		const rec = typeof p.sitting === 'string' ? session.records.get(p.sitting) : undefined;
		if (!rec || !rec.header) return { error: 'No such sitting record.', status: 404 };
		if (rec.state === 'active' || rec.state === 'paused') return { error: 'Only an ended sitting is acknowledged; a Pause is not.', status: 409 };
		const h = rec.header;
		if (p.generation !== h.generation || p.finalSeq !== h.finalSeq || p.digest !== h.digest) return { error: 'That is not the record\u2019s generation, final sequence and digest.', status: 409 };
		const answer = { state: 'acknowledged' };
		if (rec.state === 'acknowledged') return { answer, apply() {} };
		const records = new Map(session.records).set(p.sitting, { ...kept(rec), state: 'acknowledged' });
		return {
			change: { records },
			answer,
			apply() {
				storage?.removeRecord?.(session.sessionId, p.sitting).catch((e) => console.error('Portal could not remove a record', e));
			}
		};
	}

	/**
	 * Run `task` in the table's write order and answer what it answers: a read that must not see half of a write.
	 * @param {SessionRecord} session @param {() => Promise<Record<string, any>>} task @returns {Promise<Record<string, any>>}
	 */
	const inTurn = (session, task) =>
		new Promise((resolve) =>
			inOrder(session, () =>
				task().then(resolve, (e) => {
					console.error('Portal command failed', e);
					resolve(fail(503, 'That could not be done right now. Try again in a moment.'));
				})
			)
		);

	/**
	 * A frozen record's header. Seats may change after the freeze at a table no site runs (dispatch.js), which leaves a header with no
	 * digest of the export (writeOp.js): the current sitting's is made here, of the record and the room as they stand.
	 * @param {SessionRecord} session @param {SittingRecord} rec
	 */
	async function headerOf(session, rec) {
		const header = /** @type {Record<string, any>} */ (rec.header);
		if (header.export || rec !== session.records.get(session.sittingId)) return header;
		const paused = header.state === 'paused';
		const exportDigest = sha256(await exportDoc(session, header.state, rec, paused ? { op: header.op, at: header.at } : null));
		return paused
			? freezeHeader(rec, { .../** @type {any} */ (header), finalSeq: session.seq, exportDigest, targets: session.targets.values() })
			: { ...header, export: { digest: exportDigest } };
	}

	/**
	 * A frozen sitting's record: its header, or its operations as the bytes the digest was made over (from memory for the
	 * current sitting, from storage for an earlier one).
	 * @param {SessionRecord} session @param {'records.header'|'records.operations'} command @param {Record<string, any>} p
	 */
	function readRecord(session, command, p) {
		const refused = command === 'records.operations' && operationsRefusal(p.after, p.limit);
		if (refused) return Promise.resolve(fail(400, refused));
		return inTurn(session, async () => {
			const rec = typeof p.sitting === 'string' ? session.records.get(p.sitting) : undefined;
			if (!rec) return fail(404, 'No such sitting record.');
			if (rec.state === 'active' || !rec.header) return fail(409, 'The sitting is not frozen: pause or end it to read its record.');
			if (command === 'records.header') return { ...(await headerOf(session, rec)), state: rec.state === 'acknowledged' ? 'acknowledged' : rec.header.state };
			if (rec.state === 'acknowledged') return fail(410, 'That record was acknowledged; only its header is kept.');
			const lines = rec.lines ?? storedLines((await storage?.loadRecord?.(session.sessionId, p.sitting)) ?? null, rec.count);
			return { raw: { type: 'application/x-ndjson', body: operationsText(lines, p.after, p.limit) } };
		});
	}

	/**
	 * The room as one export document: what a frozen sitting stood at, as bytes (`roomExport.js`). The board is the last
	 * snapshot with the commands after it and who owns what (the Portal does not draw the board itself), and the fog. A pause
	 * also carries the sitting's record so far, so another Portal's End covers the whole sitting.
	 * @param {SessionRecord} session @param {'paused'|'ended'} state @param {SittingRecord} rec @param {{ op: string, at: string }|null} pause
	 */
	async function exportDoc(session, state, rec, pause) {
		const files = [];
		for (const [id, f] of session.files) files.push({ id, type: f.type, sha256: f.sha256, data: ((await fileBytes?.get(session.sessionId, id)) ?? Buffer.alloc(0)).toString('base64') });
		/** @type {Record<string, string>} */
		const tokens = {};
		for (const q of session.players.values()) if (q.tokenComponentId !== null) tokens[q.id] = q.tokenComponentId;
		return exportText({
			room: session.sessionId,
			sitting: session.sittingId,
			generation: session.generationId,
			state,
			seq: session.seq,
			ruleset: session.ruleset,
			seats: rec.seats ?? seatsOf(session.players.values()),
			epochs: [...session.epochs],
			items: [...session.items.values()],
			itemsGone: [...session.itemsGone],
			targets: [...session.targets.values()],
			gifts: session.gifts,
			files,
			board: {
				uptoId: session.snapshot?.uptoId ?? 0,
				elements: session.snapshot?.elements ?? [],
				owners: [...session.elements].map(([id, e]) => [id, e.owner, e.live]),
				ownersUptoId: session.lastId,
				tokens,
				commands: session.commands
			},
			fog: session.fog.map((entry) => entry.op),
			sceneId: session.sceneId,
			scenes: session.scenes.map(({ id, name, notes, board }) => ({ id, name, notes, board })),
			pause,
			record: pause ? { lines: rec.lines ?? [], generations: rec.generations, ...(rec.reductionsOnly ? { reductionsOnly: true } : {}) } : null
		});
	}

	/**
	 * `GET …/export`: the frozen sitting's room, as the bytes whose digest the record's header carries. Only the room's own
	 * paused or ended sitting can be exported, also on a table closed after it ended; the sitting a close discarded is not kept.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function exportRoom(session, p) {
		return inTurn(session, async () => {
			const rec = session.records.get(session.sittingId);
			if (!rec?.header || rec.state === 'active' || (p.sitting !== undefined && p.sitting !== session.sittingId)) {
				return fail(409, 'Only the room\u2019s paused or ended sitting can be exported.');
			}
			const pause = rec.header.state === 'paused' ? { op: rec.header.op, at: rec.header.at } : null;
			return { raw: { type: 'application/json', body: await exportDoc(session, session.paused ? 'paused' : 'ended', rec, pause) } };
		});
	}

	return { isoNow, decideStart, decideSitting, decideClose, decideAck, readRecord, exportDoc, exportRoom };
}
