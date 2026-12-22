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
 * The one line a roll is told in: `Morgan rolled 2d20: 4 + 13 = 17.`, `Morgan rolled 2d6+3: 4 + 5 + 3 = 12.`, or
 * `Ari rolled Lucid (Lucid carried over): 6, 15, kept 15. Success. You do it.` What the next roll will be is told only on
 * a roll that has an outcome.
 * @param {ReturnType<typeof rollParts>} r
 */
export function rollText(r) {
	const added = r.modifier ? ` ${r.modifier > 0 ? '+' : '-'} ${Math.abs(r.modifier)}` : '';
	const numbers =
		r.dice.length < 2 && !added ? `${r.kept}` : r.picked ? `${r.dice.join(', ')}, kept ${r.kept}` : `${r.dice.join(' + ')}${added} = ${r.kept}`;
	let text = `${r.playerName} rolled ${r.name}${r.note ? ` (${r.note})` : ''}: ${numbers}.`;
	if (r.outcome) text += ` ${r.outcome}.`;
	if (r.description) text += ` ${r.description}.`;
	if (r.next && r.outcome) text += ` Next roll is ${r.next}.`;
	return text;
}
