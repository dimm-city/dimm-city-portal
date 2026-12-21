// The Dimm City actions. Each `act` is pure: `before` (the tracked values), the sheet, the `ref` of the card's
// action, the input and the rolls give the new values or a refusal. The Portal records the input as it was asked, so an
// action accepts it as it is or refuses it: an input with anything an action does not take is refused. No action here
// rolls (the design gives none a roll).
//
// Only what the design states (docs/contract-design.md, 5a): a card's action costs what its card says (a number, a range
// the user picks from, or null for use by hand with no debit); the owner may adjust their own spend with a reason, and the
// host adjusts with a note, each debited once with no approval; the host awards; damage takes HP; nothing takes a value
// below zero; a `ref` naming a revision other than the sheet's is refused. Which values a spend, an award or an
// adjustment may name is whatever values the participation has.

/** @param {unknown} v @returns {v is Record<string, any>} */
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @returns {v is number} */
const whole = (v) => Number.isSafeInteger(v) && /** @type {number} */ (v) >= 0;
const refuse = (/** @type {string} */ error, status = 400) => ({ error, status });
/** The keys of an input that an action does not take. @param {unknown} input @param {(key: string) => boolean} takes */
const extra = (input, takes) => (plain(input) ? Object.keys(input).filter((k) => !takes(k)) : []);

/**
 * Take `debit` (value name to amount) from `before`. A name the participation does not track, an amount that is not a
 * whole number from 0, and a value that would go below zero are refused; the overdraft is a 409.
 * @param {Record<string, number>} before @param {unknown} debit
 */
function debited(before, debit) {
	if (!plain(debit) || Object.keys(debit).length < 1) return refuse('Name what is spent: a value and a whole amount of it.');
	const result = { ...before };
	for (const [name, amount] of Object.entries(debit)) {
		if (!Object.hasOwn(before, name)) return refuse(`${name} is not something this participation has.`);
		if (!whole(amount)) return refuse(`${name} is spent in whole amounts from 0.`);
		result[name] -= amount;
		if (result[name] < 0) return refuse(`${name} would go below zero.`, 409);
	}
	return { result };
}

/**
 * The card's action a `ref` names, from the sheet. A ref naming another revision of the card than the copy holds is
 * refused (409), and so is one that names a card or an action the copy does not have (404).
 * @param {any} sheet @param {any} ref
 */
function cardAction(sheet, ref) {
	if (!ref) return refuse('This action names the card and the action it is about: { abilityId, revision, actionId }.');
	const card = Array.isArray(sheet?.data?.cards) ? sheet.data.cards.find((/** @type {any} */ c) => c?.abilityId === ref.abilityId) : undefined;
	if (!card) return refuse('That card is not in the sheet.', 404);
	if (card.revision !== ref.revision) return refuse(`The sheet has revision ${card.revision} of that card, not ${ref.revision}.`, 409);
	const action = Array.isArray(card.actions) ? card.actions.find((/** @type {any} */ a) => a?.actionId === ref.actionId) : undefined;
	return action ? { action } : refuse('That action is not on the card.', 404);
}

/** @param {unknown} text */
const said = (text) => typeof text === 'string' && text.trim() !== '';
const unasked = (/** @type {string[]} */ keys) => refuse(`This action does not take ${keys.join(', ')}.`);

/** The sheet's lists a host changes, by the word the host uses: abilities are the sheet's `cards`. */
const LISTS = { ability: 'cards', aug: 'augs', gear: 'gear', effect: 'effects' };
/** The ids an entry of a list is known by: the card's, an entry's own, and the prepared card it was added from. */
const named = (/** @type {any} */ e, /** @type {string} */ ref) => plain(e) && [e.abilityId, e.id, e.gift].includes(ref);

/** The kind and the card reference (or, for an effect, its text) of a sheet change, and the sheet's list for it. @param {any} sheet @param {any} input */
function sheetChange(sheet, input, add = false) {
	const more = extra(input, (k) => k === 'kind' || k === 'ref');
	if (more.length) return unasked(more);
	const list = typeof input?.kind === 'string' && Object.hasOwn(LISTS, input.kind) ? LISTS[/** @type {keyof typeof LISTS} */ (input.kind)] : null;
	if (!list) return refuse('Name ability, aug, gear or effect.');
	if (input.kind === 'gear' && add) return refuse('Gear is handed out with Give.', 409);
	if (!said(input.ref) || input.ref.length > 200) return refuse('Name the card reference (an effect: its text, up to 200 characters).');
	if (!plain(sheet?.data)) return refuse('That participation has no sheet.', 409);
	return { list, ref: input.ref, entries: Array.isArray(sheet.data[list]) ? sheet.data[list] : [] };
}

export const actions = {
	/**
	 * The owner uses a card's action and pays its cost. A cost of null is use by hand: recorded, nothing debited. A cost
	 * that is a range (`{ ap: { min, max } }`) takes the amount chosen from the input, which names nothing else.
	 */
	'dimm-city/use': {
		who: ['owner'],
		act({ before, sheet, ref, input }) {
			const found = cardAction(sheet, ref);
			if (found.error) return found;
			const { cost } = found.action;
			const ranged = plain(cost) ? Object.keys(cost).filter((name) => plain(cost[name])) : [];
			const more = extra(input, (k) => ranged.includes(k));
			if (more.length) return unasked(more);
			if (cost === null) return { result: before };
			if (!plain(cost)) return refuse('This action\u2019s cost is not one this rule set can read.', 409);
			/** @type {Record<string, number>} */
			const debit = {};
			for (const [name, c] of Object.entries(cost)) {
				if (whole(c)) debit[name] = c;
				else if (plain(c) && whole(c.min) && whole(c.max)) {
					const amount = input?.[name];
					if (!whole(amount) || amount < c.min || amount > c.max) return refuse(`${name} is from ${c.min} to ${c.max}.`);
					debit[name] = amount;
				} else return refuse('This action\u2019s cost is not one this rule set can read.', 409);
			}
			return debited(before, debit);
		}
	},
	/** The owner pays something other than the card's cost, with a reason: `{ debit, reason }`, one operation, nobody approves it. */
	'dimm-city/adjust-spend': {
		who: ['owner'],
		act({ before, sheet, ref, input }) {
			const found = cardAction(sheet, ref);
			if (found.error) return found;
			const more = extra(input, (k) => k === 'debit' || k === 'reason');
			if (more.length) return unasked(more);
			if (!said(input?.reason)) return refuse('An adjusted spend gives its reason.');
			return debited(before, input.debit);
		}
	},
	/** The owner spends from their own values: `{ ap: 3, dreamCredits: 1 }`. */
	'dimm-city/spend': {
		who: ['owner'],
		act: ({ before, input }) => debited(before, input)
	},
	/** Damage takes HP: `{ amount }`. */
	'dimm-city/damage': {
		who: ['owner', 'host'],
		act({ before, input }) {
			const more = extra(input, (k) => k === 'amount');
			if (more.length) return unasked(more);
			if (!whole(input?.amount) || input.amount < 1) return refuse('Damage is a whole amount from 1.');
			return debited(before, { hp: input.amount });
		}
	},
	/** The host gives values: `{ dreamCredits: 2, note? }`, each a whole amount from 1. */
	'dimm-city/award': {
		who: ['host'],
		act({ before, input }) {
			const { note, ...given } = plain(input) ? input : {};
			if (note !== undefined && typeof note !== 'string') return refuse('A note is text.');
			const names = Object.keys(given);
			if (names.length < 1) return refuse('An award names what is given and how much.');
			const result = { ...before };
			for (const name of names) {
				if (!Object.hasOwn(before, name)) return refuse(`${name} is not something this participation has.`);
				if (!whole(given[name]) || given[name] < 1) return refuse(`${name} is awarded in whole amounts from 1.`);
				result[name] += given[name];
			}
			return { result };
		}
	},
	/** The host takes values from a participation, with a note: `{ debit, note }`, one operation, no approval. */
	'dimm-city/adjust': {
		who: ['host'],
		act({ before, input }) {
			const more = extra(input, (k) => k === 'debit' || k === 'note');
			if (more.length) return unasked(more);
			if (!said(input?.note)) return refuse('An adjustment gives its note.');
			return debited(before, input.debit);
		}
	},
	/**
	 * The host puts an ability, an aug or an effect on the sheet (gear is handed out with Give): `{ kind, ref }`. The card is a prepared one
	 * (the Give list) named by its id, and goes on as a Give puts it; an effect is its text. The sheet gets nothing the site did not send.
	 */
	'dimm-city/add': {
		who: ['host'],
		gifts: true,
		act({ before, sheet, input, op, gifts }) {
			const found = sheetChange(sheet, input, true);
			if (found.error) return found;
			const { list, ref, entries } = found;
			let entry;
			if (list === 'effects') entry = { text: ref, entryId: op };
			else {
				const gift = gifts.find((/** @type {any} */ g) => g.id === ref);
				if (!gift) return refuse('No such prepared card.', 404);
				if (list === 'cards' && (typeof gift.data?.abilityId !== 'string' || entries.some((/** @type {any} */ e) => e?.abilityId === gift.data.abilityId))) {
					return refuse('An ability is a card with an abilityId the sheet does not have yet.', 409);
				}
				entry = { ...gift.data, entryId: op, gift: gift.id };
			}
			return { result: before, data: { ...sheet.data, [list]: [...entries, entry] } };
		}
	},
	/** The host takes an ability, an aug, a piece of gear or an effect off the sheet: `{ kind, ref }`, the card's reference or the effect's text; one entry. */
	'dimm-city/remove': {
		who: ['host'],
		act({ before, sheet, input }) {
			const found = sheetChange(sheet, input);
			if (found.error) return found;
			const { list, ref, entries } = found;
			const at = entries.findIndex((/** @type {any} */ e) => (list === 'effects' ? e?.text === ref : named(e, ref)));
			if (at < 0) return refuse('The sheet has no such entry.', 404);
			return { result: before, data: { ...sheet.data, [list]: entries.filter((/** @type {unknown} */ _e, /** @type {number} */ i) => i !== at) } };
		}
	}
};
