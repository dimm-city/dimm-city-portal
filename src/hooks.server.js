/** The faces of a page's title, its labels and its text, as `@dimm-city/ui` names their files. */
const FIRST = /Creaturepunk|tomorrow-700|E7fdMPmDQ/;

/**
 * They are fetched with the page, not once its style sheets have named them: its first words are drawn in them.
 * @type {import('@sveltejs/kit').Handle}
 */
export const handle = ({ event, resolve }) => resolve(event, { preload: ({ type, path }) => type === 'js' || type === 'css' || FIRST.test(path) });
