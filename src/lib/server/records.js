/**
 * The lasting record of a sitting (design section 5a). A record is the sitting's operations as NDJSON lines, kept exactly
 * as they were accepted and served unchanged, so `digest` (SHA-256 over those bytes) needs no agreement on how to write JSON.
 * Storage appends each line to a file of the sitting's own (`appendRecord`), so a write costs one line, never the whole
 * record; the table's metadata keeps only the count, the generations and, once frozen, the header.
 * It is pure: the hub keeps the state, this module says what a line, a header and a digest are.
 */

import { createHash } from 'node:crypto';
import { fileDigest } from '../fileLimits.js';

/** What one sitting's record may hold: a sitting past it refuses further recorded operations. */
export const MAX_RECORD_OPS = 5000;
/** And what its lines may be in all (UTF-8 bytes): a paused room's export carries them, and an import must take it. */
export const MAX_RECORD_BYTES = 8_000_000;

/**
 * The reserve (design section 5a). A record is full for ordinary operations before it is full: the last operations and bytes are
 * kept for the ones that REDUCE access, so a full record never leaves something open that a site could have closed. For each
 * participation present: one final narrowing and one departure; for each seat (the host's cannot be removed): one removal; for
 * each item: one Hide and one removal. An ordinary operation is taken only while the record leaves the reserve of the table as
 * that operation leaves it, so one that adds a participation, a seat or an item is refused when its own reserve is not free.
 * A reduction is taken up to the caps, and each one it takes frees at least its own line of what the table still needs (a
 * participation narrowed has no narrowing left, see `narrowsTarget`), so at every moment the reductions still possible fit.
 *
 * Each line is held to the worst it can be: every field at the most its validator, or an import, lets in, and a field of any
 * characters at six bytes each (JSON writes a control character or a lone surrogate as `\u00XX`, and nothing longer).
 *   op: `writeOp`, 1 to 64 of any characters; seat: 64 of `A-Za-z0-9_-`, 128 in an import (`roomExport.js`); person: a
 *   ticket's, 1 to 128 of any; target: 1 to 128 of `A-Za-z0-9_-`; item: 1 to 128 of any; generation: the Portal's own, or
 *   128 of `A-Za-z0-9_-` an import names. `tests/server/records/reserve.test.js` holds each validator to these.
 */
export const FIELD_MAX = Object.freeze({ op: 64, seat: 128, person: 128, target: 128, item: 128, generation: 128 });
const SIX = '\u0001'; // JSON writes it as six bytes: the most one character can be
/** The longest line of each type a reduction can be, in UTF-8 bytes (no line feed). */
export const REDUCTION_LINE_MAX = (() => {
	const make = (/** @type {string} */ type, /** @type {boolean} */ target, /** @type {Record<string, any>} */ data) =>
		Buffer.byteLength(
			JSON.stringify({
				n: MAX_RECORD_OPS, seq: Number.MAX_SAFE_INTEGER, op: SIX.repeat(FIELD_MAX.op), generation: 'g'.repeat(FIELD_MAX.generation), at: '2000-01-01T00:00:00.000Z',
				actor: { seat: 's'.repeat(FIELD_MAX.seat), incarnation: Number.MAX_SAFE_INTEGER, person: SIX.repeat(FIELD_MAX.person) },
				type, ...(target ? { target: 't'.repeat(FIELD_MAX.target) } : {}), data
			})
		);
	const seat = 's'.repeat(FIELD_MAX.seat);
	const item = SIX.repeat(FIELD_MAX.item);
	return /** @type {Record<string, number>} */ ({
		'target.audience': make('target.audience', true, { audience: [seat], audienceVersion: Number.MAX_SAFE_INTEGER }),
		'target.left': make('target.left', true, {}),
		'seat.delete': make('seat.delete', false, { seat, incarnation: Number.MAX_SAFE_INTEGER }),
		'item.audience': make('item.audience', false, { item, audience: 'host', version: Number.MAX_SAFE_INTEGER }),
		'item.removed': make('item.removed', false, { item })
	});
})();
const L = REDUCTION_LINE_MAX;

/** What the reserve is for a table holding `participations` present participations, `seats` removable seats and `items` items. @param {{ participations: number, seats: number, items: number }} held */
export const reserveOf = ({ participations, seats, items }) => ({
	ops: 2 * participations + seats + 2 * items,
	bytes: participations * (L['target.audience'] + L['target.left']) + seats * L['seat.delete'] + items * (L['item.audience'] + L['item.removed'])
});

/**
 * What a table still has to reduce, in operations and bytes (each line at its worst): for each present participation its
 * departure and, unless its audience is already final, one narrowing; for each seat but the host's one removal; for each item
 * its removal and, unless it is host-only already, a Hide. A record has room for the table's reductions exactly when it has this
 * left under its caps: the import of a paused room and a Resume ask it (`reserveMissing`), and no reduction ever leaves less than
 * it needs, since each takes at most its own line of it. It is never more than `reserveOf`, which an ordinary operation leaves free.
 * @param {{ targets: Iterable<Shared & { state: string }>, seats: number, items: Iterable<{ audience: unknown }> }} held - `seats` the seats but the host's
 */
export function outstandingOf({ targets, seats, items }) {
	let ops = seats;
	let bytes = seats * L['seat.delete'];
	for (const t of targets) {
		if (t.state !== 'present') continue;
		ops += final(t) ? 1 : 2;
		bytes += L['target.left'] + (final(t) ? 0 : L['target.audience']);
	}
	for (const item of items) {
		ops += item.audience === 'host' ? 1 : 2;
		bytes += L['item.removed'] + (item.audience === 'host' ? 0 : L['item.audience']);
	}
	return { ops, bytes };
}

/** Whether a record, under its caps, has no room for what the table still has to reduce. @param {{ count: number, lines?: string[], bytes?: number }} rec @param {Parameters<typeof outstandingOf>[0]} held */
export function reserveMissing(rec, held) {
	const need = outstandingOf(held);
	return rec.count + need.ops > MAX_RECORD_OPS || bytesOf(/** @type {SittingRecord} */ (rec)) + need.bytes > MAX_RECORD_BYTES;
}

/**
 * Whether a restriction changes nothing: the participation's audience set to the final one it has, an item hidden that is host-only.
 * Past the ordinary budget it is answered as done, with the record reductions-only (`SittingRecord.reductionsOnly`).
 * @param {{ audience: unknown, seat?: string, incarnation?: number, inc?: Record<string, number> }} before @param {typeof before} after
 */
export const restrictsNothing = (before, after) => final(/** @type {Shared} */ (before)) && final(/** @type {Shared} */ (after)) && same(before.audience, after.audience);

/**
 * @typedef {{ seat: string, incarnation: number, audience: unknown, inc?: Record<string, number> }} Shared - a participation as
 *   far as who sees it: a list audience names seats, each at the incarnation in `inc` (any incarnation where `inc` has none)
 */
/** Whether a list audience lets in the participation's own seat at its own incarnation. @param {Shared} t */
const namesOwner = (t) => Array.isArray(t.audience) && t.audience.includes(t.seat) && (t.inc?.[t.seat] ?? t.incarnation) === t.incarnation;
/** The owner and the host and nobody else: the participation's seat at its incarnation alone. @param {Shared} t */
const ownerAlone = (t) => Array.isArray(t.audience) && t.audience.length === 1 && namesOwner(t) && t.inc?.[t.seat] === t.incarnation;
/** An audience in its final form: the owner and the host, or the host alone. @param {Shared} t */
const final = (t) => t.audience === 'host' || ownerAlone(t);
/**
 * Whether a change of a participation's audience is its final narrowing, which a full record still takes: it ends at the owner
 * and the host (only when the owner was in the audience before) or at the host alone, and the audience was not final before.
 * So it never lets anyone in, and a participation has at most one past the ordinary budget (a widening is ordinary), which
 * is what the reserve holds for. Anything else, a narrowing to some other list too, is ordinary.
 * @param {Shared} before @param {Shared} after - the same participation, its audience changed
 */
export const narrowsTarget = (before, after) => !final(before) && (after.audience === 'host' || (ownerAlone(after) && (before.audience === 'everyone' || namesOwner(before))));
/** Whether a change of an item's audience is a Hide: it ends at the host alone and did not start there. @param {{ audience: unknown }} before @param {{ audience: unknown }} after */
export const hidesItem = (before, after) => after.audience === 'host' && before.audience !== 'host';

/**
 * Whether a record takes one more line. An ordinary operation must leave the reserve of the table as it will be; a reduction
 * only the caps themselves, which stay the hard ceiling, and its own line's maximum, which the reserve counted it at.
 * @param {SittingRecord} rec @param {string} line @param {{ participations: number, seats: number, items: number }} held - the table after the operation
 * @param {string|null} reduction - the line type of a reduction, null for an ordinary operation
 */
export function takes(rec, line, held, reduction) {
	const size = Buffer.byteLength(line);
	const count = rec.count + 1;
	const bytes = bytesOf(rec) + size;
	if (count > MAX_RECORD_OPS || bytes > MAX_RECORD_BYTES) return false;
	if (reduction) return size <= (L[reduction] ?? 0);
	if (rec.reductionsOnly) return false;
	const reserve = reserveOf(held);
	return count + reserve.ops <= MAX_RECORD_OPS && bytes + reserve.bytes <= MAX_RECORD_BYTES;
}

/**
 * @typedef {Object} SittingRecord
 * @property {'active'|'paused'|'ended'|'acknowledged'} state
 * @property {number} count - the operations it holds
 * @property {boolean} [reductionsOnly] - set once the record has refused an operation as full, for the rest of the sitting: it then takes
 *   reductions only, whatever has been freed since, so a delayed Show can never undo a restriction the record could not hold. Kept with the
 *   record, carried in a paused export, cleared by a new sitting
 * @property {string[]} [lines] - in memory: each operation as JSON, with no line feed; `lines[n - 1]` is operation n. Held for
 *   the table's current sitting; another sitting's are read from storage when asked for
 * @property {{ id: string, firstN: number|null, lastN: number|null }[]} generations - every generation of the sitting, in order
 * @property {Record<string, any>|null} header - what the last Pause or the End answered; null until one
 * @property {number} [bytes] - the UTF-8 bytes of its lines (`MAX_RECORD_BYTES`), kept with the count; made from the lines when missing
 * @property {Map<string, number>} [ops] - in memory: each recorded operation id and its `n`, built from the lines when first asked (`opsOf`), never stored: a retry of any of them is answered from its line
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
 * The answer to a recorded operation, made from its line (and, for a move, the lines before it) and nothing else: the
 * answer when it is accepted and on every retry, before and after a restart or an import, so no answer is kept elsewhere.
 * @param {string[]} lines - the sitting's lines, `lines[n - 1]` the operation's @param {number} n @returns {Record<string, any>}
 */
export function answerOf(lines, n) {
	const { type, target, data: d } = JSON.parse(lines[n - 1]);
	switch (type) {
		case 'seat.put':
			return { ok: true, seat: d.seat, incarnation: d.incarnation };
		case 'seat.delete':
			return { ok: true, seat: d.seat };
		case 'item.put':
			return { ok: true, id: d.item, version: 1 };
		case 'item.audience':
		case 'item.update':
			return { ok: true, id: d.item, version: d.version };
		case 'item.removed':
			return { ok: true, id: d.item };
		case 'gift.give':
			return { ok: true, gift: d.gift, target };
		case 'target.put':
			return { ok: true, target, rev: 1, audienceVersion: 1, ...(d.predecessor === undefined ? {} : { values: d.result, predecessor: d.predecessor }) };
		case 'target.move':
			// A move changes no value and its line carries no `rev`: it is the one the last line before it that set one set.
			return { ok: true, target, rev: lastSet(lines, n, target, 'rev'), audienceVersion: d.audienceVersion };
		case 'target.audience':
			return { ok: true, target, audienceVersion: d.audienceVersion };
		case 'target.left':
			return { ok: true, target, state: 'left' };
		case 'values.correct':
			return { ok: true, target, rev: d.rev, values: d.result };
		case 'action':
			return { ok: true, target, rev: d.rev, values: d.result, rolls: d.rolls };
		default:
			throw new Error(`No answer is made from a ${type} line`);
	}
}

/** What the last line before `n` that names `target` and sets `field` set it to; 1 (its registration's) when none did. @param {string[]} lines @param {number} n @param {string} target @param {'rev'} field */
function lastSet(lines, n, target, field) {
	for (let i = n - 2; i >= 0; i--) {
		const before = JSON.parse(lines[i]);
		if (before.target === target && before.data?.[field] !== undefined) return before.data[field];
	}
	return 1;
}

/** JSON with each object's keys in order, so two values that hold the same are the same text. @param {unknown} v */
const canonical = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
/** @param {unknown} a @param {unknown} b */
const same = (a, b) => canonical(a) === canonical(b);
/** An audience as asked against one as recorded (a list is recorded without repeats). @param {unknown} asked @param {unknown} held */
const sameAudience = (asked, held) => same(Array.isArray(asked) ? [...new Set(asked)] : asked, held);

/** The line types each command's operation is recorded as. */
const RECORDED_AS = /** @type {Record<string, string[]>} */ ({
	'seat.put': ['seat.put'],
	'seat.delete': ['seat.delete'],
	put: ['item.put'],
	audience: ['item.audience'],
	update: ['item.update'],
	delete: ['item.removed'],
	'gift.give': ['gift.give'],
	'target.put': ['target.put', 'target.move'],
	'target.delete': ['target.left'],
	'target.audience': ['target.audience'],
	'target.correct': ['values.correct'],
	'target.action': ['action']
});

/**
 * Whether a command asks for what a recorded operation's line holds: the retry of an operation whose own digest is no longer
 * remembered (`writeOp`) is answered from its line only when this holds, and refused otherwise. It compares what the line
 * keeps of the command; what a line never holds (an item's `data`, a participation's copy and basics) cannot be compared.
 * @param {string} line @param {string} kind - the kind `writeOp` was given @param {Record<string, any>} p - the command
 */
export function asks(line, kind, p) {
	const { type, generation, target, data: d } = JSON.parse(line);
	if (generation !== p.generation || !RECORDED_AS[kind]?.includes(type)) return false;
	switch (type) {
		case 'seat.put':
			return d.seat === p.seat && (p.name === undefined || (typeof p.name === 'string' && p.name.trim() === d.name));
		case 'seat.delete':
			return d.seat === p.seat;
		case 'item.put':
			return d.item === p.item?.id && d.type === p.item?.type && sameAudience(p.item?.audience, d.audience);
		case 'item.audience':
			// A Hide applies whatever version it names: only a Show's version is the one before the line's.
			return d.item === p.id && sameAudience(p.audience, d.audience) && (p.audience === 'host' || p.version + 1 === d.version);
		case 'item.update':
			return d.item === p.id && p.version + 1 === d.version;
		case 'item.removed':
			return d.item === p.id;
		case 'gift.give':
			return d.gift === p.gift && target === p.target;
		case 'target.put':
		case 'target.move': {
			const held = target === p.target && d.seat === p.seat && d.incarnation === p.incarnation && (p.person === undefined || d.person === p.person);
			if (type === 'target.move') return held && [p.values, p.sheet, p.basics, p.audience, p.predecessor].every((x) => x === undefined);
			return held && (p.predecessor === undefined ? d.predecessor === undefined && same(p.values ?? {}, d.result) : d.predecessor === p.predecessor);
		}
		case 'target.left':
			return target === p.target;
		case 'target.audience':
			return target === p.target && sameAudience(p.audience, d.audience) && p.expect + 1 === d.audienceVersion;
		case 'values.correct':
			return target === p.target && d.expect === p.expect && same(p.set, d.set);
		case 'action':
			return target === p.target && d.action === p.action && same(p.ref, d.ref) && same(p.input ?? {}, d.input);
		default:
			return false;
	}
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
export const sha256 = (bytes) => fileDigest(createHash('sha256').update(bytes).digest('hex'));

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
	const bytes = bytesOf(rec) + Buffer.byteLength(line);
	return { rec: { ...rec, count: n, bytes, lines: [...(rec.lines ?? []), line], ops: new Map(opsOf(rec)).set(op, n), generations }, line };
}

/** The UTF-8 bytes of a record's lines. @param {SittingRecord} rec */
export const bytesOf = (rec) => rec.bytes ?? (rec.lines ?? []).reduce((n, l) => n + Buffer.byteLength(l), 0);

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

/** Whether `v` is absent or a whole number of `min` or more, as a number or as the digits of an address. @param {unknown} v @param {number} min */
const wholeOr = (v, min) => v === undefined || (/^\d+$/.test(String(v)) && Number.isSafeInteger(Number(v)) && Number(v) >= min);

/** Why `after` and `limit` are refused, or null: `after` is a whole number of 0 or more, `limit` of 1 or more. @param {unknown} after @param {unknown} limit */
export const operationsRefusal = (after, limit) =>
	wholeOr(after, 0) && wholeOr(limit, 1) ? null : 'after is a whole number of 0 or more; limit is a whole number of 1 or more.';

/**
 * A part of the operations as served: from after `after`, at most `limit` of them (all when absent). Both are checked first (`operationsRefusal`).
 * @param {string[]} lines @param {unknown} after @param {unknown} limit
 */
export function operationsText(lines, after, limit) {
	const from = after === undefined ? 0 : Number(after);
	const count = limit === undefined ? lines.length : Number(limit);
	return lines.slice(from, from + count).map((l) => `${l}\n`).join('');
}
