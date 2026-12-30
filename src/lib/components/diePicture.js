// A picture of a d20 in a look's colours, for choosing one: the address of a drawing made here.

/** The faces of a d20 seen from the front, and how much light falls on each (below 0: shadow). @type {[string, number][]} */
const FACES = [
	['32 3 57 17 32 14', 0.12],
	['32 3 7 17 32 14', 0.3],
	['7 17 32 14 13 42', 0.18],
	['57 17 32 14 51 42', -0.12],
	['7 17 13 42 7 47', 0],
	['57 17 51 42 57 47', -0.32],
	['7 47 13 42 32 61', -0.2],
	['57 47 51 42 32 61', -0.45],
	['13 42 51 42 32 61', -0.28],
	['32 14 51 42 13 42', 0.05]
];

/** @param {{ foreground: string, background: string, texture: string, material: string }} look @returns {string} */
export function diePicture({ foreground, background, texture, material }) {
	const shine = { metal: 0.45, glass: 0.3 }[material] ?? 0.12;
	const faces = FACES.map(([points, light]) => `<path d="M${points}z" fill="${light < 0 ? '#000' : '#fff'}" fill-opacity="${Math.abs(light)}"/>`).join('');
	const brushed = texture === 'metal' ? '<path d="M7 23 32 9M7 31 57 3M7 39 57 11M7 47 57 19M14 51 57 27M20 54 57 35M26 58 57 43" stroke="#fff" stroke-opacity=".16"/>' : '';
	return `data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff" stop-opacity="${shine}"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient><clipPath id="c"><path d="M32 3 57 17v30L32 61 7 47V17z"/></clipPath></defs>` +
			`<g clip-path="url(#c)"><path d="M0 0h64v64H0z" fill="${background}"/>${brushed}${faces}<path d="M0 0h64v64H0z" fill="url(#s)"/></g>` +
			`<path d="M32 3 57 17v30L32 61 7 47V17z" fill="none" stroke="#808080" stroke-opacity=".7"/>` +
			`<text x="32" y="38.5" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="14" fill="${foreground}">20</text></svg>`
	)}`;
}
