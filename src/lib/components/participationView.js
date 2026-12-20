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
 * What an item shows, from its type's view (data the rule set gives) or, with none or a malformed one, as the plain entry always was:
 * the title (or the type) and the text. Every value is read from the item's `data` by path, a picture is a file's id and a link
 * passes `sheetHref`.
 * @param {any} view @param {any} item
 * @returns {{ title: string, text: string, fields: { label: string, value: string }[], picture: { file: string, alt: string } | null, link: { label: string, href: string } | null }}
 */
export function itemParts(view, item) {
	const data = item?.data;
	const text = plain(data?.text);
	const title = plain(data?.title) || String(item?.type ?? '');
	if (!view || typeof view !== 'object' || Array.isArray(view)) return { title, text, fields: [], picture: null, link: null };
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
