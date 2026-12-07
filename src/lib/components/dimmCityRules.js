// The Dimm City roll rules as pure functions. This file imports nothing, so it can be unit-tested
// on its own and used anywhere.
//
// A check is exactly `1d20{success}`, or `2d20{success}` with `{l}` or `{s}`: one kept d20 read on
// the ladder below. Any other expression is rolled and shown by its dice, with no outcome.
// `{l}` (Lucid) keeps the higher of 2d20 and `{s}` (Surreal) the lower. After a player's check keeps
// a 20 their next check is Lucid; after a 1 it is Surreal. The two do not stack: they cancel.

/** The outcome ladder, best first. @type {{ min: number, max: number, name: string, description: string }[]} */
export const LADDER = [
	{ min: 20, max: 20, name: 'Triumph', description: 'Best-case outcome, extra impact' },
	{ min: 11, max: 19, name: 'Success', description: 'You do it' },
	{ min: 6, max: 10, name: 'Hard Choice', description: 'You succeed, but it costs you' },
	{ min: 2, max: 5, name: 'Failure', description: "You don't get what you wanted" },
	{ min: 1, max: 1, name: 'Catastrophe', description: 'It goes bad, and then worse' }
];

/** The plain check, which is what Lucid and Surreal cancel back to. */
export const PLAIN_CHECK = '1d20{success}';
const CHECKS = { lucid: '2d20{success}{l}', surreal: '2d20{success}{s}' };
const STANDARD_CHECK = /^(?:1d20\{success\}|2d20\{success\}\{[ls]\})$/;

/** @typedef {'lucid' | 'surreal' | ''} Mode */

/**
 * True for a Dimm City check: `1d20{success}`, or `2d20{success}` with `{l}` or `{s}`.
 * @param {unknown} expression
 */
export function isCheck(expression) {
	return typeof expression === 'string' && STANDARD_CHECK.test(expression.toLowerCase());
}

/**
 * The ladder outcome for a kept die, or '' when it is not a d20 result.
 * @param {number} kept
 */
export function judgeKept(kept) {
	return LADDER.find((step) => kept >= step.min && kept <= step.max)?.name ?? '';
}

/**
 * The standard description of the ladder step a kept die falls in, or '' when it is not a d20 result.
 * @param {number} kept
 */
export function describeKept(kept) {
	return LADDER.find((step) => kept >= step.min && kept <= step.max)?.description ?? '';
}

/**
 * Read a hub roll result string such as `2d20{success}{l}@3,17`.
 * In a check `kept` is the higher die for `{l}` and the lower for `{s}`, and only a check has an
 * `outcome`. Any other roll keeps the total of its dice (the higher or lower for a plain `{l}`
 * or `{s}`).
 * @param {unknown} result
 * @returns {{ expression: string, dice: number[], kept: number, mode: Mode, check: boolean, outcome: string, description: string }}
 */
export function summarizeRoll(result) {
	const [expression = '', valueList = ''] = String(result ?? '')
		.toLowerCase()
		.split('@');
	const dice = valueList
		.split(',')
		.map((v) => parseInt(v, 10))
		.filter((v) => Number.isFinite(v));
	const check = isCheck(expression);
	/** @type {Mode} */
	let mode = '';
	let kept = dice.reduce((sum, v) => sum + v, 0);
	// `{success}` on anything but a check is not a modifier of the dice: they just add up.
	if (dice.length && (check || !expression.includes('{success}'))) {
		if (expression.includes('{l}')) {
			mode = 'lucid';
			kept = Math.max(...dice);
		} else if (expression.includes('{s}')) {
			mode = 'surreal';
			kept = Math.min(...dice);
		}
	}
	return {
		expression,
		dice,
		kept,
		mode,
		check,
		outcome: check ? judgeKept(kept) : '',
		description: check ? describeKept(kept) : ''
	};
}

/**
 * What a roller's next check becomes after this roll: Lucid after a kept 20, Surreal after a kept 1,
 * and nothing otherwise. Only a player's check counts; the host (`hostId`) has no carry-over.
 * @param {{ check: boolean, kept: number }} summary
 * @param {string} [playerId] - Who rolled.
 * @param {string} [hostId]
 * @returns {Mode}
 */
export function nextAfter(summary, playerId, hostId) {
	if (!summary.check || (hostId && playerId === hostId)) return '';
	return summary.kept === 20 ? 'lucid' : summary.kept === 1 ? 'surreal' : '';
}

/**
 * @typedef {Record<string, { mode: Mode, seq: number }>} Memory
 * Each player's state after their most recent check, with that check's place in hub order.
 */

/**
 * Take one roll into the memory. A roll that is not a player's check changes nothing, and neither
 * does one that is older in hub order (`seq`) than what is already remembered for that player:
 * rolls are revealed after their own animations, so a later roll can be revealed first.
 * @param {Memory} memory
 * @param {{ playerId?: string, result?: string, seq?: number }} roll
 * @param {string} [hostId]
 * @returns {Memory}
 */
export function remember(memory, roll, hostId) {
	const summary = summarizeRoll(roll?.result);
	if (!roll?.playerId || !summary.check || roll.playerId === hostId) return memory;
	const seq = Number.isFinite(roll.seq) ? /** @type {number} */ (roll.seq) : Infinity;
	const known = memory[roll.playerId];
	if (known && Number.isFinite(known.seq) && seq <= known.seq) return memory;
	return { ...memory, [roll.playerId]: { mode: nextAfter(summary, roll.playerId, hostId), seq } };
}

/**
 * The memory after a list of rolls, newest first as the roll list is kept, on top of `memory`.
 * @param {{ playerId?: string, result?: string, seq?: number }[]} rolls
 * @param {string} [hostId]
 * @param {Memory} [memory]
 * @returns {Memory}
 */
export function buildMemory(rolls, hostId, memory = {}) {
	if (!Array.isArray(rolls)) return memory;
	return [...rolls].reverse().reduce((m, roll) => remember(m, roll, hostId), memory);
}

/**
 * What a player's next check will be. The host has none.
 * @param {Memory} memory
 * @param {string | undefined} playerId
 * @param {string} [hostId]
 * @returns {Mode}
 */
export function pendingFor(memory, playerId, hostId) {
	if (!playerId || playerId === hostId) return '';
	return memory?.[playerId]?.mode ?? '';
}

/**
 * What a player's next check will be, from their rolls alone (newest first): the most recent check
 * by that player decides, whatever rolled since by others or that was not a check.
 * @param {{ playerId?: string, result?: string }[]} rolls
 * @param {string | undefined} playerId
 * @param {string} [hostId]
 * @returns {Mode}
 */
export function pendingState(rolls, playerId, hostId) {
	return pendingFor(buildMemory(rolls, hostId), playerId, hostId);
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
 * check. Anything that is not a check is sent untouched.
 * @param {string} asked
 * @param {Mode} pending
 */
export function resolveExpression(asked, pending) {
	if (!isCheck(asked)) return asked;
	const modes = new Set([askedMode(asked), pending].filter(Boolean));
	if (modes.size !== 1) return PLAIN_CHECK; // nothing, or Lucid and Surreal cancelling
	return CHECKS[/** @type {'lucid' | 'surreal'} */ ([...modes][0])];
}

/**
 * How a roll is named for people: a check by what it is, anything else by its dice. No braces.
 * @param {string} expression
 */
export function rollName(expression) {
	const lower = String(expression ?? '').toLowerCase();
	const plain = lower.replace(/\{[a-z]+\}/g, '');
	const mode = askedMode(lower);
	if (isCheck(lower)) return mode === 'lucid' ? 'Lucid' : mode === 'surreal' ? 'Surreal' : plain;
	if (mode && !lower.includes('{success}')) return `${plain} ${mode === 'lucid' ? 'Lucid' : 'Surreal'}`;
	return plain;
}

/**
 * The line shown for a roll, for example `Ari rolled Lucid: Success (16), kept 16 of 16, 4. You do it.`
 * A check adds the ladder step's description; a natural 20 or 1 by a player adds what their next roll becomes.
 * @param {string} playerName
 * @param {string} expression
 * @param {{ dice: number[], kept: number, mode: Mode, outcome: string, description?: string }} summary
 * @param {Mode} [next]
 */
export function rollLine(playerName, expression, summary, next = '') {
	const { dice, kept, mode, outcome, description } = summary;
	const result = [outcome, `(${kept})`].filter(Boolean).join(' ');
	let thrown = '';
	if (dice.length > 1) thrown = mode ? `, kept ${kept} of ${dice.join(', ')}` : `, from ${dice.join(', ')}`;
	let line = `${playerName} rolled ${rollName(expression)}: ${result}${thrown}`;
	if (description) line += `. ${description}.`;
	if (next) line += `${description ? ' ' : '. '}Next roll is ${next === 'lucid' ? 'Lucid' : 'Surreal'}.`;
	return line;
}
