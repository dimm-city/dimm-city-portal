// The Dimm City actions. Each `act` is pure: `before` (the tracked values), the frozen copy, the `ref` of the card's
// action, the input and the rolls give the new values or a refusal. The Portal rolls and records the dice; no action here
// rolls any (the design gives none a roll). Mechanics are only the design's: a card's action costs what its card says
// (a number, a range the user picks from, or null for use by hand with no debit), a spend that would take a value below
// zero is refused, and a `ref` naming a revision other than the frozen copy's is refused. What the design leaves open
// is left to the sheet's data: which values a cost, a spend or an award may name is whatever the sheet's values are.

/** @param {unknown} v */
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v */
const whole = (v) => Number.isSafeInteger(v) && /** @type {number} */ (v) >= 0;
const refuse = (/** @type {string} */ error, status = 400) => ({ error, status });

/**
 * Take `debit` (value name to amount) from `before`. A name the participation does not track, an amount that is not a
 * whole number from 0, and a value that would go below zero are refused; the overdraft is a 409.
 * @param {Record<string, number>} before @param {unknown} debit
 */
function debited(before, debit) {
	if (!plain(debit) || Object.keys(/** @type {object} */ (debit)).length < 1) return refuse('Name what is spent: a value and a whole amount of it.');
	const result = { ...before };
	for (const [name, amount] of Object.entries(/** @type {Record<string, unknown>} */ (debit))) {
		if (!Object.hasOwn(before, name)) return refuse(`${name} is not something this participation has.`);
		if (!whole(amount)) return refuse(`${name} is spent in whole amounts from 0.`);
		result[name] -= /** @type {number} */ (amount);
		if (result[name] < 0) return refuse(`${name} would go below zero.`, 409);
	}
	return { result };
}

/**
 * The card's action a `ref` names, from the frozen copy. A ref naming another revision of the card than the copy holds is
 * refused (409), and so is one that names a card or an action the copy does not have (404).
 * @param {any} sheet @param {any} ref
 */
function cardAction(sheet, ref) {
	if (!ref) return refuse('This action names the card and the action it is about: { abilityId, revision, actionId }.');
	const card = Array.isArray(sheet?.data?.cards) ? sheet.data.cards.find((/** @type {any} */ c) => c?.abilityId === ref.abilityId) : undefined;
	if (!card) return refuse('That card is not in the frozen copy.', 404);
	if (card.revision !== ref.revision) return refuse(`The frozen copy has revision ${card.revision} of that card, not ${ref.revision}.`, 409);
	const action = Array.isArray(card.actions) ? card.actions.find((/** @type {any} */ a) => a?.actionId === ref.actionId) : undefined;
	return action ? { action } : refuse('That action is not on the card.', 404);
}

/** @param {unknown} reason */
const said = (reason) => typeof reason === 'string' && reason.trim() !== '';

export const actions = {
	/**
	 * The owner uses a card's action and pays its cost. A cost of null is use by hand: recorded, nothing debited. A cost
	 * that is a range (`{ ap: { min, max } }`) takes the amount from the input, which then holds it.
	 */
	'dimm-city/use': {
		who: ['owner'],
		act({ before, sheet, ref, input }) {
			const found = cardAction(sheet, ref);
			if (found.error) return found;
			const { cost } = found.action;
			if (cost === null) return { result: before, input: {} };
			if (!plain(cost)) return refuse('This action\u2019s cost is not one this rule set can read.', 409);
			/** @type {Record<string, number>} */
			const debit = {};
			/** @type {Record<string, number>} */
			const chosen = {};
			for (const [name, c] of Object.entries(cost)) {
				if (whole(c)) debit[name] = /** @type {number} */ (c);
				else if (plain(c) && whole(c.min) && whole(c.max)) {
					const amount = input?.[name];
					if (!whole(amount) || amount < c.min || amount > c.max) return refuse(`${name} is from ${c.min} to ${c.max}.`);
					debit[name] = chosen[name] = amount;
				} else return refuse('This action\u2019s cost is not one this rule set can read.', 409);
			}
			const done = debited(before, debit);
			return done.error ? done : { ...done, input: chosen };
		}
	},
	/** The owner pays something other than the card's cost, with a reason: one operation, the real actor, nobody approves it. */
	'dimm-city/adjust-spend': {
		who: ['owner'],
		act({ before, sheet, ref, input }) {
			const found = cardAction(sheet, ref);
			if (found.error) return found;
			if (!said(input?.reason)) return refuse('An adjusted spend gives its reason.');
			const done = debited(before, input.debit);
			return done.error ? done : { ...done, input: { debit: input.debit, reason: input.reason } };
		}
	},
	/** The owner spends from their own values. */
	'dimm-city/spend': {
		who: ['owner'],
		act({ before, input }) {
			const done = debited(before, input);
			return done.error ? done : { ...done, input };
		}
	},
	/** The host gives values (credits, for one): the amounts by name, whole and above 0, and an optional note. */
	'dimm-city/award': {
		who: ['host'],
		act({ before, input }) {
			const { note, ...given } = input ?? {};
			if (note !== undefined && typeof note !== 'string') return refuse('A note is text.');
			const names = Object.keys(given);
			if (names.length < 1) return refuse('An award names what is given and how much.');
			const result = { ...before };
			for (const name of names) {
				if (!Object.hasOwn(before, name)) return refuse(`${name} is not something this participation has.`);
				if (!whole(given[name]) || given[name] < 1) return refuse(`${name} is awarded in whole amounts from 1.`);
				result[name] += given[name];
			}
			return { result, input: { ...given, ...(note === undefined ? {} : { note }) } };
		}
	},
	/** The host takes values from a participation, with a note: one operation, the real actor, no approval. */
	'dimm-city/adjust': {
		who: ['host'],
		act({ before, input }) {
			if (!said(input?.note)) return refuse('An adjustment gives its note.');
			const done = debited(before, input.debit);
			return done.error ? done : { ...done, input: { debit: input.debit, note: input.note } };
		}
	}
};
