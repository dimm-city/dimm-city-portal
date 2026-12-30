/**
 * Participations (targets): one character taking part at the table, played from one incarnation of one seat.
 * A participation carries its tracked values (numbers, with a revision), `basics` every seat sees and its `sheet`, the one
 * sheet play changes (values by actions and corrections, `sheet.data` by a gift, `gifts.js`). One audience covers the sheet and
 * the values. Who may see what is decided here and nowhere else: `targetFor` is the one way a participation leaves the hub.
 * The hub never reads `sheet.data`.
 */

import { CODES } from './codes.js';
import { cleanAudience, incarnationsOf, maySee } from './items.js';
import { MAX_NAME_LENGTH } from './limits.js';
import { EMBEDDED, embeddedPicture } from './pictures.js';
import { cleanName, jsonBytes } from './values.js';

export const MAX_TARGETS = 200;
/** What a sheet's JSON may be, as sent: its `data` is the rule set's, so the limit is the Portal's. */
export const MAX_SHEET_JSON = 100000;
export const MAX_BASICS_JSON = 2000;
/**
 * The sheets and basics of every participation a table has held in a sitting, left ones and returns included, and the sitting's
 * gift list, as an export writes them (UTF-8 bytes of their JSON): a registration, a gift list or a Give past it is refused, so
 * the table always exports to something an import takes (`roomExport.js`, `importLimit`). A return holds its predecessor's
 * sheet and counts it again, since the export writes it again.
 */
export const MAX_TABLE_COPY_BYTES = 20_000_000;
const MAX_VALUES = 32;
const MAX_FILES = 64;
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const VALUE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const MAX_PERSON_LENGTH = 128;

/**
 * @typedef {Object} Target
 * @property {string} id
 * @property {string} seat - the seat it is played from
 * @property {number} incarnation - that seat's incarnation: a replacement holder cannot act for it
 * @property {string|null} person - the site's opaque id of the person; when set, only a holder who is them acts for it (their ticket, or the seat's invite link while it stands for them: `socketPerson`, seats.js)
 * @property {'present'|'left'} state
 * @property {'everyone'|'host'|string[]} audience - who sees the sheet and the tracked values; the host always does
 * @property {Record<string, number>} [inc] - the incarnation of each seat a list audience names
 * @property {Record<string, any>} basics - what every seat sees
 * @property {Record<string, number>} values - the tracked values
 * @property {number} rev - up by one with every accepted change to `values`; 1 at registration
 * @property {number} audienceVersion - up by one with every accepted change of `audience`; 1 at registration. A change of
 *   audience must name it (`expect`), so a delayed Show can never undo a later Hide; `rev` and this never move each other
 * @property {{ type: string, revision: number|string, files: string[], data: unknown }|null} sheet - the one sheet: its `data` changes only by a gift
 * @property {string} [predecessor] - the left participation this one took its sheet and values from
 * @property {string} [followedBy] - set on a left participation once another has followed it
 */

/**
 * @typedef {{ id: string, host: boolean, incarnation?: number, person?: string|null, staff?: boolean }} Viewer - a seat, as the person its
 *   ticket named; `staff` is a site or an operator reading over the API, who is no seat and still sees a participation that has left
 */

/**
 * Whether a viewer may read a participation's sheet and tracked values: the host, and the seats of its audience. The
 * owner's seat counts as the owner only when it is held by the participation's person (where one is named): another
 * person handed the same seat reads the basics, unless the audience is everyone.
 * @param {Viewer} viewer
 * @param {Target} target
 */
export function mayRead(viewer, target) {
	if (viewer.host) return true;
	if (!maySee(viewer, target)) return false;
	const otherPerson = viewer.id === target.seat && target.person !== null && (viewer.person ?? null) !== target.person;
	return target.audience === 'everyone' || !otherPerson;
}

/**
 * A participation as a viewer is sent it. The host seat sees all of it. A viewer who may read it (`mayRead`) sees the sheet
 * and the totals, and whether it is its owner (`mine`); every other seat sees `basics` only. A participation that has left is
 * nothing to any seat, the host's included (null: the hub keeps its sheet for a return, the record and the export); only a
 * site or an operator over the API (`staff`) is sent it, as the host seat is.
 * @param {Viewer} viewer
 * @param {Target|null|undefined} target
 */
export function targetFor(viewer, target) {
	if (!target) return null;
	if (target.state === 'left' && !viewer.staff) return null;
	const basics = { id: target.id, basics: target.basics };
	if (viewer.host) {
		const { inc: _inc, followedBy: _followed, person: _person, ...whole } = target;
		return whole;
	}
	if (!mayRead(viewer, target)) return basics;
	return { ...basics, state: target.state, values: target.values, rev: target.rev, sheet: target.sheet, mine: holds(viewer, target) };
}

/** Whether a viewer is the seat (at its incarnation, and the person where one is named) that plays a participation: its owner. @param {Viewer} viewer @param {Target} target */
const holds = (viewer, target) => viewer.id === target.seat && viewer.incarnation === target.incarnation && (target.person === null || (viewer.person ?? null) === target.person);

/** The files a participation's basics name: a value written `file:<id>`. Every seat sees the basics. @param {Record<string, any>} basics */
export const basicsFiles = (basics) =>
	Object.values(basics ?? {})
		.filter((v) => typeof v === 'string' && v.startsWith('file:'))
		.map((v) => v.slice(5));

/** Every file a participation names: its sheet's and its basics'. @param {Target} target */
export const targetFiles = (target) => [...(target.sheet?.files ?? []), ...basicsFiles(target.basics)];

/** The same participation with new values and the next revision. An action will change values through this too. @param {Target} target @param {Record<string, number>} values */
export const withValues = (target, values) => ({ ...target, values, rev: target.rev + 1 });

/** What a participation's sheet and basics, and a gift list, are as an export writes them, kept for each object (a changed sheet is a new object). */
const copySizes = new WeakMap();
/** @param {unknown} v */
const sizeOf = (v) => {
	if (v === null || typeof v !== 'object') return Buffer.byteLength(JSON.stringify(v ?? null));
	let n = copySizes.get(v);
	if (n === undefined) copySizes.set(v, (n = Buffer.byteLength(JSON.stringify(v))));
	return n;
};
/** The UTF-8 bytes of a participation's sheet and basics as exported (`MAX_TABLE_COPY_BYTES`). @param {{ sheet: unknown, basics: unknown }} t */
export const copyBytes = (t) => sizeOf(t.sheet) + sizeOf(t.basics);
/** The refusal of a change that would take the table's sheets, basics and gift list past their budget. */
export const full = { error: `The table's sheets, basics and gift list may be ${MAX_TABLE_COPY_BYTES} bytes in all.`, status: 413, code: CODES.copyBudgetFull };

/** What a table's participations and gift list count against `MAX_TABLE_COPY_BYTES`. @param {Iterable<{ sheet: unknown, basics: unknown }>} targets @param {unknown[]|null|undefined} gifts */
export const tableCopyBytes = (targets, gifts) => [...targets].reduce((n, t) => n + copyBytes(t), gifts ? sizeOf(gifts) : 0);

/** @param {unknown} v */
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
/** @param {unknown} v */
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
/** @param {unknown} v @param {number} max */
const jsonOk = (v, max, countNodes) => countNodes(v, 64) >= 0 && jsonBytes(v) <= max;

/** @param {unknown} values @param {Set<string>|null} known - the names allowed; null: any valid name */
export function valuesOk(values, known) {
	if (!plain(values)) return false;
	const names = Object.keys(/** @type {object} */ (values));
	return names.length <= MAX_VALUES && names.every((n) => (known ? known.has(n) : VALUE_NAME.test(n)) && finite(/** @type {any} */ (values)[n]));
}

/** @param {any} sheet */
function sheetOk(sheet, countNodes) {
	return (
		plain(sheet) &&
		typeof sheet.type === 'string' && sheet.type.length >= 1 && sheet.type.length <= 64 &&
		(finite(sheet.revision) || (typeof sheet.revision === 'string' && sheet.revision.length <= 64)) &&
		Array.isArray(sheet.files) && sheet.files.length <= MAX_FILES && sheet.files.every((f) => typeof f === 'string' && f.length >= 1 && f.length <= 128) &&
		jsonOk(sheet, MAX_SHEET_JSON, countNodes)
	);
}

const bad = (error) => ({ error, status: 400 });
const conflict = (error, more = {}) => ({ error, status: 409, ...more });

/**
 * What the people of a table write of a character by hand: a text for each of the rule set's `basics` (the first is its name) and a
 * number for each of its `values`, 0 where none is given. @param {any} view - the rule set's participation view @param {Record<string, any>} p
 * @returns {{ basics: Record<string, string>, values: Record<string, number> } | { error: string, status: number, field?: string }}
 */
export function writtenOf(view, p) {
	if (!view?.basics?.length) return conflict('This table\u2019s rule set has no characters.');
	/** @type {Record<string, string>} */
	const basics = {};
	for (const [i, { field, label }] of view.basics.entries()) {
		const given = p.basics?.[field] ?? '';
		const text = cleanName(given);
		if (text) basics[field] = text;
		else if (i === 0 || given !== '') return { ...bad(String(given).trim() ? `${label}: ${MAX_NAME_LENGTH} characters at most.` : `Enter a ${label.toLowerCase()}.`), field: `basics.${field}` };
	}
	const values = Object.fromEntries((view.values ?? []).map((/** @type {{ field: string }} */ v) => [v.field, p.values?.[v.field] ?? 0]));
	return valuesOk(values, null) ? { basics, values } : bad('A character\u2019s values are numbers.');
}

/**
 * Decide a participation operation against the table as it stands. Changes nothing.
 * @param {{ targets: Map<string, Target>, players: Map<string, any>, files: Map<string, unknown>, gifts?: unknown[]|null }} session
 * @param {'put'|'delete'|'audience'|'correct'} kind
 * @param {Record<string, any>} p - the operation: `target` is the id
 * @param {(value: unknown, depth: number) => number} countNodes
 * @returns {{ error: string, status: number, [k: string]: any } | { before: Target|null, after: Target, also?: Target, answer: Record<string, any> }}
 */
export function decideTarget(session, kind, p, countNodes) {
	const { targets, players } = session;
	const id = p.target;
	if (typeof id !== 'string' || !ID_PATTERN.test(id)) return bad('A participation needs an id of 1 to 128 letters, digits, - or _.');
	const before = targets.get(id) ?? null;

	if (kind === 'put') {
		const { seat, incarnation, person, audience, basics, values, sheet, predecessor } = p;
		if (typeof seat !== 'string' || !Number.isSafeInteger(incarnation)) return bad('A participation names its seat and the seat\u2019s incarnation.');
		if (person !== undefined && (typeof person !== 'string' || person.length < 1 || person.length > MAX_PERSON_LENGTH)) return bad('A person is an id of 1 to 128 characters.');
		const holder = players.get(seat);
		if (!holder || holder.incarnation !== incarnation) return conflict('That seat is not at the table at that incarnation.');
		if (holder.host) return bad('A participation is played from a player seat, not the host\u2019s.');
		const taken = values !== undefined || sheet !== undefined || basics !== undefined;
		const clean = audience === undefined ? [seat] : cleanAudience(audience, players);
		if (!clean) return bad('That is not an audience.');
		const inc = incarnationsOf(clean, players);
		const audienceFields = { audience: clean, ...(inc ? { inc } : {}) };

		if (before) {
			if (before.state === 'left') return conflict('That participation has left; its id cannot be used again.');
			// Its audience is changed by the PATCH alone, which names the audience version it was made against.
			if (taken || audience !== undefined) return conflict('That participation is registered: its starting values, sheet, basics and audience are taken only when the id is new; its audience is changed with PATCH.');
			if (predecessor !== undefined) return bad('Only a new participation may name a predecessor.');
			// A list audience that names the seat it is played from follows it to the new seat or incarnation, nothing else of
			// it changes; that is a change of audience, so its version moves and a change made against the old one is refused.
			const follows = (before.seat !== seat || before.incarnation !== incarnation) && Array.isArray(before.audience) && before.audience.includes(before.seat);
			const moved = follows ? [...new Set(/** @type {string[]} */ (before.audience).map((s) => (s === before.seat ? seat : s)))] : before.audience;
			const { inc: _i, ...rest } = before;
			const inc = follows ? { ...Object.fromEntries(Object.entries(before.inc ?? {}).filter(([s]) => s !== before.seat)), [seat]: incarnation } : before.inc;
			const after = { ...rest, audience: moved, ...(inc ? { inc } : {}), audienceVersion: before.audienceVersion + (follows ? 1 : 0), seat, incarnation, person: person ?? before.person };
			return { before, after, answer: { ok: true, target: id, rev: after.rev, audienceVersion: after.audienceVersion } };
		}

		if (targets.size >= MAX_TARGETS) return conflict('The table has as many participations as it can hold.');
		/** Refused, 413, when the table's sheets would pass their budget. @param {Target} t */
		const overBudget = (t) => tableCopyBytes([...targets.values(), t], session.gifts) > MAX_TABLE_COPY_BYTES;
		/** @type {Target} */
		let after;
		if (predecessor !== undefined) {
			if (taken) return bad('A participation that names a predecessor takes its sheet and values from it: it carries no sheet, values or basics.');
			const pred = typeof predecessor === 'string' ? targets.get(predecessor) : undefined;
			if (!pred) return conflict('No such predecessor at this table in this sitting.');
			if (pred.state !== 'left') return conflict('The predecessor has not left.');
			if (pred.followedBy) return conflict('The predecessor has been followed already.');
			if (person === undefined || pred.person !== person) return conflict('The predecessor was not played by that person.');
			after = { id, ...audienceFields, state: 'present', seat, incarnation, person, basics: pred.basics, values: { ...pred.values }, rev: 1, audienceVersion: 1, sheet: pred.sheet, predecessor };
			if (overBudget(after)) return full;
			return { before: null, after, also: { ...pred, followedBy: id }, answer: { ok: true, target: id, rev: 1, audienceVersion: 1, values: after.values, predecessor } };
		}
		if (values !== undefined && !valuesOk(values, null)) return bad('Tracked values are an object of up to 32 numbers named by letters, digits and _.');
		if (basics !== undefined && !(plain(basics) && jsonOk(basics, MAX_BASICS_JSON, countNodes))) return bad('Basics are a small plain object.');
		if (sheet !== undefined && !sheetOk(sheet, countNodes)) return bad(`A sheet is { type, revision, files, data }, at most ${MAX_SHEET_JSON} bytes of JSON.`);
		if (embeddedPicture(basics) || embeddedPicture(sheet)) return bad(EMBEDDED);
		after = { id, ...audienceFields, state: 'present', seat, incarnation, person: person ?? null, basics: basics ?? {}, values: { ...(values ?? {}) }, rev: 1, audienceVersion: 1, sheet: sheet ?? null };
		const missing = targetFiles(after).find((f) => !session.files.has(f));
		// A file of an earlier sitting's sheet left with it (a fresh Start retires them): a returning character's pictures are put again.
		if (missing !== undefined) return conflict(`The file "${missing}" the participation names is not at the table: put the files first (each sitting puts its own).`);
		if (overBudget(after)) return full;
		return { before: null, after, answer: { ok: true, target: id, rev: 1, audienceVersion: 1 } };
	}

	if (!before) return { error: 'No such participation.', status: 404 };
	if (before.state === 'left') return conflict('That participation has left.');

	if (kind === 'delete') return { before, after: { ...before, state: 'left' }, answer: { ok: true, target: id, state: 'left' } };

	if (kind === 'audience') {
		// The standard expected-version check: accepted only against the version it was made against, also when the audience
		// is the one it has; a refusal says the current version and nothing else of the participation.
		if (!Number.isSafeInteger(p.expect)) return bad('A change of audience names the audience version it expects.');
		const clean = cleanAudience(p.audience, players);
		if (!clean) return bad('That is not an audience.');
		if (p.expect !== before.audienceVersion) return conflict('That participation’s audience has changed since: its audience version is not the one you named.', { audienceVersion: before.audienceVersion, code: CODES.staleAudienceVersion });
		const { inc: _i, ...rest } = before;
		const inc = incarnationsOf(clean, players);
		const after = { ...rest, audience: clean, ...(inc ? { inc } : {}), audienceVersion: before.audienceVersion + 1 };
		return { before, after, answer: { ok: true, target: id, audienceVersion: after.audienceVersion } };
	}

	// correct: the owner sets a tracked value by hand, naming the revision they are looking at
	if (!Number.isSafeInteger(p.expect)) return bad('A correction names the revision it expects.');
	if (!plain(p.set) || Object.keys(p.set).length < 1 || !valuesOk(p.set, new Set(Object.keys(before.values)))) return bad('A correction sets one or more of the values the participation has, to numbers.');
	if (p.expect !== before.rev) return conflict('That participation has changed since: its revision is not the one you named.', { rev: before.rev, values: before.values });
	const after = withValues(before, { ...before.values, ...p.set });
	return { before, after, answer: { ok: true, target: id, rev: after.rev, values: after.values } };
}
