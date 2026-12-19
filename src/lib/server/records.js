/**
 * The lasting record of a sitting (design section 5a). A record is the sitting's operations as NDJSON lines, kept exactly
 * as they were accepted and served unchanged, so `digest` (SHA-256 over those bytes) needs no agreement on how to write JSON.
 * Storage appends each line to a file of the sitting's own (`appendRecord`), so a write costs one line, never the whole
 * record; the table's metadata keeps only the count, the generations and, once frozen, the header.
 * It is pure: the hub keeps the state, this module says what a line, a header and a digest are.
 */

import { createHash } from 'node:crypto';

/** What one sitting's record may hold: a sitting past it refuses further recorded operations. */
export const MAX_RECORD_OPS = 5000;

/**
 * @typedef {Object} SittingRecord
 * @property {'active'|'paused'|'ended'|'acknowledged'} state
 * @property {number} count - the operations it holds
 * @property {string[]} [lines] - in memory: each operation as JSON, with no line feed; `lines[n - 1]` is operation n. Held for
 *   the table's current sitting; another sitting's are read from storage when asked for
 * @property {{ id: string, firstN: number|null, lastN: number|null }[]} generations - every generation of the sitting, in order
 * @property {Record<string, any>|null} header - what the last Pause or the End answered; null until one
 * @property {Map<string, number>} [ops] - in memory: each recorded operation id and its `n`, built from the lines when first asked (`opsOf`); a retry of any of them, at any distance, is known
 * @property {{ id: string, incarnation: number, name: string, host: boolean }[]} [seats] - the seats as they were at the freeze, for its export
 */

/** @param {string} generation @returns {SittingRecord} */
export const newRecord = (generation) => ({ state: 'active', count: 0, lines: [], generations: [{ id: generation, firstN: null, lastN: null }], header: null });

/** What the table's metadata keeps of a record: everything but its lines. @param {SittingRecord} rec */
export const kept = ({ lines: _lines, ops: _ops, ...rest }) => rest;

/** The operation ids a record holds, each with its `n`: built from the lines once, then kept up by `append`. @param {SittingRecord|undefined} rec @returns {Map<string, number>} */
export function opsOf(rec) {
	if (!rec) return new Map();
	return (rec.ops ??= new Map((rec.lines ?? []).map((line) => JSON.parse(line)).map(({ op, n }) => [op, n])));
}

/**
 * The lines of a record as storage holds them: each line was appended after a line feed, and a line whose write was not
 * confirmed (the metadata after it failed) may be followed by the one that was, under the same `n`. So the last line of
 * each `n` up to `count` is the record; anything else is skipped. Throws when one is missing.
 * @param {string|null} text @param {number} count @returns {string[]}
 */
export function storedLines(text, count) {
	/** @type {string[]} */
	const lines = [];
	for (const line of (text ?? '').split('\n')) {
		let n;
		try {
			n = JSON.parse(line)?.n;
		} catch {
			continue; // a line cut off by a crash
		}
		if (Number.isSafeInteger(n) && n >= 1 && n <= count) lines[n - 1] = line;
	}
	if (lines.length !== count || lines.includes(/** @type {any} */ (undefined))) throw new Error('A sitting\u2019s record is missing operations');
	return lines;
}

/** Who did it, as the record names them. @param {import('./callers.js').Caller} caller */
export const actorOf = (caller) =>
	caller.kind === 'seat' ? { seat: caller.seat, incarnation: caller.incarnation, person: caller.person } : { caller: caller.kind };

/** The digest of operations as served: every line and its line feed. @param {string[]} lines */
export const digestOf = (lines) => sha256(lines.map((l) => `${l}\n`).join(''));

/** @param {string|Buffer} bytes */
export const sha256 = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

/**
 * The record with one more operation: the next `n`, in the generation it was accepted in, and the line storage appends.
 * @param {SittingRecord} rec - the table's current sitting, its lines in memory
 * @param {{ seq: number, op: string, generation: string, at: string, actor: Record<string, any>, type: string, target?: string, data: Record<string, any> }} entry
 * @returns {{ rec: SittingRecord, line: string }}
 */
export function append(rec, { seq, op, generation, at, actor, type, target, data }) {
	const n = rec.count + 1;
	const line = JSON.stringify({ n, seq, op, generation, at, actor, type, ...(target === undefined ? {} : { target }), data });
	const generations = rec.generations.map((g) => (g.id === generation ? { ...g, firstN: g.firstN ?? n, lastN: n } : g));
	return { rec: { ...rec, count: n, lines: [...(rec.lines ?? []), line], ops: new Map(opsOf(rec)).set(op, n), generations }, line };
}

/** A new generation (a Resume) starts empty. @param {SittingRecord} rec @param {string} generation @returns {SittingRecord} */
export const resumed = ({ seats: _seats, ...rec }, generation) => ({ ...rec, state: 'active', generations: [...rec.generations, { id: generation, firstN: null, lastN: null }] });

/**
 * Where each participation stands in the record: the last operation that names it, not counting its `target.left`, and
 * where it left. @param {string[]} lines
 */
function positions(lines) {
	/** @type {Map<string, { lastN?: number, leftN?: number }>} */
	const at = new Map();
	for (const line of lines) {
		const { n, type, target } = JSON.parse(line);
		if (typeof target !== 'string') continue;
		const p = at.get(target) ?? {};
		if (type === 'target.left') p.leftN = n;
		else p.lastN = n;
		at.set(target, p);
	}
	return at;
}

/**
 * The frozen record's header, which Pause and End answer in part and `GET …/record` serves whole.
 * @param {SittingRecord} rec
 * @param {{ op: string, room: string, sitting: string, generation: string, state: 'paused'|'ended', at: string, finalSeq: number, exportDigest: string, ruleset: { name: string, version: string }|null, targets: Iterable<import('./targets.js').Target> }} facts
 */
export function freezeHeader(rec, { op, room, sitting, generation, state, at, finalSeq, exportDigest, ruleset, targets }) {
	const lines = rec.lines ?? [];
	const where = positions(lines);
	return {
		op,
		room,
		sitting,
		generation,
		state,
		at,
		finalSeq,
		count: lines.length,
		digest: digestOf(lines),
		export: { digest: exportDigest },
		...(ruleset ? { ruleset } : {}),
		generations: rec.generations,
		targets: [...targets].map((t) => ({
			target: t.id,
			seat: t.seat,
			incarnation: t.incarnation,
			person: t.person,
			state: t.state,
			...(where.get(t.id)?.leftN === undefined ? {} : { leftN: where.get(t.id)?.leftN }),
			lastN: where.get(t.id)?.lastN ?? null,
			rev: t.rev,
			values: t.values
		}))
	};
}

/** What Pause and End answer: the header's first fields and nothing else, which a retry gets again. @param {Record<string, any>} header */
export const receiptOf = ({ op, room, sitting, generation, state, at, finalSeq, count, digest }) => ({ op, room, sitting, generation, state, at, finalSeq, count, digest });

/**
 * A part of the operations as served: from after `after`, at most `limit` of them (all by default).
 * @param {string[]} lines @param {unknown} after @param {unknown} limit
 */
export function operationsText(lines, after, limit) {
	const from = Number.isSafeInteger(Number(after)) && Number(after) > 0 ? Number(after) : 0;
	const count = Number.isSafeInteger(Number(limit)) && Number(limit) > 0 ? Number(limit) : lines.length;
	return lines.slice(from, from + count).map((l) => `${l}\n`).join('');
}
