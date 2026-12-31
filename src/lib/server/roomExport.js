/**
 * The room export (design section 4 and 5a): a frozen sitting's room as one JSON document, to keep or to resume on
 * another Portal. It holds the seats, participations, the sitting's gift list, items, files, the board and its fog and, for a
 * pause, the sitting's record so far. The Portal does not draw the board, so its picture is the host's last snapshot with the commands after
 * it, and who owns which element; nothing before that snapshot. It holds no chat, private message or private roll, and
 * no secret: an imported seat gets a new one. `readExport` is the one place an imported document is checked: anything it
 * passes the hub can hold.
 */

import { MAX_ITEMS, MAX_ITEM_IDS } from './items.js';
import { MAX_TABLE_COPY_BYTES, MAX_TARGETS, tableCopyBytes, valuesOk } from './targets.js';
import { readGifts } from './gifts.js';
import { megabytes } from '../fileLimits.js';
import { MAX_FILES, MAX_FILE_BYTES, MAX_TABLE_FILE_BYTES, isPicture, itemFiles, protectedFiles } from './files.js';
import { namedFiles } from './pictures.js';
import { targetFiles } from './targets.js';
import { MAX_RECORD_BYTES, MAX_RECORD_OPS, sha256 } from './records.js';
import { FIRST_SCENE, firstScenes, MAX_SCENE_NOTES, MAX_SCENES } from './scenes.js';

export const FORMAT = 'dimm-city-portal-room/1';
/** Every seat id a table has had (its `epochs`) and every generation of a sitting: the hub takes no more, an import no more. */
export const MAX_SEAT_IDS = 1000;
export const MAX_GENERATIONS = 1000;
/** What the fog may cost (its JSON, a comma each): the hub refuses a fog change past it. */
export const MAX_FOG_JSON = 1_000_000;

/**
 * The most each part of a room export can be, in UTF-8 bytes, from the limits the hub holds a table to while it is played.
 * Each is checked by `tests/server/storage/exportLimit.test.js` against a part built at its limits:
 *   - a file's entry beside its base64 (id, type, sha256, the keys and up to 4 bytes of padding);
 *   - a participation without its copy and basics (ids, the person, an audience of every seat, 32 values), whose copy and
 *     basics are `MAX_TABLE_COPY_BYTES` for the whole table;
 *   - an item (its `data` is at most 10 000 characters of JSON, 3 bytes each, beside its ids, audiences and files) and the
 *     id of a deleted one;
 *   - a line of the record is JSON inside a JSON string: each byte is written at most twice, with its quotes and a comma;
 *   - the board: its elements and commands cost their JSON's bytes against `maxLogBytes` and a charge for each node, and an
 *     owner entry ([id, seat, live]) is at most 1.25 times what the id it names was charged, so all of it is at most
 *     2.25 times `maxLogBytes`; the tokens, a seat id and an element id for each seat;
 *   - the scenes set aside, which cost together what one board may (their fog included), each with its tokens and their seats;
 *     and the notes of every scene, up to `MAX_SCENE_NOTES` characters, JSON writing each as six bytes at most, beside its key;
 *   - everything else: seats, their incarnations, generations, the pause, the names of the parts.
 */
export const EXPORT_BOUNDS = {
	fileEntry: 512,
	targetRest: 16_384,
	item: 96_000,
	goneItem: 800,
	generation: 160,
	seat: 512,
	seatId: 96,
	token: 1000,
	fixed: 16_384
};

/**
 * What an import may be as sent: the most a room export of this Portal can be (the sum of `EXPORT_BOUNDS` at the table's
 * limits), so a room this Portal exported is always taken back. The board's part follows `maxLogBytes`, the hub's option.
 * @param {number} maxLogBytes
 */
export function importLimit(maxLogBytes) {
	const b = EXPORT_BOUNDS;
	const files = Math.ceil((MAX_TABLE_FILE_BYTES * 4) / 3) + MAX_FILES * b.fileEntry;
	const targets = MAX_TABLE_COPY_BYTES + MAX_TARGETS * b.targetRest;
	const items = MAX_ITEMS * b.item + MAX_ITEM_IDS * b.goneItem;
	const record = 2 * MAX_RECORD_BYTES + 3 * MAX_RECORD_OPS + MAX_GENERATIONS * b.generation;
	const board = Math.ceil(2.25 * maxLogBytes) + 65 * b.token;
	const scenes = Math.ceil(2.25 * maxLogBytes) + MAX_SCENES * (65 * (b.token + b.seatId) + 6 * MAX_SCENE_NOTES + 32);
	const rest = MAX_FOG_JSON + 65 * b.seat + MAX_SEAT_IDS * b.seatId + b.fixed;
	return files + targets + items + record + board + scenes + rest;
}
const ID = /^[A-Za-z0-9_-]{1,128}$/;

/** @param {unknown} v */
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @param {number} min */
const whole = (v, min) => Number.isSafeInteger(v) && /** @type {number} */ (v) >= min;
/** The `n` an operation's line says it is. @param {string} line */
function numberOf(line) {
	try {
		return JSON.parse(line)?.n;
	} catch {
		return null;
	}
}
/**
 * The latest incarnation a seat id has reached at the table: the seat's own while it is seated, else the last it held (`epochs`);
 * undefined for an id the table never had. Nothing the hub writes names a later one, and the id's next holder gets a later one.
 * @param {string} id @param {Map<string, any>} seats @param {Map<string, number>} epochs
 */
const reached = (id, seats, epochs) => seats.get(id)?.incarnation ?? epochs.get(id);
/**
 * Whether `value` is an audience the hub could hold, as the hub itself leaves it: every seat a list names comes with the
 * incarnation it had (`inc`; the hub reads a seat without one as any incarnation), at most the latest its id has reached, so a
 * later holder of the id is no member. A seat taken away stays in the audiences that named it. The host is never in a list.
 * @param {unknown} value @param {unknown} inc @param {Map<string, any>} seats @param {Map<string, number>} epochs
 */
function audienceOk(value, inc, seats, epochs) {
	if (value === 'everyone' || value === 'host') return true;
	if (!Array.isArray(value) || value.length < 1 || value.length > 64 || new Set(value).size !== value.length || !plain(inc)) return false;
	const at = /** @type {Record<string, unknown>} */ (inc);
	return value.every((id) => typeof id === 'string' && ID.test(id) && !seats.get(id)?.host && whole(at[id], 1) && /** @type {number} */ (at[id]) <= (reached(id, seats, epochs) ?? 0));
}
/** Whether a board's elements, owners, tokens and commands are what the hub could hold. @param {Record<string, any>} b */
const boardOk = (b) =>
	b.elements.every((/** @type {any} */ e) => plain(e) && typeof e.id === 'string') &&
	b.owners.every((/** @type {any} */ o) => Array.isArray(o) && typeof o[0] === 'string' && typeof o[1] === 'string' && typeof o[2] === 'boolean') &&
	Object.values(b.tokens).every((t) => typeof t === 'string') &&
	b.commands.every((/** @type {any} */ c) => plain(c) && typeof c.playerId === 'string' && typeof c.clientId === 'string' && whole(c.seq, 1));
/** @param {unknown} v @param {number} max */
const list = (v, max) => Array.isArray(v) && v.length <= max;

/**
 * The document as text. The same facts give the same bytes, so the digest of what is served pairs with the record's header.
 * @param {Record<string, any>} doc
 */
export const exportText = (doc) => JSON.stringify({ format: FORMAT, ...doc });

/**
 * Check an imported document. Returns the document with its files decoded, or the first thing wrong with it.
 * @param {unknown} doc
 * @returns {{ error: string } | { doc: Record<string, any>, files: Map<string, { type: string, bytes: Buffer }> }}
 */
export function readExport(doc) {
	const no = (/** @type {string} */ why) => ({ error: `That is not a room export: ${why}.` });
	if (!plain(doc)) return no('it is not an object');
	const d = /** @type {Record<string, any>} */ (doc);
	if (d.format !== FORMAT) return no('its format is not this Portal\u2019s');
	if (!['paused', 'ended'].includes(d.state)) return no('its state is paused or ended');
	if (![d.sitting, d.generation].every((x) => typeof x === 'string' && ID.test(x))) return no('it names no sitting and generation');
	if (!whole(d.seq, 0)) return no('it has no sequence');
	if (d.ruleset !== null && !(plain(d.ruleset) && typeof d.ruleset.name === 'string' && typeof d.ruleset.version === 'string')) return no('its rule set is a name and a version');

	if (!list(d.seats, 65) || d.seats.length < 1) return no('its seats');
	/** @type {Map<string, any>} */
	const seats = new Map();
	for (const s of d.seats) {
		if (!plain(s) || typeof s.id !== 'string' || !ID.test(s.id) || seats.has(s.id) || !whole(s.incarnation, 1) || typeof s.name !== 'string' || s.name.length < 1 || s.name.length > 60 || typeof s.host !== 'boolean') return no('a seat');
		seats.set(s.id, s);
	}
	if ([...seats.values()].filter((s) => s.host).length !== 1 || !seats.get('host')?.host) return no('it needs exactly the host seat');
	if (!list(d.epochs, MAX_SEAT_IDS) || d.epochs.some((e) => !Array.isArray(e) || typeof e[0] !== 'string' || !whole(e[1], 1))) return no('its seat incarnations');
	const epochs = new Map(d.epochs);

	if (!list(d.items, MAX_ITEMS) || !list(d.itemsGone, 1000) || d.itemsGone.some((/** @type {unknown} */ id) => typeof id !== 'string')) return no('its items');
	for (const i of d.items) {
		if (!plain(i) || typeof i.id !== 'string' || !ID.test(i.id) || typeof i.type !== 'string' || !whole(i.version, 1) || !audienceOk(i.audience, i.inc, seats, epochs)) return no('an item');
		if (i.files !== undefined && !(list(i.files, 16) && i.files.every((/** @type {unknown} */ f) => typeof f === 'string'))) return no('an item\u2019s files');
	}
	if (!list(d.targets, MAX_TARGETS)) return no('its participations');
	if (d.targets.some((/** @type {unknown} */ t) => !plain(t))) return no('a participation');
	if (d.gifts !== null && !readGifts(d.gifts)) return no('its gift list');
	if (tableCopyBytes(d.targets, d.gifts) > MAX_TABLE_COPY_BYTES) return no(`its sheets, basics and gift list are more than ${MAX_TABLE_COPY_BYTES} bytes`);
	for (const t of d.targets) {
		if (!plain(t) || typeof t.id !== 'string' || !ID.test(t.id) || typeof t.seat !== 'string' || seats.get(t.seat)?.host || !whole(t.incarnation, 1) || t.incarnation > (reached(t.seat, seats, epochs) ?? 0) || !['present', 'left'].includes(t.state)) return no('a participation');
		if (!whole(t.rev, 1) || !whole(t.audienceVersion, 1) || !valuesOk(t.values, null) || !plain(t.basics) || !audienceOk(t.audience, t.inc, seats, epochs) || (t.person !== null && typeof t.person !== 'string')) return no('a participation');
		if (t.sheet !== null && !(plain(t.sheet) && Array.isArray(t.sheet.files))) return no('a participation\u2019s sheet');
	}

	/** @type {Map<string, { type: string, bytes: Buffer }>} */
	const files = new Map();
	if (!list(d.files, MAX_FILES)) return no('its files');
	for (const f of d.files) {
		const bytes = plain(f) && typeof f.data === 'string' ? Buffer.from(f.data, 'base64') : null;
		if (!bytes || typeof f.id !== 'string' || !ID.test(f.id) || files.has(f.id) || bytes.length > MAX_FILE_BYTES || !isPicture(f.type, bytes) || f.sha256 !== sha256(bytes)) return no('a file, or its sha256');
		files.set(f.id, { type: f.type, bytes });
	}
	if ([...files.values()].reduce((n, f) => n + f.bytes.length, 0) > MAX_TABLE_FILE_BYTES) return no(`its files are more than ${megabytes(MAX_TABLE_FILE_BYTES)}`);
	if ([...d.items.map(itemFiles), ...d.targets.map(targetFiles)].flat().some((f) => !files.has(f))) return no('it names a file it does not hold');
	const b = d.board;
	if (!plain(b) || !whole(b.uptoId, 0) || !whole(b.ownersUptoId, 0) || !Array.isArray(b.elements) || !plain(b.tokens) || !Array.isArray(b.owners) || !Array.isArray(b.commands)) return no('its board');
	if (!boardOk(b)) return no('its board');
	if (b.commands.some((/** @type {any} */ c, /** @type {number} */ i) => c.id !== b.uptoId + i + 1)) return no('its board\u2019s commands');
	// An export made before tables kept scenes has the one board.
	d.scenes ??= firstScenes();
	d.sceneId ??= FIRST_SCENE;
	if (!list(d.scenes, MAX_SCENES) || new Set(d.scenes.map((/** @type {any} */ s) => s?.id)).size !== d.scenes.length) return no('its scenes');
	for (const s of d.scenes) {
		if (!plain(s) || typeof s.id !== 'string' || !ID.test(s.id) || typeof s.name !== 'string' || s.name.length < 1 || s.name.length > 60) return no('a scene');
		// In an export a scene's notes are optional: absent means none, else a string of at most the maximum.
		s.notes ??= '';
		if (typeof s.notes !== 'string' || s.notes.length > MAX_SCENE_NOTES) return no('a scene\u2019s notes');
		if (s.board === null) continue;
		if (s.id === d.sceneId || !plain(s.board) || ![s.board.elements, s.board.owners, s.board.commands, s.board.fog].every(Array.isArray) || !plain(s.board.tokens) || !plain(s.board.seats)) return no('a scene');
		if (!boardOk(s.board) || s.board.fog.some((/** @type {unknown} */ f) => !plain(f))) return no('a scene');
	}
	if (!d.scenes.some((/** @type {any} */ s) => s.id === d.sceneId)) return no('its scenes');
	// The board's files and the protected files are disjoint: a board that names a file an item or a participation names is refused.
	const boards = [b, ...d.scenes.flatMap((/** @type {any} */ s) => s.board ?? [])];
	const onBoard = namedFiles(boards.map((one) => [one.elements, one.commands]), new Set());
	if ([...protectedFiles(d.items, d.targets)].some((f) => onBoard.has(f))) return no('its board names a file an item or a participation names');
	if (!Array.isArray(d.fog) || d.fog.some((/** @type {unknown} */ f) => !plain(f))) return no('its fog');

	if (d.state === 'paused') {
		const r = d.record;
		if (!plain(d.pause) || typeof d.pause.op !== 'string' || typeof d.pause.at !== 'string') return no('a paused room names the operation that paused it');
		if (!plain(r) || !list(r.lines, MAX_RECORD_OPS) || !list(r.generations, MAX_GENERATIONS)) return no('a paused room carries its record');
		if (r.lines.some((/** @type {unknown} */ l, /** @type {number} */ i) => typeof l !== 'string' || /[\n\r]/.test(l) || numberOf(l) !== i + 1)) return no('its record\u2019s operations are not one line each, numbered from 1');
		if (r.lines.reduce((/** @type {number} */ n, /** @type {string} */ l) => n + Buffer.byteLength(l), 0) > MAX_RECORD_BYTES) return no('its record is more than the bytes a sitting may hold');
		if (r.generations.some((/** @type {any} */ g) => !plain(g) || typeof g.id !== 'string')) return no('its record\u2019s generations');
		if (r.reductionsOnly !== undefined && r.reductionsOnly !== true) return no('its record\u2019s reductions-only mark');
	}
	return { doc: d, files };
}
