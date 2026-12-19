/** Dice expressions: what a table may ask a roll to be. */

const DICE_PATTERN = /^(\d{1,3})d(\d{1,4})((?:\{[a-z]{1,16}\}){0,4})$/i;

/**
 * Parse and cap-check a dice expression.
 * @param {unknown} text
 * @returns {{ expression: string, count: number, sides: number } | { error: string }}
 */
export function parseDice(text) {
	const match = typeof text === 'string' ? DICE_PATTERN.exec(text) : null;
	if (!match) return { error: 'Invalid dice expression.' };
	const count = parseInt(match[1], 10);
	const sides = parseInt(match[2], 10);
	if (count < 1 || count > 50 || sides < 2 || sides > 1000) {
		return { error: 'Dice count must be 1 to 50 and sides 2 to 1000.' };
	}
	return { expression: `${count}d${sides}${match[3].toLowerCase()}`, count, sides };
}
