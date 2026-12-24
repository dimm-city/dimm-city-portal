/** Dice expressions: what a table may ask a roll to be. */

/** A count, `d`, the sides, an optional whole-number modifier and up to four named modifiers: `2d6+3`, `1d20-1{l}`. */
const DICE_PATTERN = /^(\d{1,3})d(\d{1,4})([+-]\d{1,4})?((?:\{[a-z]{1,16}\}){0,4})$/i;
/** How far a modifier may move a roll's total, either way. */
export const MAX_DICE_MODIFIER = 1000;

/**
 * Parse and cap-check a dice expression. `modifier` is added to the dice's total (0 when none is written; `+0` is written as none).
 * @param {unknown} text
 * @returns {{ expression: string, count: number, sides: number, modifier: number } | { error: string }}
 */
export function parseDice(text) {
	const match = typeof text === 'string' ? DICE_PATTERN.exec(text) : null;
	if (!match) return { error: 'Invalid dice expression.' };
	const count = parseInt(match[1], 10);
	const sides = parseInt(match[2], 10);
	const modifier = match[3] ? parseInt(match[3], 10) : 0;
	if (count < 1 || count > 50 || sides < 2 || sides > 1000) {
		return { error: 'Dice count must be 1 to 50 and sides 2 to 1000.' };
	}
	if (Math.abs(modifier) > MAX_DICE_MODIFIER) return { error: `A modifier is a whole number from -${MAX_DICE_MODIFIER} to +${MAX_DICE_MODIFIER}.` };
	const written = modifier > 0 ? `+${modifier}` : modifier < 0 ? `${modifier}` : '';
	return { expression: `${count}d${sides}${written}${match[4].toLowerCase()}`, count, sides, modifier };
}
