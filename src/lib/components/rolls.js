/**
 * A roll in words, the same wherever it is shown: the table's toast and recent rolls, and the host panel's log.
 */

/**
 * The parts of a roll as the hub keeps it. A hub without a rule set keeps only the expression and the result, so the dice
 * and their total are read from the result string.
 * @param {any} roll
 */
export function rollParts(roll) {
	const [expression = '', values = ''] = String(roll?.result ?? '').split('@');
	const dice = Array.isArray(roll?.dice)
		? roll.dice
		: values.split(',').map(Number).filter((v) => Number.isFinite(v));
	return {
		playerName: roll?.playerName ?? 'Someone',
		name: roll?.name ?? (roll?.expression ?? expression).replace(/\{[^}]*\}/g, ''),
		note: roll?.note ?? '',
		dice,
		modifier: Number.isFinite(roll?.modifier) ? roll.modifier : 0,
		kept: Number.isFinite(roll?.kept) ? roll.kept : dice.reduce((/** @type {number} */ sum, /** @type {number} */ v) => sum + v, Number.isFinite(roll?.modifier) ? roll.modifier : 0),
		picked: roll?.picked === true,
		outcome: roll?.outcome ?? '',
		description: roll?.description ?? '',
		next: roll?.next ?? ''
	};
}

/**
 * A result as the 3D dice throw it. Their `d100` is the die that counts tens (00 to 90), so a hundred-sided roll is that die and a
 * d10 for its ones, thrown together: `2d100@57,100` is `2d100+2d10@50,0,7,0`, and 00 with 0 is 100. Any other die is as it was.
 * @param {string} result
 */
export function thrown(result) {
	const [, count, values] = /^(\d+)d100(?:\{[a-z]+\})*@([\d,]+)$/i.exec(result) ?? [];
	if (!count) return result;
	const rolled = values.split(',').map(Number);
	const ones = rolled.map((v) => v % 10);
	const tens = rolled.map((v, i) => (v - ones[i]) % 100);
	return `${count}d100+${count}d10@${[...tens, ...ones].join(',')}`;
}

/**
 * The one line a roll is told in: `Morgan rolled 2d20: 4 + 13 = 17.`, `Morgan rolled 2d6+3: (4 + 5) + 3 = 12.`, or
 * `Ari rolled Lucid (Lucid carried over): 6, 15, kept 15. Success. You do it.` What the next roll will be is told only on
 * a roll that has an outcome.
 * @param {ReturnType<typeof rollParts>} r
 */
export const rollText = (r) => `${r.playerName} ${rollWords(r)}`;

/** What fell, where that is not what the roll comes to: `(4 + 5) + 3`, or `6, 15, kept 15`. @param {ReturnType<typeof rollParts>} r */
export function rollNumbers(r) {
	const added = r.modifier ? ` ${r.modifier > 0 ? '+' : '-'} ${Math.abs(r.modifier)}` : '';
	if (r.dice.length < 2 && !added) return '';
	if (r.picked) return `${r.dice.join(', ')}, kept ${r.kept}`;
	const dice = r.dice.join(' + ');
	return added && r.dice.length > 1 ? `(${dice})${added}` : `${dice}${added}`;
}

/** The same line without the name, for a log that names the player apart. @param {ReturnType<typeof rollParts>} r */
export function rollWords(r) {
	const fell = rollNumbers(r);
	const numbers = !fell ? `${r.kept}` : r.picked ? fell : `${fell} = ${r.kept}`;
	let text = `rolled ${r.name}${r.note ? ` (${r.note})` : ''}: ${numbers}.`;
	if (r.outcome) text += ` ${r.outcome}.`;
	if (r.description) text += ` ${r.description}.`;
	if (r.next && r.outcome) text += ` Next roll is ${r.next}.`;
	return text;
}
