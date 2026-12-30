// How dice look: the ready-made looks, a person's own, and the size. A look goes with each roll, so everyone sees whose dice they are.

/**
 * @typedef {Object} DiceTheme
 * @property {string} name - A ready-made look's name, or `OWN`.
 * @property {string} foreground - The numbers' colour, as `#rrggbb`.
 * @property {string} background - The dice's colour, as `#rrggbb`.
 * @property {string} texture - `glass` (none) or `metal`.
 * @property {string} material - `glass`, `metal` or `plastic`.
 * @property {string} size - One of `DICE_SIZES`.
 */

/** The name of the look a person makes themselves. */
export const OWN = 'own';

/** @type {Omit<DiceTheme, 'size'>[]} */
export const DICE_LOOKS = [
	{ name: 'Glass 01', foreground: '#ffffff', background: '#ef1ebf', texture: 'glass', material: 'glass' },
	{ name: 'Dark Royalty', foreground: '#fbd40e', background: '#4b1b40', texture: 'glass', material: 'glass' },
	{ name: 'Silver', foreground: '#fbd40e', background: '#4f4f4f', texture: 'metal', material: 'metal' },
	{ name: 'Bluran', foreground: '#ff8300', background: '#0f01cb', texture: 'glass', material: 'glass' },
	{ name: 'Orue3', foreground: '#0f01cb', background: '#ff8300', texture: 'metal', material: 'plastic' },
	{ name: 'Brass', foreground: '#ffffff', background: '#ff8300', texture: 'metal', material: 'metal' },
	{ name: 'Daisy', foreground: '#cfa33b', background: '#ffffff', texture: 'glass', material: 'plastic' },
	{ name: 'UV 666', foreground: '#790c0c', background: '#ffffff', texture: 'glass', material: 'plastic' }
];

/** What a person's own dice can be made of. @type {{ label: string, texture: string, material: string }[]} */
export const FINISHES = [
	{ label: 'Glass', texture: 'glass', material: 'glass' },
	{ label: 'Metal', texture: 'metal', material: 'metal' },
	{ label: 'Plastic', texture: 'glass', material: 'plastic' }
];

/** How large a die is, in pixels, on a screen and on a phone. @type {Record<string, { label: string, wide: number, narrow: number }>} */
export const DICE_SIZES = {
	medium: { label: 'Medium', wide: 150, narrow: 140 },
	large: { label: 'Large', wide: 190, narrow: 160 },
	xl: { label: 'Extra large', wide: 230, narrow: 180 }
};

/** @type {DiceTheme} */
export const DEFAULT_DICE = { ...DICE_LOOKS[0], size: 'medium' };

const COLOUR = /^#[0-9a-f]{6}$/i;

/** A theme as it was kept or sent, each part that is not a theme's put right: any page can send anything. @param {any} theme @returns {DiceTheme} */
export function diceThemeOf(theme) {
	const known = DICE_LOOKS.find((look) => look.name === theme?.name);
	const part = (/** @type {'foreground' | 'background'} */ key) => (typeof theme?.[key] === 'string' && COLOUR.test(theme[key]) ? theme[key] : DEFAULT_DICE[key]);
	const made = [...FINISHES, ...DICE_LOOKS].find((f) => f.texture === theme?.texture && f.material === theme?.material) ?? DEFAULT_DICE;
	return {
		...(known ?? { name: theme ? OWN : DEFAULT_DICE.name, foreground: part('foreground'), background: part('background'), texture: made.texture, material: made.material }),
		size: Object.hasOwn(DICE_SIZES, theme?.size) ? theme.size : DEFAULT_DICE.size
	};
}
