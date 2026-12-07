// The Dimm City roll rules as pure functions. This file imports nothing, so it can be unit-tested
// on its own and used anywhere.
//
// A check is a dice expression carrying `{success}`: one kept d20 read on the ladder below.
// `{l}` (Lucid) keeps the higher of 2d20 and `{s}` (Surreal) the lower. After a player's check keeps
// a 20 their next check is Lucid; after a 1 it is Surreal. The two do not stack: they cancel.

/** The outcome ladder, best first. @type {{ min: number, max: number, name: string }[]} */
export const LADDER = [
	{ min: 20, max: 20, name: 'Triumph' },
	{ min: 11, max: 19, name: 'Success' },
	{ min: 6, max: 10, name: 'Hard Choice' },
	{ min: 2, max: 5, name: 'Failure' },
	{ min: 1, max: 1, name: 'Catastrophe' }
];

/** The plain check, which is what Lucid and Surreal cancel back to. */
export const PLAIN_CHECK = '1d20{success}';
const CHECKS = { lucid: '2d20{success}{l}', surreal: '2d20{success}{s}' };
const STANDARD_CHECK = /^(?:1d20\{success\}|2d20\{success\}\{[ls]\})$/;

/** @typedef {'lucid' | 'surreal' | ''} Mode */

/** @param {unknown} expression */
export function isCheck(expression) {
	return typeof expression === 'string' && expression.toLowerCase().includes('{success}');
}

/**
 * The ladder outcome for a kept die, or '' when it is not a d20 result.
 * @param {number} kept
 */
export function judgeKept(kept) {
	return LADDER.find((step) => kept >= step.min && kept <= step.max)?.name ?? '';
}

/**
 * Read a hub roll result string such as `2d20{success}{l}@3,17`.
 * `kept` is the higher die for `{l}`, the lower for `{s}`, otherwise the total of the dice.
 * Only a check has an `outcome`.
 * @param {unknown} result
 * @returns {{ expression: string, dice: number[], kept: number, mode: Mode, check: boolean, outcome: string }}
 */
export function summarizeRoll(result) {
	const [expression = '', valueList = ''] = String(result ?? '')
		.toLowerCase()
		.split('@');
	const dice = valueList
		.split(',')
		.map((v) => parseInt(v, 10))
		.filter((v) => Number.isFinite(v));
	/** @type {Mode} */
	let mode = '';
	let kept = dice.reduce((sum, v) => sum + v, 0);
	if (dice.length && expression.includes('{l}')) {
		mode = 'lucid';
		kept = Math.max(...dice);
	} else if (dice.length && expression.includes('{s}')) {
		mode = 'surreal';
		kept = Math.min(...dice);
	}
	const check = isCheck(expression);
	return { expression, dice, kept, mode, check, outcome: check ? judgeKept(kept) : '' };
}

/**
 * What a player's next check will be, from their rolls (newest first, as the roll list is kept).
 * Only the most recent check by that player counts: a kept 20 means Lucid, a kept 1 Surreal.
 * Anything else, and rolls that are not checks, mean nothing is pending.
 * @param {{ playerId?: string, result?: string }[]} rolls
 * @param {string | undefined} playerId
 * @returns {Mode}
 */
export function pendingState(rolls, playerId) {
	if (!playerId || !Array.isArray(rolls)) return '';
	for (const roll of rolls) {
		if (roll?.playerId !== playerId) continue;
		const summary = summarizeRoll(roll.result);
		if (!summary.check) continue;
		return nextAfter(summary);
	}
	return '';
}

/**
 * The Lucid or Surreal a check would make on its own.
 * @param {string} expression
 * @returns {Mode}
 */
function askedMode(expression) {
	const lower = expression.toLowerCase();
	return lower.includes('{l}') ? 'lucid' : lower.includes('{s}') ? 'surreal' : '';
}

/**
 * The expression to send for a player: what they asked for, combined with what is pending.
 * Lucid from either side gives a Lucid check, Surreal a Surreal one; one of each cancel to a plain
 * check. Anything that is not one of the standard checks is sent untouched.
 * @param {string} asked
 * @param {Mode} pending
 */
export function resolveExpression(asked, pending) {
	if (typeof asked !== 'string' || !STANDARD_CHECK.test(asked.toLowerCase())) return asked;
	const modes = new Set([askedMode(asked), pending].filter(Boolean));
	if (modes.size !== 1) return PLAIN_CHECK; // nothing, or Lucid and Surreal cancelling
	return CHECKS[/** @type {'lucid' | 'surreal'} */ ([...modes][0])];
}

/**
 * How a roll is named for people: a check is called what it is, with no braces.
 * @param {string} expression
 */
export function rollName(expression) {
	const lower = String(expression ?? '').toLowerCase();
	const mode = askedMode(lower);
	const plain = lower.replace(/\{[a-z]+\}/g, '');
	if (isCheck(lower)) return mode === 'lucid' ? 'Lucid' : mode === 'surreal' ? 'Surreal' : plain;
	return mode ? `${plain} ${mode === 'lucid' ? 'Lucid' : 'Surreal'}` : plain;
}

/**
 * The line shown for a roll, for example `Ari rolled Lucid: Success (16), kept 16 of 16, 4`.
 * @param {string} playerName
 * @param {string} expression
 * @param {{ dice: number[], kept: number, mode: Mode, outcome: string }} summary
 */
export function rollLine(playerName, expression, summary) {
	const { dice, kept, mode, outcome } = summary;
	const result = [outcome, `(${kept})`].filter(Boolean).join(' ');
	let thrown = '';
	if (dice.length > 1) thrown = mode ? `, kept ${kept} of ${dice.join(', ')}` : `, from ${dice.join(', ')}`;
	return `${playerName} rolled ${rollName(expression)}: ${result}${thrown}`;
}

/**
 * What a player's next check becomes after this roll, if the roll was a player's check.
 * @param {{ check: boolean, kept: number }} summary
 * @returns {Mode}
 */
export function nextAfter(summary) {
	if (!summary.check) return '';
	return summary.kept === 20 ? 'lucid' : summary.kept === 1 ? 'surreal' : '';
}
