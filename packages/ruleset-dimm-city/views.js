// How a participation is presented at the table: DATA the Portal's own components draw (labels, fields, the buttons of
// actions), never code or markup. The vocabulary is the Portal's (docs/rulesets.md, "Views"); the words are Dimm City's.

import { LIMITS } from './limits.js';

export const VALUES = [
	{ field: 'hp', label: 'HP' },
	{ field: 'ap', label: 'AP' },
	{ field: 'dreamCredits', label: 'Dream Credits' }
].map((v) => ({ ...v, min: 0, max: LIMITS[v.field] }));

/** What a press on a value sends to lower and to raise it: losing HP is damage, anything else is spent, and the host awards. */
const LESS = (/** @type {string} */ field) => (field === 'hp' ? { action: 'dimm-city/damage', input: 'amount' } : { action: 'dimm-city/spend', input: field });
const MORE = (/** @type {string} */ field) => ({ action: 'dimm-city/award', input: field });

/** A whole-number input for each tracked value: the amounts of a spend, an award or an adjustment. */
const AMOUNTS = VALUES.map((v) => ({ name: v.field, label: v.label, kind: 'whole' }));
/** The amounts an award adds or an adjustment takes away: 1 or more (a spend may name 0). */
const CHANGES = AMOUNTS.map((a) => ({ ...a, min: 1 }));
/** The amounts as an adjustment takes them, under `debit`. */
const DEBIT = Object.fromEntries(VALUES.map((v) => [v.field, `debit.${v.field}`]));
/** Remove on an entry of a list: `{ kind, ref }`, the entry's reference taken from the first of `fields` it has. */
const remove = (/** @type {string} */ kind, /** @type {string[]} */ fields) => ({ action: 'dimm-city/remove', fixed: { kind }, entry: { ref: fields } });

export const views = {
	/** How a reveal a site sends is drawn in the items panel: its title, its picture and a link to the full text. */
	items: {
		'dimm-city/reveal': { title: 'title', picture: { field: 'picture', alt: 'alt' }, link: { field: 'href', label: 'Read full text' } }
	},
	/** The dice buttons a table playing Dimm City offers: a check, two d20, and the Lucid and Surreal checks (dice.js). */
	dice: [
		{ label: '1d20', value: '1d20{success}' },
		{ label: '2d20', value: '2d20' },
		{ label: 'Lucid', value: '2d20{success}{l}' },
		{ label: 'Surreal', value: '2d20{success}{s}' }
	],
	participation: {
		/** What every seat sees of a character; the first is its name. A basic a character has no value for is not drawn. */
		basics: [
			{ field: 'name', label: 'Name' },
			{ field: 'pronouns', label: 'Pronouns' },
			{ field: 'species', label: 'Species' },
			{ field: 'specialties.0', label: 'Specialty' },
			{ field: 'specialties.1', label: 'Second specialty' },
			{ field: 'vibe', label: 'Vibe' }
		],
		values: VALUES.map((v) => ({ ...v, less: LESS(v.field), more: MORE(v.field) })),
		/** The site's own page for the character, read from the copy's data. Editing stays there. */
		link: { label: 'Open personal sheet', field: 'sheetUrl' },
		lists: [
			// A site's Citizen File: its lines, the first with the portrait. A list with no entries and no form is not drawn
			{ title: 'Citizen File', path: 'profile', label: 'line', picture: { field: 'portrait', alt: 'alt' } },
			// What holds for the character now stands first, under the values
			{ title: 'Effects', path: 'effects', label: 'text', remove: remove('effect', ['text']) },
			{
				title: 'Abilities',
				path: 'cards',
				key: 'abilityId',
				revision: 'revision',
				label: 'display',
				actions: { path: 'actions', key: 'actionId', label: 'label', cost: 'cost', use: 'dimm-city/use' },
				remove: remove('ability', ['abilityId'])
			},
			// An entry the site sent has its own id; one the host added or gave has the prepared card's
			{ title: 'Gear', path: 'gear', label: 'display', remove: remove('gear', ['gift', 'id']) },
			{ title: 'Augs', path: 'augs', label: 'display', remove: remove('aug', ['gift', 'id']) },
			// What a site's owner wrote into the Citizen File's personal play, one line each
			{ title: 'Custom abilities and gear', path: 'personalPlay', label: 'display' }
		],
		/**
		 * The forms of the sheet, each seat sees the ones it may use. The first four add to a list and stand at it; all but the effect are written
		 * by hand, at a table whose sheets no site sends. The host's others come next, then the owner's.
		 */
		forms: [
			{
				label: 'Add an effect',
				list: 'effects',
				inputs: [{ name: 'ref', label: 'Effect', kind: 'text', max: 200 }],
				actions: [{ action: 'dimm-city/add', label: 'Add effect', fixed: { kind: 'effect' } }]
			},
			{
				label: 'Add an ability',
				list: 'cards',
				inputs: [{ name: 'name', label: 'Ability', kind: 'text', max: 100 }, ...VALUES.map((v) => ({ name: v.field, label: `${v.label} cost`, kind: 'whole' }))],
				actions: [{ action: 'dimm-city/write', label: 'Add ability', fixed: { kind: 'ability' }, input: Object.fromEntries(VALUES.map((v) => [v.field, `cost.${v.field}`])) }]
			},
			{
				label: 'Add gear',
				list: 'gear',
				inputs: [{ name: 'name', label: 'Gear', kind: 'text', max: 100 }],
				actions: [{ action: 'dimm-city/write', label: 'Add gear', fixed: { kind: 'gear' } }]
			},
			{
				label: 'Add an aug',
				list: 'augs',
				inputs: [{ name: 'name', label: 'Aug', kind: 'text', max: 100 }],
				actions: [{ action: 'dimm-city/write', label: 'Add aug', fixed: { kind: 'aug' } }]
			},
			{
				label: 'Change values',
				inputs: [...CHANGES, { name: 'note', label: 'Note', kind: 'text', hint: 'The player sees this.' }],
				actions: [
					{ action: 'dimm-city/award', label: 'Add' },
					{ action: 'dimm-city/adjust', label: 'Take away', input: DEBIT }
				]
			},
			{
				label: 'Add a card',
				inputs: [
					{ name: 'kind', label: 'Add as', kind: 'choice', options: [{ value: 'ability', label: 'Ability' }, { value: 'aug', label: 'Aug' }] },
					{
						name: 'ref',
						label: 'Card',
						kind: 'choice',
						from: 'gifts',
						// The Console's ability card carries `abilityId`, its aug `cyberneticId`; gear carries neither and is not offered
						match: { input: 'kind', when: { ability: { has: 'abilityId', none: 'No prepared ability cards.' }, aug: { has: 'cyberneticId', none: 'No prepared aug cards.' } } }
					}
				],
				actions: [{ action: 'dimm-city/add', label: 'Add card' }]
			},
			{
				label: 'Spend',
				about: 'For anything your cards don\u2019t cover.',
				inputs: AMOUNTS,
				actions: [{ action: 'dimm-city/spend', label: 'Spend' }]
			},
			{
				label: 'Use at another cost',
				inputs: [{ name: 'action', label: 'Card action', kind: 'entry', list: 'cards' }, ...AMOUNTS, { name: 'reason', label: 'Reason', kind: 'text', hint: 'The host sees this.' }],
				actions: [{ action: 'dimm-city/adjust-spend', label: 'Use', input: DEBIT }]
			}
		]
	}
};
