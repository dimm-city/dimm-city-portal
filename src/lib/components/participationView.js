// What the characters panel reads out of a site's sheet, which is data from outside: pure, so it is tested alone
// (tests/server/rulesets/participationView.test.js).

/**
 * The address of the site's own page for a character, or '' when it is not one: a web address (http or https) or a path of
 * this site. Nothing a browser would read another way passes: no other scheme (`javascript:`), no `//host` and no `/\host`
 * (a backslash is a slash to a browser), no white space or control character anywhere (a browser drops a tab or a line feed
 * inside an address, which turns `/<tab>/host` into `//host`).
 * @param {unknown} value
 */
export function sheetHref(value) {
	if (typeof value !== 'string' || value.length > 2000 || /[\s\\]/.test(value) || [...value].some((c) => c < ' ' || c === '\u007f')) return '';
	return /^https?:\/\/[^/]/i.test(value) || /^\/(?!\/)/.test(value) ? value : '';
}

/**
 * The entries of a list in a sheet that can be drawn: plain objects, own properties only, at a dotted path.
 * @param {unknown} data @param {string} path @returns {Record<string, any>[]}
 */
export function entriesAt(data, path) {
	const found = valueAt(data, path);
	return Array.isArray(found) ? found.filter((e) => e !== null && typeof e === 'object' && !Array.isArray(e)) : [];
}

/** The value at a dotted path of plain data, own properties only; undefined when there is none. @param {unknown} from @param {string} path */
export const valueAt = (from, path) =>
	path.split('.').reduce((/** @type {any} */ v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), from);

/** A participation's visible name: the first field of the rule set's public basics; '' when there is none. @param {any} view the rule set's participation view @param {unknown} basics */
export const nameOf = (view, basics) => {
	const name = valueAt(basics, view?.basics?.[0]?.field ?? 'name');
	return typeof name === 'string' ? name : '';
};

/** A file's id, as the hub names it: the only string a picture is loaded by. @param {unknown} value @returns {string} */
export const fileIdOf = (value) => (typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : '');

/** @param {unknown} v */
const plain = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/**
 * What an item shows, from its type's view (data the rule set gives) or, with none or a malformed one, as a plain entry: the title
 * (or the type), the text and the picture. Every value is read from the item's `data` by path, a picture is a file's id and a link
 * passes `sheetHref`.
 * @param {any} view @param {any} item
 * @returns {{ title: string, text: string, fields: { label: string, value: string }[], picture: { file: string, alt: string } | null, link: { label: string, href: string } | null }}
 */
export function itemParts(view, item) {
	const data = item?.data;
	const text = plain(data?.text);
	const title = plain(data?.title) || String(item?.type ?? '');
	if (!view || typeof view !== 'object' || Array.isArray(view)) {
		const file = fileIdOf(data?.picture);
		return { title, text, fields: [], picture: file ? { file, alt: title } : null, link: null };
	}
	const fields = (Array.isArray(view.fields) ? view.fields : [])
		.map((/** @type {any} */ f) => ({ label: plain(f?.label), value: plain(valueAt(data, plain(f?.field))) }))
		.filter((/** @type {{ label: string, value: string }} */ f) => f.label && f.value);
	const file = fileIdOf(valueAt(data, plain(view.picture?.field)));
	const href = view.link ? sheetHref(valueAt(data, plain(view.link.field))) : '';
	return {
		title: (view.title && plain(valueAt(data, plain(view.title)))) || title,
		text,
		fields,
		picture: file ? { file, alt: plain(valueAt(data, plain(view.picture?.alt))) } : null,
		link: href ? { label: plain(view.link.label), href } : null
	};
}

/**
 * The `ref` a card's action is used by: the list's key and revision of the entry, and the action's key (docs/rulesets.md, "Views").
 * @param {any} list a list view with `actions` @param {any} entry @param {any} action
 */
export const refOf = (list, entry, action) => ({ abilityId: entry[list.key], revision: entry[list.revision], actionId: action[list.actions.key] });

/**
 * What a form's choice or entry input offers: `{ value, label, ref? }` each. A fixed list as declared; `from: 'gifts'` the sitting's
 * prepared gifts by name; an `entry` input every action on the entries of its list, named "<entry>: <action>", each with its `ref`.
 * @param {any} input @param {{ sheet?: any, gifts?: { id: string, name: string }[], lists?: any[] }} from
 * @returns {{ value: string, label: string, ref?: Record<string, unknown> }[]}
 */
export function optionsOf(input, { sheet, gifts = [], lists = [] }) {
	if (input.kind === 'choice') return input.from === 'gifts' ? gifts.map((g) => ({ value: g.id, label: g.name })) : input.options;
	if (input.kind !== 'entry') return [];
	const list = lists.find((l) => l.path === input.list);
	if (!list?.actions) return [];
	return entriesAt(sheet?.data, list.path).flatMap((entry, i) =>
		entriesAt(entry, list.actions.path).map((a, j) => ({ value: `${i}.${j}`, label: `${plain(valueAt(entry, list.label))}: ${plain(valueAt(a, list.actions.label))}`, ref: refOf(list, entry, a) }))
	);
}

/**
 * What a choice from the gifts shows once its `match` narrows it by another input's value `chosen` (docs/rulesets.md, "Forms"):
 * the options whose gift's data has the field that value names, and the rule set's words for none. Without `match`, all of them.
 * @param {any} input @param {{ value: string, label: string }[]} options from `optionsOf` @param {{ id: string, data: unknown }[]} gifts @param {string} chosen
 */
export function offeredOf(input, options, gifts, chosen) {
	if (!input.match) return { options, none: '' };
	const { has, none } = input.match.when[chosen];
	const fit = new Set(gifts.filter((g) => valueAt(g.data, has) !== undefined).map((g) => g.id));
	return { options: options.filter((o) => fit.has(o.value)), none };
}

/** Put `value` at a dotted path of `into`, making the objects on the way. @param {Record<string, any>} into @param {string} path @param {unknown} value */
function put(into, path, value) {
	const keys = path.split('.');
	const last = /** @type {string} */ (keys.pop());
	keys.reduce((o, k) => (o[k] ??= {}), into)[last] = value;
}

/**
 * What a whole-number input is, in words: "1 to 4", "1 or more", '' for any.
 * @param {{ min?: number, max?: number }} input
 */
export const rangeOf = ({ min, max }) => (min !== undefined && max !== undefined ? `${min} to ${max}` : min !== undefined && min > 0 ? `${min} or more` : max !== undefined ? `up to ${max}` : '');

/**
 * What a form sends for its action `chosen` (an index of `form.actions`), from what was typed or chosen (by input name): the
 * command `{ action, input, ref? }`, or `{ errors }`, the words for each input the Portal can tell is wrong. An empty input is
 * not sent, and is wrong where it is `required`; a whole number is sent as a number; `input` moves an input to another path for this action and `fixed` adds values.
 * @param {any} form @param {number} chosen @param {Record<string, string>} typed
 * @param {Record<string, { value: string, ref?: Record<string, unknown> }[]>} options by input name, from `optionsOf`
 * @returns {{ action: string, input: Record<string, any>, ref?: Record<string, unknown> } | { errors: Record<string, string> }}
 */
export function commandOf(form, chosen, typed, options = {}) {
	const act = form.actions[chosen];
	/** @type {Record<string, string>} */
	const errors = {};
	/** @type {Record<string, any>} */
	const input = {};
	for (const [path, value] of Object.entries(act.fixed ?? {})) put(input, path, structuredClone(value));
	let ref;
	for (const i of form.inputs ?? []) {
		const raw = (typed[i.name] ?? '').trim();
		if (i.kind === 'choice' || i.kind === 'entry') {
			const found = (options[i.name] ?? []).find((o) => o.value === raw);
			if (!found) errors[i.name] = (options[i.name] ?? []).length ? 'Choose one.' : 'There is none to choose.';
			else if (i.kind === 'entry') ref = found.ref;
			else put(input, act.input?.[i.name] ?? i.name, found.value);
			continue;
		}
		if (raw === '') {
			if (i.required) errors[i.name] = `Enter a ${i.label.toLowerCase()}.`;
			continue;
		}
		if (i.kind === 'whole') {
			const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
			if (!Number.isSafeInteger(n) || (i.min !== undefined && n < i.min) || (i.max !== undefined && n > i.max)) {
				errors[i.name] = `Enter ${[Number.isNaN(n) || !rangeOf(i) ? 'a whole number' : '', rangeOf(i)].filter(Boolean).join(', ')}.`;
				continue;
			}
			put(input, act.input?.[i.name] ?? i.name, n);
		} else if (i.max !== undefined && raw.length > i.max) errors[i.name] = `Up to ${i.max} characters.`;
		else put(input, act.input?.[i.name] ?? i.name, raw);
	}
	if (Object.keys(errors).length) return { errors };
	return { action: act.action, input, ...(ref ? { ref } : {}) };
}

/**
 * What an action changed, in words for who took it, said under the character's name: "Lost 3 HP, gained 1 AP.", or that the sheet
 * is updated when it left the values as they were.
 * @param {{ field: string, label: string }[]} values the view's
 * @param {Record<string, number>} before @param {Record<string, number>} after
 */
export function changeInWords(values, before, after) {
	const by = values.map((v) => ({ label: v.label, n: (after[v.field] ?? 0) - (before[v.field] ?? 0) }));
	const said = (/** @type {string} */ verb, /** @type {typeof by} */ some) => (some.length ? [`${verb} ${some.map((v) => `${Math.abs(v.n)} ${v.label}`).join(' and ')}`] : []);
	const parts = [...said('lost', by.filter((v) => v.n < 0)), ...said('gained', by.filter((v) => v.n > 0))].join(', ');
	return parts ? `${parts[0].toUpperCase()}${parts.slice(1)}.` : 'The sheet is updated.';
}

/** What a press on a value sends (its `less` or `more`): the action with the amount at its input path. @param {{ action: string, input: string }} step @param {number} amount */
export function stepOf(step, amount) {
	/** @type {Record<string, any>} */
	const input = {};
	put(input, step.input, amount);
	return { action: step.action, input };
}

/**
 * What Remove on an entry sends (a list's `remove`): the action with its fixed values and, for each input path, the first of the
 * entry's fields that has a value. Null when the entry has none of them: it has no Remove.
 * @param {{ action: string, fixed?: Record<string, unknown>, entry: Record<string, string[]> }} remove @param {any} entry
 * @returns {{ action: string, input: Record<string, any> } | null}
 */
export function removalOf(remove, entry) {
	/** @type {Record<string, any>} */
	const input = {};
	for (const [path, value] of Object.entries(remove.fixed ?? {})) put(input, path, structuredClone(value));
	for (const [path, fields] of Object.entries(remove.entry)) {
		const found = fields.map((f) => valueAt(entry, f)).find((v) => (typeof v === 'string' && v !== '') || typeof v === 'number');
		if (found === undefined) return null;
		put(input, path, found);
	}
	return { action: remove.action, input };
}
