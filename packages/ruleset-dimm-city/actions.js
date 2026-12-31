// The Dimm City actions. Each `act` is pure: `before` (the tracked values), the sheet, the `ref` of the card's
// action, the input and the rolls give the new values or a refusal. The Portal records the input as it was asked, so an
// action accepts it as it is or refuses it: an input with anything an action does not take is refused. No action here
// rolls (the design gives none a roll).
//
// Only what the design states (docs/contract-design.md, 5a): a card's action costs what its card says (a number, a range
// the user picks from, or null for use by hand with no debit); the owner may adjust their own spend with a reason, and the
// host adjusts with a note, each debited once with no approval; the host awards; damage takes HP, down to 0; nothing takes a value
// below zero; a `ref` naming a revision other than the sheet's is refused. Which values a spend, an award or an
// adjustment may name is whatever values the participation has.

import { OUT_OF_RANGE, overLimit } from './limits.js';
import { VALUES } from './views.js';

/** @param {unknown} v @returns {v is Record<string, any>} */
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @returns {v is number} */
const whole = (v) => Number.isSafeInteger(v) && /** @type {number} */ (v) >= 0;
/** A refusal; `field`, the input path it is about, lets the page say it at that input. */
const refuse = (/** @type {string} */ error, status = 400, /** @type {string} */ field = '') => ({ error, status, ...(field ? { field } : {}) });

/** A value as people read it: its label (AP, Dream Credits), not its field name. @param {string} name */
const word = (name) => VALUES.find((v) => v.field === name)?.label ?? name;
/** Amounts in words: "2 Dream Credits and 1 AP". @param {Record<string, number>} amounts */
const inWords = (amounts) => Object.entries(amounts).map(([name, n]) => `${n} ${word(name)}`).join(' and ');
/** A note after the words, when there is one. @param {unknown} note */
const noted = (note) => (said(note) ? ` Note: ${/** @type {string} */ (note).trim()}` : '');
/** The word for a kind of sheet entry, as the owner is told it. */
const KIND_WORDS = { ability: 'Ability', aug: 'Aug', gear: 'Gear', effect: 'Effect' };
/** The keys of an input that an action does not take. @param {unknown} input @param {(key: string) => boolean} takes */
const extra = (input, takes) => (plain(input) ? Object.keys(input).filter((k) => !takes(k)) : []);

/**
 * Take `debit` (value name to amount) from `before`. A name the participation does not track, an amount that is not a
 * whole number from 0, and a value that would go below zero are refused, at the amount's own input; the overdraft is a 409.
 * @param {Record<string, number>} before @param {unknown} debit @param {string} [what] - the words before the amount in an overdraft's refusal
 * @param {(name: string) => string} [at] - the input path of a value's amount
 */
function debited(before, debit, what = 'this spends', at = (name) => name) {
	if (!plain(debit) || Object.keys(debit).length < 1) return refuse('Enter an amount.', 400, at(VALUES[0].field));
	const result = { ...before };
	for (const [name, amount] of Object.entries(debit)) {
		if (!Object.hasOwn(before, name)) return refuse(`This character has no ${word(name)}.`);
		if (!whole(amount)) return refuse('Enter a whole number, 0 or more.', 400, at(name));
		result[name] -= amount;
		if (result[name] < 0) return refuse(`Not enough ${word(name)}: ${what} ${amount} and the character has ${before[name]}.`, 409, at(name));
	}
	return { result };
}

/**
 * The card's action a `ref` names, from the sheet. A ref naming another revision of the card than the copy holds is
 * refused (409), and so is one that names a card or an action the copy does not have (404).
 * @param {any} sheet @param {any} ref
 */
function cardAction(sheet, ref) {
	if (!ref) return refuse('Choose the card and its action.');
	const card = Array.isArray(sheet?.data?.cards) ? sheet.data.cards.find((/** @type {any} */ c) => c?.abilityId === ref.abilityId) : undefined;
	if (!card) return refuse('That card is not on this sheet.', 404);
	if (card.revision !== ref.revision) return refuse('That card has changed since this page showed it. Reload the page to see it as it is now.', 409);
	const action = Array.isArray(card.actions) ? card.actions.find((/** @type {any} */ a) => a?.actionId === ref.actionId) : undefined;
	return action ? { action } : refuse('That action is not on the card.', 404);
}

/** The input path of an amount an action takes under `debit`. @param {string} name */
const inDebit = (name) => `debit.${name}`;
/** @param {unknown} text */
const said = (text) => typeof text === 'string' && text.trim() !== '';
const unasked = (/** @type {string[]} */ keys) => refuse(`This action does not take ${keys.map(word).join(', ')}.`);

/** The sheet's lists a host changes, by the word the host uses: abilities are the sheet's `cards`. */
const LISTS = { ability: 'cards', aug: 'augs', gear: 'gear', effect: 'effects' };
/**
 * The kind of a prepared card, from its data: an ability card has an `abilityId`, an aug card a `cyberneticId`, gear neither.
 * @param {Record<string, unknown>} data
 */
export const kindOfGift = (data) => ('abilityId' in data ? 'ability' : 'cyberneticId' in data ? 'aug' : 'gear');
/** The ids an entry of a list is known by: the card's, an entry's own, and the prepared card it was added from. */
const named = (/** @type {any} */ e, /** @type {string} */ ref) => plain(e) && [e.abilityId, e.id, e.gift].includes(ref);

/** The kind and the card reference (or, for an effect, its text) of a sheet change, and the sheet's list for it. @param {any} sheet @param {any} input */
function sheetChange(sheet, input, add = false) {
	const more = extra(input, (k) => k === 'kind' || k === 'ref');
	if (more.length) return unasked(more);
	const list = typeof input?.kind === 'string' && Object.hasOwn(LISTS, input.kind) ? LISTS[/** @type {keyof typeof LISTS} */ (input.kind)] : null;
	if (!list) return refuse('Choose an ability, an aug, gear or an effect.');
	if (input.kind === 'gear' && add) return refuse('Gear is handed out with Give.', 409);
	if (!said(input.ref) || input.ref.length > 200) return refuse(input.kind === 'effect' ? 'Enter the effect, up to 200 characters.' : 'Choose a card.', 400, 'ref');
	if (!plain(sheet?.data)) return refuse('This character has no sheet.', 409);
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
			if (cost === null) return { result: before, notice: `Used ${found.action.label || 'this'}.` };
			if (!plain(cost)) return refuse('This action\u2019s cost cannot be read, so it cannot be used here.', 409);
			/** @type {Record<string, number>} */
			const debit = {};
			for (const [name, c] of Object.entries(cost)) {
				if (whole(c)) debit[name] = c;
				else if (plain(c) && whole(c.min) && whole(c.max)) {
					const amount = input?.[name];
					if (!whole(amount) || amount < c.min || amount > c.max) return refuse(`Enter ${c.min} to ${c.max}.`, 400, name);
					debit[name] = amount;
				} else return refuse('This action\u2019s cost cannot be read, so it cannot be used here.', 409);
			}
			const label = found.action.label || 'this';
			const paid = debited(before, debit, `${label} costs`);
			return paid.error ? paid : { ...paid, notice: `Used ${label}.` };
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
			if (!said(input?.reason)) return refuse('Say why it costs something else.', 400, 'reason');
			const paid = debited(before, input.debit, 'the spend is', inDebit);
			return paid.error ? paid : { ...paid, notice: `Used ${found.action.label || 'this'} at another cost. Reason: ${input.reason.trim()}` };
		}
	},
	/** The owner spends from their own values: `{ ap: 3, dreamCredits: 1 }`. */
	'dimm-city/spend': {
		who: ['owner'],
		act: ({ before, input }) => debited(before, input)
	},
	/** Damage takes HP, down to 0: `{ amount }`. */
	'dimm-city/damage': {
		who: ['owner', 'host'],
		act({ before, input }) {
			const more = extra(input, (k) => k === 'amount');
			if (more.length) return unasked(more);
			if (!whole(input?.amount) || input.amount < 1) return refuse('Enter 1 or more.', 400, 'amount');
			if (!Object.hasOwn(before, 'hp')) return refuse(`This character has no ${word('hp')}.`);
			const hp = Math.max(0, before.hp - input.amount);
			return { result: { ...before, hp }, notice: `Took ${input.amount} HP of damage${hp ? '' : ' and is down'}.` };
		}
	},
	/** The host gives values: `{ dreamCredits: 2, note? }`, each a whole amount from 1. */
	'dimm-city/award': {
		who: ['host'],
		act({ before, input }) {
			const { note, ...given } = plain(input) ? input : {};
			if (note !== undefined && typeof note !== 'string') return refuse('A note is text.');
			const names = Object.keys(given);
			if (names.length < 1) return refuse('Enter an amount.', 400, VALUES[0].field);
			const result = { ...before };
			for (const name of names) {
				if (!Object.hasOwn(before, name)) return refuse(`This character has no ${word(name)}.`);
				if (!whole(given[name]) || given[name] < 1) return refuse('Enter 1 or more.', 400, name);
				result[name] += given[name];
			}
			if (overLimit(result)) return refuse(OUT_OF_RANGE);
			return { result, notice: `Awarded ${inWords(given)}.${noted(note)}` };
		}
	},
	/** The host takes values from a participation, with a note: `{ debit, note }`, one operation, no approval. */
	'dimm-city/adjust': {
		who: ['host'],
		act({ before, input }) {
			const more = extra(input, (k) => k === 'debit' || k === 'note');
			if (more.length) return unasked(more);
			if (!said(input?.note)) return refuse('Say why in the note.', 400, 'note');
			const done = debited(before, input.debit, 'this takes', inDebit);
			return done.error ? done : { ...done, notice: `${inWords(input.debit)} taken away.${noted(input.note)}` };
		}
	},
	/**
	 * The host puts an ability, an aug or an effect on the sheet (gear is handed out with Give): `{ kind, ref }`. The card is a prepared one
	 * (the Give list) named by its id, and goes on as a Give puts it; an effect is its text. The sheet gets nothing the site did not send.
	 */
	'dimm-city/add': {
		who: ['host'],
		browser: ['owner', 'host'],
		gifts: true,
		act({ before, sheet, input, op, gifts }) {
			const found = sheetChange(sheet, input, true);
			if (found.error) return found;
			const { list, ref, entries } = found;
			let entry;
			let name = ref;
			if (list === 'effects') entry = { text: ref, entryId: op };
			else {
				const gift = gifts.find((/** @type {any} */ g) => g.id === ref);
				if (!gift) return refuse('That card is not among the prepared ones.', 404);
				if (kindOfGift(gift.data) !== input.kind) return refuse('Choose the matching kind of prepared card.', 409);
				if (list === 'cards' && entries.some((/** @type {any} */ e) => e?.abilityId === gift.data.abilityId)) return refuse('The sheet has that ability already.', 409);
				entry = { ...gift.data, entryId: op, gift: gift.id };
				name = gift.name;
			}
			return { result: before, data: { ...sheet.data, [list]: [...entries, entry] }, notice: `${KIND_WORDS[input.kind]} added: ${name}.` };
		}
	},
	/**
	 * An ability, gear or an aug written by hand, at a table whose sheets no site sends: `{ kind, name, cost? }`. The cost, for an ability
	 * alone, is what a card's is (`{ ap: 2 }`), and using it takes that; one without costs nothing.
	 */
	'dimm-city/write': {
		who: [],
		browser: ['owner', 'host'],
		act({ before, sheet, input, op }) {
			const kind = input?.kind;
			const list = ['ability', 'gear', 'aug'].includes(kind) ? LISTS[/** @type {keyof typeof LISTS} */ (kind)] : null;
			if (!list) return refuse('Choose an ability, gear or an aug.');
			const more = extra(input, (k) => k === 'kind' || k === 'name' || (k === 'cost' && kind === 'ability'));
			if (more.length) return unasked(more);
			if (!said(input.name) || input.name.length > 100) return refuse('Enter a name, up to 100 characters.', 400, 'name');
			const cost = input.cost ?? {};
			const wrong = plain(cost) ? Object.keys(cost).find((k) => !Object.hasOwn(before, k) || !whole(cost[k])) : VALUES[0].field;
			if (wrong) return refuse('Enter a whole number, 0 or more.', 400, `cost.${wrong}`);
			const name = input.name.trim();
			// `display` is the line the lists draw, as on an entry a site sends
			const entry = kind === 'ability' ? { abilityId: op, revision: 1, name, display: name, actions: [{ actionId: 'use', label: name, cost }] } : { id: op, name, display: name };
			const entries = Array.isArray(sheet?.data?.[list]) ? sheet.data[list] : [];
			return { result: before, data: { ...sheet?.data, [list]: [...entries, entry] }, notice: `${KIND_WORDS[/** @type {keyof typeof KIND_WORDS} */ (kind)]} added: ${name}.` };
		}
	},
	/** The host takes an ability, an aug, a piece of gear or an effect off the sheet: `{ kind, ref }`, the card's reference or the effect's text; one entry. */
	'dimm-city/remove': {
		who: ['host'],
		browser: ['owner', 'host'],
		act({ before, sheet, input }) {
			const found = sheetChange(sheet, input);
			if (found.error) return found;
			const { list, ref, entries } = found;
			const at = entries.findIndex((/** @type {any} */ e) => (list === 'effects' ? e?.text === ref : named(e, ref)));
			if (at < 0) return refuse('That is not on the sheet.', 404);
			const gone = entries[at];
			const name = list === 'effects' ? ref : gone.name || ref;
			return { result: before, data: { ...sheet.data, [list]: entries.filter((/** @type {unknown} */ _e, /** @type {number} */ i) => i !== at) }, notice: `${KIND_WORDS[input.kind]} removed: ${name}.` };
		}
	}
};
