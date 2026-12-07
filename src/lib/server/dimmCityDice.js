// The Dimm City dice rules, as a ruleset for the hub (`createPortalServer(io, { diceRules })`).
// Pure functions; this file imports nothing, so it can be unit-tested on its own.
//
// A check is exactly `1d20{success}`, or `2d20{success}` with `{l}` or `{s}`: one kept d20 read on
// the ladder below. Any other expression is rolled and shown by its dice, with no outcome.
// `{l}` (Lucid) keeps the higher of 2d20 and `{s}` (Surreal) the lower. After a player's check keeps
// a 20 their next check is Lucid; after a 1 it is Surreal. The two do not stack: they cancel.
// A player's state is '' (nothing), 'lucid' or 'surreal'. The host (the Dream Master) is exempt.

/** The outcome ladder, best first. @type {{ min: number, max: number, name: string, description: string }[]} */
export const LADDER = [
	{ min: 20, max: 20, name: 'Triumph', description: 'Best-case outcome, extra impact' },
	{ min: 11, max: 19, name: 'Success', description: 'You do it' },
	{ min: 6, max: 10, name: 'Hard Choice', description: 'You succeed, but it costs you' },
	{ min: 2, max: 5, name: 'Failure', description: "You don't get what you wanted" },
	{ min: 1, max: 1, name: 'Catastrophe', description: 'It goes bad, and then worse' }
];

const PLAIN_CHECK = '1d20{success}';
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
 * The ladder step a kept die falls in, or undefined when it is not a d20 result.
 * @param {number} kept
 */
function stepFor(kept) {
	return LADDER.find((step) => kept >= step.min && kept <= step.max);
}

/**
 * The ladder outcome for a kept die, or '' when it is not a d20 result.
 * @param {number} kept
 */
export function judgeKept(kept) {
	return stepFor(kept)?.name ?? '';
}

/**
 * The standard description of the ladder step a kept die falls in, or '' when it is not a d20 result.
 * @param {number} kept
 */
export function describeKept(kept) {
	return stepFor(kept)?.description ?? '';
}

/**
 * The Lucid or Surreal an expression asks for on its own.
 * @param {string} expression
 * @returns {Mode}
 */
function askedMode(expression) {
	const lower = expression.toLowerCase();
	return lower.includes('{l}') ? 'lucid' : lower.includes('{s}') ? 'surreal' : '';
}

/**
 * @param {unknown} state
 * @returns {Mode}
 */
function modeOf(state) {
	return state === 'lucid' || state === 'surreal' ? state : '';
}

/**
 * What to roll for `asked`, given the player's pending state. A standard check is combined with
 * the pending state: Lucid from either side gives a Lucid check, Surreal a Surreal one, and one of
 * each cancel to a plain check. Anything else, and anything the host rolls, is rolled as asked.
 * @param {string} asked
 * @param {unknown} state
 * @param {{ host?: boolean }} [who]
 * @returns {{ expression: string, note?: string }}
 */
function resolve(asked, state, who) {
	if (who?.host || !isCheck(asked)) return { expression: asked };
	const wanted = askedMode(asked);
	const pending = modeOf(state);
	const modes = new Set([wanted, pending].filter(Boolean));
	if (modes.size === 0) return { expression: PLAIN_CHECK };
	if (modes.size === 2) return { expression: PLAIN_CHECK, note: 'Lucid and Surreal cancel' };
	const mode = /** @type {'lucid' | 'surreal'} */ ([...modes][0]);
	// A Lucid or Surreal roll with no note is one the player asked for.
	if (!wanted) return { expression: CHECKS[mode], note: `${label(mode)} carried over` };
	return { expression: CHECKS[mode] };
}

/**
 * Read a hub roll result string such as `2d20{success}{l}@3,17`. In a check `kept` is the higher
 * die for `{l}` and the lower for `{s}` and the outcome and its description come from the ladder.
 * Any other roll keeps the total of its dice (the higher or lower for a plain `{l}` or `{s}`) and
 * has no outcome. `picked` says whether `kept` is one of the dice (a single die, or the higher or
 * lower of several) rather than a total. `{l}` and `{s}` together cancel, so they pick nothing.
 * @param {unknown} result
 * @returns {{ name: string, dice: number[], kept: number, picked: boolean, outcome: string, description: string }}
 */
function read(result) {
	const [expression = '', valueList = ''] = String(result ?? '')
		.toLowerCase()
		.split('@');
	const dice = valueList
		.split(',')
		.map((v) => parseInt(v, 10))
		.filter((v) => Number.isFinite(v));
	const check = isCheck(expression);
	let kept = dice.reduce((sum, v) => sum + v, 0);
	let picked = dice.length === 1;
	// `{success}` on anything but a check is not a modifier of the dice: they just add up.
	// `{l}` with `{s}` cancel, so neither picks.
	const lucid = expression.includes('{l}');
	const surreal = expression.includes('{s}');
	if (dice.length && (check || !expression.includes('{success}')) && lucid !== surreal) {
		kept = lucid ? Math.max(...dice) : Math.min(...dice);
		picked = true;
	}
	const mode = askedMode(expression);
	const plain = expression.replace(/\{[a-z]+\}/g, '');
	const name = check ? (mode === 'lucid' ? 'Lucid' : mode === 'surreal' ? 'Surreal' : plain) : plain;
	return {
		name,
		dice,
		kept,
		picked,
		outcome: check ? judgeKept(kept) : '',
		description: check ? describeKept(kept) : ''
	};
}

/**
 * The player's state after a roll: Lucid after a check keeps a 20, Surreal after a 1, nothing after
 * any other check. A roll that is not a check changes nothing. The host never has a state.
 * @param {{ outcome?: string, kept: number }} summary - from `read`; a check has an outcome
 * @param {unknown} state
 * @param {{ host?: boolean }} [who]
 * @returns {Mode}
 */
function after(summary, state, who) {
	if (who?.host) return '';
	if (!summary?.outcome) return modeOf(state);
	return summary.kept === 20 ? 'lucid' : summary.kept === 1 ? 'surreal' : '';
}

/**
 * Text for a pending state, '' when there is none.
 * @param {unknown} state
 */
function label(state) {
	const mode = modeOf(state);
	return mode === 'lucid' ? 'Lucid' : mode === 'surreal' ? 'Surreal' : '';
}

/** The Dimm City ruleset for `createPortalServer(io, { diceRules: dimmCityDice })`. */
export const dimmCityDice = { id: 'dimm-city', resolve, read, after, label };
