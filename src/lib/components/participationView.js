// What the characters panel reads out of a site's frozen copy, which is data from outside: pure, so it is tested alone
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
 * The entries of a list in a frozen copy that can be drawn: plain objects, own properties only, at a dotted path.
 * @param {unknown} data @param {string} path @returns {Record<string, any>[]}
 */
export function entriesAt(data, path) {
	const found = valueAt(data, path);
	return Array.isArray(found) ? found.filter((e) => e !== null && typeof e === 'object' && !Array.isArray(e)) : [];
}

/** The value at a dotted path of plain data, own properties only; undefined when there is none. @param {unknown} from @param {string} path */
export const valueAt = (from, path) =>
	path.split('.').reduce((/** @type {any} */ v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), from);
