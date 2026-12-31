/**
 * Rule sets: a table's game rules as a pure module, chosen for the table and pinned (name and version) for the sitting.
 * The contract, in full, is docs/rulesets.md. In brief:
 *
 *   { name, version,
 *     dice?: { resolve, read, after, label },
 *     actions: { 'game/spend': { who: ['owner'], roll?: (input) => ['1d20'], act: ({ before, sheet, ref, input, rolls }) =>
 *       ({ result }) | ({ error, status? }) } },
 *     give?: ({ data, gift, entryId }) => ({ data }) | ({ error, status? }),
 *     views?: { participation: { ... } } }
 *
 * `who` may take an action; `browser`, when it is there, who may at a table opened in the browser, whose sheets its own people
 * write (no site sends them): an action only for those has an empty `who`.
 *
 * An action that declares `gifts: true` is also given the sitting's prepared `gifts`, and `op` (the operation's id) always. It may answer
 * `{ result, data }`: `data` is then the participation's sheet data after the action (the Portal checks only its size), the same
 * as a Give leaves it. An action without `data` leaves the sheet as it is.
 *
 * `act` must be pure: the same `before`, `sheet`, `ref`, `input` and `rolls` give the same `result`, which is how a
 * record is checked. The Portal rolls the dice `roll` names and records them, so no client sends a result or a roll.
 * The input is recorded as it was asked: a rule set accepts it or refuses it, and never rewrites it, so a retry is
 * recognised by its record line and a replay gives the result again. The Portal checks what comes back (the participation's
 * values, every one of them, as numbers) before anything is stored, and a rule set that throws or answers anything else is
 * a 500 that changes nothing. The Portal never reads a sheet or a cost; `views` is data its components draw, of the
 * shape `viewsOk` holds them to. `give`, also pure, puts one of the sitting's prepared gifts on a sheet: it is given the sheet's
 * `data`, the gift and `entryId` (the Give's operation id) and answers the sheet's new `data`; a table whose rule set has none
 * takes no gift.
 */

import { valuesOk, withValues } from './targets.js';
import { jsonBytes } from './values.js';

const WHO = ['owner', 'host'];
const MAX_INPUT_JSON = 4000;
const MAX_ROLLS = 8;
const MAX_VIEWS_JSON = 20000;
const MAX_ERROR_LENGTH = 300;
/** The longest input path a refusal may name as its `field`. */
const MAX_FIELD_LENGTH = 100;
const DICE_FUNCTIONS = ['resolve', 'read', 'after', 'label'];
/** A rule set's name and version: they are in every export and record header. */
const PIN_PART = /^[A-Za-z0-9._-]{1,64}$/;
/** What a rule set's `title` may be. */
const MAX_TITLE = 60;

/** The name people are shown for a rule set: its `title`, else its `name`. @param {{ name: string, title?: string }} set */
export const titleOf = (set) => set.title ?? set.name;

/** `name@version`, the key a pin is looked up by. @param {{ name: string, version: string }} pin */
export const pinKey = ({ name, version }) => `${name}@${version}`;

/** @typedef {{ name: string, version: string, title?: string, dice?: Record<string, (...args: any[]) => any>, views?: Record<string, any>, give?: (args: { data: unknown, gift: { id: string, name: string, data: unknown }, entryId: string }) => Record<string, any>, actions: Record<string, { who: string[], browser?: string[], gifts?: boolean, roll?: (input: any) => string[], act: (args: Record<string, any>) => Record<string, any> }> }} RuleSet */

/** The installed rule sets by `name@version`; throws for a module that is not one. @param {unknown} list @returns {Map<string, RuleSet>} */
export function installRuleSets(list) {
	if (list === undefined) return new Map();
	const bad = (/** @type {string} */ why) => new TypeError(`createPortalServer: ruleSets ${why}`);
	if (!Array.isArray(list)) throw bad('must be an array of rule sets');
	const sets = new Map();
	for (const set of /** @type {any[]} */ (list)) {
		if (!set || !PIN_PART.test(set.name) || !PIN_PART.test(set.version)) throw bad('each need a name and a version: 1 to 64 letters, digits, ., _ or -');
		if (sets.has(pinKey(set))) throw bad(`${pinKey(set)} twice`);
		if (set.title !== undefined && (typeof set.title !== 'string' || !set.title.trim() || set.title.length > MAX_TITLE)) throw bad(`${pinKey(set)}: title, the name people are shown, is 1 to ${MAX_TITLE} characters`);
		const actions = set.actions;
		if (!actions || typeof actions !== 'object') throw bad(`${pinKey(set)} needs actions`);
		for (const [name, a] of Object.entries(actions)) {
			const roles = (/** @type {unknown} */ who, least = 1) => Array.isArray(who) && who.length >= least && who.every((w) => WHO.includes(w));
			if (!a || typeof a.act !== 'function' || !roles(a.who, a.browser ? 0 : 1) || (a.browser !== undefined && !roles(a.browser)) || (a.roll !== undefined && typeof a.roll !== 'function')) {
				throw bad(`${pinKey(set)}: action ${name} needs who (owner and/or host) and act`);
			}
		}
		if (set.dice !== undefined && (!set.dice || typeof set.dice !== 'object' || DICE_FUNCTIONS.some((k) => typeof set.dice[k] !== 'function'))) {
			throw bad(`${pinKey(set)}: dice are an object with resolve, read, after and label functions`);
		}
		if (set.give !== undefined && typeof set.give !== 'function') throw bad(`${pinKey(set)}: give is a function`);
		if (set.views !== undefined && !viewsOk(set.views)) throw bad(`${pinKey(set)}: views are plain data (JSON) of at most ${MAX_VIEWS_JSON} bytes`);
		sets.set(pinKey(set), set);
	}
	return sets;
}

/**
 * Views are data the Portal's components draw, in the Portal's vocabulary (docs/rulesets.md, "Views"): what survives JSON
 * unchanged, is not too large, and has exactly the shape the play screen reads, so a malformed view is refused at startup and
 * never reaches a page. @param {unknown} views
 */
function viewsOk(views) {
	try {
		// A function or an undefined is not data (JSON would drop it silently): refuse it.
		const text = JSON.stringify(views, (_key, value) => {
			if (typeof value === 'function' || value === undefined) throw new TypeError('not data');
			return value;
		});
		return (
			isObject(views, [], ['participation', 'items', 'dice']) &&
			text.length <= MAX_VIEWS_JSON &&
			JSON.stringify(JSON.parse(text)) === text &&
			(views.participation === undefined || participationOk(views.participation)) &&
			(views.items === undefined || itemsOk(views.items)) &&
			(views.dice === undefined || (views.dice.length >= 1 && listOf(views.dice, diceOptionOk, 'value')))
		);
	} catch {
		return false;
	}
}

/** @param {unknown} v @returns {v is string} */
const word = (v) => typeof v === 'string' && v.length >= 1 && v.length <= 200;
/** A plain object with every key of `need` and no key but those and `may`. @param {any} v @param {string[]} need @param {string[]} may @returns {v is Record<string, any>} */
const isObject = (v, need, may = []) =>
	!!v && typeof v === 'object' && !Array.isArray(v) && need.every((k) => Object.hasOwn(v, k)) && Object.keys(v).every((k) => need.includes(k) || may.includes(k));
/** A list of objects each checked by `ok`, none sharing `key`. @param {unknown} v @param {(x: any) => boolean} ok @param {string} key */
const listOf = (v, ok, key) => Array.isArray(v) && v.every(ok) && new Set(v.map((x) => x[key])).size === v.length;
/** A picture: `field` is where the item's or entry's data holds the file's id, `alt` where it holds the picture's description. */
const pictureOk = (/** @type {any} */ p) => isObject(p, ['field'], ['alt']) && word(p.field) && (p.alt === undefined || word(p.alt));
/** What a press on a value sends to lower or to raise it: an action, and the input path the amount goes to. @param {any} s */
const stepOk = (s) => s === undefined || (isObject(s, ['action', 'input']) && word(s.action) && word(s.input));
/** A tracked value, what lowers and raises it, and the whole numbers it may hold (`min` and `max`, either or both). */
const valueOk = (/** @type {any} */ v) =>
	isObject(v, ['field', 'label'], ['less', 'more', 'min', 'max']) && word(v.field) && word(v.label) && stepOk(v.less) && stepOk(v.more) &&
	bound(v.min) && bound(v.max) && (v.min === undefined || v.max === undefined || v.min <= v.max);
const fieldOk = (/** @type {any} */ f) => isObject(f, ['field', 'label']) && word(f.field) && word(f.label);
/** A whole number a form's input may be bounded by. @param {unknown} n */
const bound = (n) => n === undefined || Number.isSafeInteger(n);
/**
 * The refusal of a correction that sets a value its rule set bounds to a fraction or outside `min` to `max`, or null. A value that states
 * neither takes any number. @param {any} view - the rule set's participation view @param {Record<string, number>} set
 * @returns {{ error: string, status: number } | null}
 */
export function valuesRefusal(view, set) {
	for (const { field, label, min, max } of view?.values ?? []) {
		const n = set[field];
		if (n === undefined || (min === undefined && max === undefined)) continue;
		if (Number.isInteger(n) && n >= (min ?? -Infinity) && n <= (max ?? Infinity)) continue;
		const range = min !== undefined && max !== undefined ? `from ${min} to ${max}` : min !== undefined ? `of ${min} or more` : `of ${max} or less`;
		return { error: `${label} takes a whole number ${range}.`, status: 400 };
	}
	return null;
}

/** A choice's option: the value sent and the label shown. */
const optionOk = (/** @type {any} */ o) => isObject(o, ['value', 'label']) && word(o.value) && word(o.label);
/** A gifts choice's `match`: the input whose value narrows it and, for each value, the gift data field it needs and the words for none. */
const matchOk = (/** @type {any} */ m) =>
	isObject(m, ['input', 'when']) && word(m.input) && plainObject(m.when) && Object.values(m.when).every((w) => isObject(w, ['has', 'none']) && word(w.has) && word(w.none));
/**
 * An input of a form (docs/rulesets.md, "Forms"), with a sentence under it when it has a `hint`: a whole number (`min`, `max`), a line of text (`max`), a choice from a fixed list
 * (`options`) or from the sitting's prepared gifts (`from: 'gifts'`, narrowed by `match`), or one of the character's own card actions (`entry`, `list`).
 * @param {any} i
 */
const inputOk = (i) => {
	if (!plainObject(i)) return false;
	const { hint, ...asked } = i;
	return (hint === undefined || word(hint)) && askedOk(asked);
};
/** @param {any} i - an input without its `hint` */
const askedOk = (i) =>
	isObject(i, ['name', 'label', 'kind'], ['min', 'max', 'options', 'from', 'list', 'match']) &&
	word(i.name) &&
	word(i.label) &&
	((i.kind === 'whole' && isObject(i, ['name', 'label', 'kind'], ['min', 'max']) && bound(i.min) && bound(i.max) && (i.min === undefined || i.max === undefined || i.min <= i.max) && (i.min ?? 0) >= 0) ||
		(i.kind === 'text' && isObject(i, ['name', 'label', 'kind'], ['max']) && bound(i.max) && (i.max === undefined || i.max >= 1)) ||
		(i.kind === 'choice' && (isObject(i, ['name', 'label', 'kind', 'options']) ? i.options.length >= 1 && listOf(i.options, optionOk, 'value') : isObject(i, ['name', 'label', 'kind', 'from'], ['match']) && i.from === 'gifts' && (i.match === undefined || matchOk(i.match)))) ||
		(i.kind === 'entry' && isObject(i, ['name', 'label', 'kind', 'list']) && word(i.list)));
/** A plain object of any keys. @param {unknown} v @returns {v is Record<string, any>} */
const plainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Values an action is always sent with, by input path: plain data. @param {unknown} f */
const fixedOk = (f) => f === undefined || (plainObject(f) && Object.keys(f).every(word));
/** An action a form sends: `input` moves one of the form's inputs to another path, `fixed` adds values. @param {any} a @param {string[]} names */
const formActionOk = (a, names) =>
	isObject(a, ['action', 'label'], ['input', 'fixed']) && word(a.action) && word(a.label) && fixedOk(a.fixed) && (a.input === undefined || (plainObject(a.input) && Object.entries(a.input).every(([k, v]) => names.includes(k) && word(v))));
/** A `match` names a fixed choice of the same form and says what each of its values needs. @param {any} i @param {any[]} inputs */
const matchedOk = (i, inputs) => {
	if (!i.match) return true;
	const by = inputs.find((o) => o.name === i.match.input && o.options);
	return !!by && by.options.length === Object.keys(i.match.when).length && by.options.every((/** @type {any} */ o) => Object.hasOwn(i.match.when, o.value));
};
/** A form: its name, the list it adds to and stands at, one sentence on what it does, its inputs (at most one `entry`) and the actions it sends. @param {any} f */
const formOk = (f) =>
	isObject(f, ['label', 'actions'], ['about', 'inputs', 'list']) &&
	word(f.label) &&
	(f.list === undefined || word(f.list)) &&
	(f.about === undefined || word(f.about)) &&
	(f.inputs === undefined || (listOf(f.inputs, inputOk, 'name') && f.inputs.filter((/** @type {any} */ i) => i.kind === 'entry').length <= 1 && f.inputs.every((/** @type {any} */ i) => matchedOk(i, f.inputs)))) &&
	Array.isArray(f.actions) &&
	f.actions.length >= 1 &&
	listOf(f.actions, (a) => formActionOk(a, (f.inputs ?? []).map((/** @type {any} */ i) => i.name)), 'label');
/** Remove on an entry: the action, its fixed values, and for each input path the entry's fields to take it from, the first that has a value. */
const removeOk = (/** @type {any} */ r) =>
	isObject(r, ['action', 'entry'], ['fixed']) && word(r.action) && fixedOk(r.fixed) && plainObject(r.entry) && Object.keys(r.entry).length >= 1 && Object.entries(r.entry).every(([k, v]) => word(k) && Array.isArray(v) && v.length >= 1 && v.every(word));
/** A dice button of the toolbar: its label and the dice expression it rolls. */
const diceOptionOk = (/** @type {any} */ o) => isObject(o, ['label', 'value']) && word(o.label) && word(o.value);
const entryActionsOk = (/** @type {any} */ a) => isObject(a, ['path', 'key', 'label', 'cost', 'use']) && [a.path, a.key, a.label, a.cost, a.use].every(word);
const listOk = (/** @type {any} */ l) =>
	isObject(l, ['title', 'path', 'label'], ['key', 'revision', 'actions', 'picture', 'remove']) &&
	[l.title, l.path, l.label].every(word) &&
	(l.picture === undefined || pictureOk(l.picture)) &&
	(l.remove === undefined || removeOk(l.remove)) &&
	(l.actions === undefined ? true : word(l.key) && word(l.revision) && entryActionsOk(l.actions));
/** How an item of one type is drawn: `title` and each field's `field` are dotted paths into the item's `data`. @param {any} v */
const itemViewOk = (v) =>
	isObject(v, [], ['title', 'fields', 'picture', 'link']) &&
	(v.title === undefined || word(v.title)) &&
	(v.fields === undefined || listOf(v.fields, fieldOk, 'field')) &&
	(v.picture === undefined || pictureOk(v.picture)) &&
	(v.link === undefined || fieldOk(v.link));
/** The item views, by item type (an item's `type` is 1 to 64 characters). @param {any} items */
const itemsOk = (items) => !!items && typeof items === 'object' && !Array.isArray(items) && Object.entries(items).every(([type, v]) => type.length <= 64 && itemViewOk(v));
/** @param {any} p */
const participationOk = (p) =>
	isObject(p, [], ['basics', 'values', 'link', 'lists', 'forms']) &&
	(p.basics === undefined || listOf(p.basics, fieldOk, 'field')) &&
	(p.values === undefined || listOf(p.values, valueOk, 'field')) &&
	(p.link === undefined || fieldOk(p.link)) &&
	(p.lists === undefined || listOf(p.lists, listOk, 'path')) &&
	(p.forms === undefined || listOf(p.forms, formOk, 'label')) &&
	// A form at a list names one of the view's
	(p.forms ?? []).every((/** @type {any} */ f) => f.list === undefined || (p.lists ?? []).some((/** @type {any} */ l) => l.path === f.list)) &&
	// An `entry` input names a list of the view that has actions
	(p.forms ?? []).every((/** @type {any} */ f) => (f.inputs ?? []).every((/** @type {any} */ i) => i.kind !== 'entry' || (p.lists ?? []).some((/** @type {any} */ l) => l.path === i.list && l.actions)));

/**
 * The pin a table's chosen rule set starts a sitting with: the newest version of `name` this Portal has (the one installed
 * last), or null when it has none.
 * @param {Map<string, RuleSet>} sets @param {string} name
 */
export function newestPin(sets, name) {
	const found = [...sets.values()].filter((set) => set.name === name).at(-1);
	return found ? { name: found.name, version: found.version } : null;
}

/** Who may take an action at a table: `api`, one opened over the API, or one opened in the browser. @param {{ who: string[], browser?: string[] }} action @param {boolean} api */
export const whoMay = (action, api) => (api ? action.who : (action.browser ?? action.who));

/** What a seat is sent of its table's rule set: the pin, the views to draw and who may take each action. @param {RuleSet|undefined} set @param {boolean} api */
export const ruleSetFor = (set, api) =>
	set ? { name: set.name, title: titleOf(set), version: set.version, views: set.views ?? {}, who: Object.fromEntries(Object.entries(set.actions).map(([name, a]) => [name, whoMay(a, api)])) } : null;

/** A result is the participation's values, every one and no other, each a finite number. @param {unknown} result @param {Record<string, number>} values */
const resultOk = (result, values) => valuesOk(result, new Set(Object.keys(values))) && Object.keys(/** @type {object} */ (result)).length === Object.keys(values).length;

/** A `ref` is the rule set's to read: what the core takes is any small plain object, as an input is. @param {unknown} r */
const isRef = (r) => r !== null && typeof r === 'object' && !Array.isArray(r) && jsonBytes(r) <= MAX_INPUT_JSON;

/**
 * A rule set's refusal (`{ error, status?, field? }` from `act` or `give`) as the Portal answers it: the rule set's own words,
 * briefly, with a 4xx, never a status that would read as success or as the Portal's fault, and `field`, the input path the words
 * are about, when it names one. Null when the answer is no refusal.
 * @param {any} done
 */
export function refusalOf(done) {
	if (done === null || typeof done !== 'object' || typeof done.error !== 'string') return null;
	const status = Number.isInteger(done.status) && done.status >= 400 && done.status <= 499 ? done.status : 400;
	const field = typeof done.field === 'string' && done.field.length > 0 && done.field.length <= MAX_FIELD_LENGTH ? { field: done.field } : {};
	return { error: done.error.slice(0, MAX_ERROR_LENGTH) || 'The rule set refused that.', status, ...field };
}

/**
 * Decide an action by the table's rule set. Changes nothing.
 * @param {{ rules: RuleSet|null, target: import('./targets.js').Target, p: Record<string, any>, roll: (expression: string) => number[]|null, gifts: unknown[]|null }} args
 */
export function decideAction({ rules, target, p, roll, gifts }) {
	if (!rules) return { error: 'This table has no rule set.', status: 409 };
	const spec = typeof p.action === 'string' && Object.hasOwn(rules.actions, p.action) ? rules.actions[p.action] : null;
	if (!spec) return { error: 'That is not an action of this table\u2019s rule set.', status: 400 };
	if (p.ref !== undefined && !isRef(p.ref)) return { error: 'An action\u2019s ref is a small plain object.', status: 400 };
	const input = p.input ?? {};
	if (input === null || typeof input !== 'object' || Array.isArray(input) || jsonBytes(input) > MAX_INPUT_JSON) return { error: 'An action\u2019s input is a small plain object.', status: 400 };
	/** @type {{ dice: string, values: number[] }[]} */
	const rolls = [];
	try {
		const wanted = spec.roll?.(structuredClone(input)) ?? [];
		if (!Array.isArray(wanted) || wanted.length > MAX_ROLLS) throw new Error('bad rolls');
		for (const dice of wanted) {
			const values = roll(dice);
			if (!values) throw new Error('bad dice');
			rolls.push({ dice, values });
		}
		const done = spec.act({ before: structuredClone(target.values), sheet: structuredClone(target.sheet), ref: structuredClone(p.ref), input: structuredClone(input), rolls: structuredClone(rolls), op: p.op, ...(spec.gifts ? { gifts: structuredClone(gifts ?? []) } : {}) });
		const refused = refusalOf(done);
		if (refused) return refused;
		if (!resultOk(done?.result, target.values)) return { error: 'The rule set gave values that are not the participation\u2019s.', status: 500 };
		if (done.notice !== undefined && typeof done.notice !== 'string') return { error: 'The rule set gave words that are not text.', status: 500 };
		const after = withValues(target, { ...done.result });
		return {
			before: target,
			after,
			data: done.data,
			// What the owner is told when someone else did it: the rule set's words, never recorded
			notice: done.notice?.trim().slice(0, MAX_ERROR_LENGTH) || null,
			answer: { ok: true, target: target.id, rev: after.rev, values: after.values, rolls },
			record: { type: 'action', target: target.id, data: { action: p.action, ...(p.ref ? { ref: p.ref } : {}), input, rolls, rev: after.rev, before: target.values, result: after.values } }
		};
	} catch (e) {
		console.error('Portal rule set failed', e);
		return { error: 'The rule set could not do that.', status: 500 };
	}
}
