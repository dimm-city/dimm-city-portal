/**
 * `writeOp`: the one way a change to a table is made. It decides in the table's write order, stores before it confirms, and only
 * then applies and tells; a repeat of an accepted operation id gets its answer again and changes nothing.
 */

import { CODES, endedCode } from './codes.js';
import { MAX_GIFTS_JSON } from './gifts.js';
import { MAX_ITEM_JSON, MAX_ITEM_OPS } from './items.js';
import { MAX_CLIENT_ID_LENGTH, MAX_JSON_DEPTH, RECORD_FULL } from './limits.js';
import { refusal } from './limitsOption.js';
import { actorOf, answerOf, append, asks, newRecord, opsOf, takes } from './records.js';
import { seatsOf, seatWait } from './seats.js';
import { MAX_SHEET_JSON } from './targets.js';
import { countJsonNodes, digestOf, fail, jsonBytes } from './values.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./records.js').SittingRecord} SittingRecord */
/** @typedef {import('./callers.js').Caller} Caller */
/** @typedef {import('./rateLimit.js').Rule} Rule */

/**
 * @param {{
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   store: ReturnType<typeof import('./writers.js').createWriters>['store'],
 *   inOrder: ReturnType<typeof import('./writers.js').createWriters>['inOrder'],
 *   queueFull: ReturnType<typeof import('./writers.js').createWriters>['queueFull'],
 *   QUEUE_FULL: string,
 *   metaOf: ReturnType<typeof import('./writers.js').createWriters>['metaOf'],
 *   isoNow: () => string,
 *   hostRule: Rule|null,
 *   playerRule: Rule|null
 * }} deps - `hostRule`, `playerRule`: the rate rules of a host's and a player's commands (`limits.hostCommands`, `limits.playerCommands`)
 */
export function createWriteOp({ storage, store, inOrder, queueFull, QUEUE_FULL, metaOf, isoNow, hostRule, playerRule }) {
	/**
	 * Decide, store and tell one operation, in the table's write order. A repeat of an accepted operation id gets
	 * its answer again and changes nothing; the same id for another change is refused. A refused operation changes
	 * nothing and is not remembered. Nothing is applied or told before the write has completed.
	 * @param {SessionRecord} session
	 * @param {Caller} caller
	 * @param {string} command
	 * @param {string} kind - what the operation's digest is made with
	 * @param {Record<string, any>} p
	 * @param {'none'|'active'|'any'} fence - what it must name: nothing (a Start), the sitting and generation being played, or those also while paused
	 * @param {() => ({ error: string, status?: number, [k: string]: any } | { change?: Record<string, any>, answer: Record<string, any>, kept?: Record<string, any>, record?: { type: string, target?: string, data: Record<string, any> }, reduction?: boolean, prepare?: () => Promise<void>, apply: () => void }) | Promise<any>} decide
	 *   `record`: what the sitting's record holds of it (an operation line, `records.js`); `reduction`: it only narrows or removes access, so the record takes it past its ordinary budget; `prepare`: stored first, before the change (a file's bytes)
	 * @returns {Promise<Record<string, any>>}
	 */
	function writeOp(session, caller, command, kind, p, fence, decide) {
		const { room: _room, op, ...rest } = p;
		const items = command.startsWith('items.');
		if (typeof op !== 'string' || op.length < 1 || op.length > MAX_CLIENT_ID_LENGTH) return Promise.resolve(fail(400, 'Invalid operation id.'));
		if (fence !== 'none' && (typeof p.sitting !== 'string' || typeof p.generation !== 'string')) {
			return Promise.resolve(fail(400, items ? 'An item change names its sitting and generation.' : 'A change names its sitting and generation.'));
		}
		const limit = command === 'gifts.put' ? MAX_GIFTS_JSON + MAX_ITEM_JSON : command.startsWith('targets.') ? MAX_SHEET_JSON + 3 * MAX_ITEM_JSON : 2 * MAX_ITEM_JSON;
		if (countJsonNodes(rest, MAX_JSON_DEPTH) < 0 || jsonBytes(rest) > limit) return Promise.resolve(fail(400, items ? 'Invalid item change.' : 'Invalid change.'));
		const player = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
		if (player) {
			const wait = seatWait(player, items ? 'item' : 'api', player.host ? hostRule : playerRule);
			if (wait) return Promise.resolve({ ...refusal(wait), status: 429 });
			if (queueFull(player)) return Promise.resolve(fail(429, QUEUE_FULL, { retryAfterMs: 1000 }));
		}
		const digest = digestOf({ kind, ...rest });
		return new Promise((resolve) => {
			/** @param {(answer: Record<string, any>) => void} done */
			const run = async (done) => {
				// A seat taken away or replaced while this waited is nobody now, as `dispatch` makes it before the queue.
				if (caller.kind === 'seat' && session.players.get(caller.seat)?.incarnation !== caller.incarnation) return done(fail(401, 'A credential is required.'));
				const seen = session.itemOps.get(op);
				const other = () => done(fail(409, 'That operation id was already used for a different change.'));
				if (seen && seen.digest !== digest) return other();
				// A recorded operation is answered from its line, for as long as its sitting's lines are held: checked by its
				// digest while that is remembered, else by what the line holds of it (an imported or a long-past one).
				const current = session.records.get(session.sittingId);
				const n = opsOf(current).get(op);
				if (n !== undefined) {
					const lines = /** @type {string[]} */ (current?.lines);
					return seen || (p.sitting === session.sittingId && asks(lines[n - 1], kind, p)) ? done(answerOf(lines, n)) : other();
				}
				if (seen) return done(seen.answer ?? fail(409, 'That operation was recorded in a session that is over.'));
				// A table closed from outside accepts nothing more but the close again and the acknowledgement of a sitting that ended before.
				if (session.closed && kind !== 'close' && kind !== 'ack') return done(fail(409, 'That table is closed.', { code: CODES.roomClosed }));
				if (fence !== 'none') {
					if (session.sittingEnded || p.sitting !== session.sittingId) return done(fail(409, 'That session has ended.', { code: endedCode(session, p.sitting) }));
					if (session.paused && fence === 'active') return done(fail(409, 'The session is paused.', { code: CODES.sittingPaused }));
					if (p.generation !== session.generationId) return done(fail(409, 'That generation is over: the table was resumed.', { code: CODES.staleGeneration }));
				}
				let decided = await decide();
				if ('error' in decided) {
					const { error, status, ...more } = decided;
					return done(fail(status ?? 400, error, more));
				}
				// A write inside a sitting takes the room's next number; one the record holds also takes the sitting's next `n`.
				let seq = fence === 'active' || (fence === 'any' && decided.record) ? session.seq + 1 : session.seq;
				let records = decided.change?.records ?? session.records;
				/** @type {string|null} */
				let line = null;
				let answer = decided.answer;
				if (decided.record && session.api && !session.sittingEnded) {
					const added = recordLine(session, records, { seq, op, actor: actorOf(caller), ...decided.record }, decided.change, decided.reduction);
					if (!added) {
						// A record that refuses anything as full takes reductions only for the rest of the sitting: that is stored before any answer.
						const flagged = reductionsOnlyIn(session, records);
						if (!decided.unchanged) return refuseFull(session, records, () => done(fail(409, RECORD_FULL, { code: CODES.recordFull })), () => done(fail(503, 'That change could not be saved. Try again.')));
						// A restriction that changes nothing is done, together with that guarantee: the current version, no line, no change.
						({ answer, seq, records } = { answer: decided.unchanged, seq: session.seq, records: flagged });
						decided = { answer, apply() {} };
					} else {
						({ line, records } = added);
					}
				}
				if (line) {
					const rec = /** @type {SittingRecord} */ (records.get(session.sittingId));
					answer = answerOf(/** @type {string[]} */ (rec.lines), rec.count);
				}
				// Seats that change after a freeze (dispatch.js) are in its export as they are now, whose digest is made when it is asked for (`headerOf`, sittings.js)
				const frozen = records.get(session.sittingId);
				if (frozen?.header && frozen.state !== 'acknowledged' && !session.owner && decided.change?.players) {
					records = new Map(records).set(session.sittingId, { ...frozen, seats: seatsOf(decided.change.players), header: { ...frozen.header, export: null } });
				}
				// The operations' digests; the answer only of one the record does not hold, whose line answers it. Every operation of
				// the sitting is kept (the contract: an answer is remembered); past MAX_ITEM_OPS, those of earlier sittings go first.
				const itemOps = new Map(session.itemOps).set(op, line ? { digest, sitting: session.sittingId } : { digest, sitting: session.sittingId, answer: decided.kept ?? answer });
				for (const [id, o] of itemOps) {
					if (itemOps.size <= MAX_ITEM_OPS) break;
					if (o.sitting !== session.sittingId) itemOps.delete(id);
				}
				await decided.prepare?.();
				return store(
					session,
					// The line first: one the metadata after it does not count is skipped when the record is read (`storedLines`).
					async () => {
						if (line) await storage?.appendRecord?.(session.sessionId, session.sittingId, [line]);
						await storage?.saveMeta(session.sessionId, metaOf(session, { ...decided.change, itemOps, seq, records }), true);
					},
					() => {
						// The operation is stored: memory holds its id, its number and its line whatever applying it does, so the next operation
						// takes the next number and a retry is answered as stored.
						Object.assign(session, { itemOps, seq, records });
						// Stored, so not "try again": a throw here is a bug, and memory may now differ from the disk until the table is loaded again.
						try {
							decided.apply();
						} catch (e) {
							console.error('Portal bug: a stored change could not be applied', e);
							return done(fail(500, 'Something went wrong.'));
						}
						done(answer);
					},
					() => done(fail(503, 'That change could not be saved. Try again.'))
				);
			};
			inOrder(
				session,
				() =>
					Promise.resolve()
						.then(() => run(resolve))
						.catch((e) => {
							console.error('Portal command failed', e);
							resolve(fail(503, 'That could not be done right now. Try again in a moment.'));
						}),
				player
			);
		});
	}

	/** The records with the current sitting's marked reductions-only (`SittingRecord.reductionsOnly`); the same map when it is already. @param {SessionRecord} session @param {SessionRecord['records']} records */
	function reductionsOnlyIn(session, records) {
		const rec = records.get(session.sittingId);
		return !rec || rec.reductionsOnly ? records : new Map(records).set(session.sittingId, { ...rec, reductionsOnly: true });
	}

	/**
	 * The refusal of an ordinary operation the record cannot take: the record takes reductions only for the rest of the sitting, stored before
	 * `refuse` answers. @param {SessionRecord} session @param {SessionRecord['records']} records @param {() => unknown} refuse
	 * @param {() => unknown} [failed] - the answer when that cannot be stored; `refuse` by default
	 */
	function refuseFull(session, records, refuse, failed = refuse) {
		const flagged = reductionsOnlyIn(session, records);
		if (flagged === records) return refuse();
		return store(session, () => storage?.saveMeta(session.sessionId, metaOf(session, { records: flagged }), true), () => { session.records = flagged; refuse(); }, failed);
	}

	/**
	 * The sitting's records with one more operation, and the line storage appends; null when the record does not take it
	 * (`takes`, `records.js`: an ordinary operation must leave the reserve of the table as the change leaves it; a reduction only the caps).
	 * @param {SessionRecord} session @param {SessionRecord['records']} records @param {{ seq: number, op: string, actor: Record<string, any>, type: string, target?: string, data: Record<string, any> }} entry
	 * @param {Record<string, any>} [change] - what the operation changes of the table @param {boolean} [reduction]
	 */
	function recordLine(session, records, entry, change, reduction) {
		const rec = records.get(session.sittingId) ?? newRecord(session.generationId);
		const appended = append(rec, { ...entry, generation: session.generationId, at: isoNow() });
		const players = change?.players ?? session.players;
		const held = {
			participations: [...(change?.targets ?? session.targets).values()].filter((t) => t.state === 'present').length,
			seats: [...(players instanceof Map ? players.values() : players)].filter((q) => !q.host).length,
			items: (change?.items ?? session.items).size
		};
		if (!takes(rec, appended.line, held, reduction ? entry.type : null)) return null;
		return { line: appended.line, records: new Map(records).set(session.sittingId, appended.rec) };
	}

	return { writeOp, recordLine, refuseFull };
}
