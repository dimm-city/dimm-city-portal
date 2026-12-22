// How a participation is presented at the table: DATA the Portal's own components draw (labels, fields, the buttons of
// actions), never code or markup. The vocabulary is the Portal's (docs/rulesets.md, "Views"); the words are Dimm City's.

export const VALUES = [
	{ field: 'hp', label: 'HP' },
	{ field: 'ap', label: 'AP' },
	{ field: 'dreamCredits', label: 'Dream Credits' }
];

/** A whole-number input for each tracked value: the amounts of a spend, an award or an adjustment. */
const AMOUNTS = VALUES.map((v) => ({ name: v.field, label: v.label, kind: 'whole' }));
/** The amounts an award adds or an adjustment takes away: 1 or more (a spend may name 0). */
const CHANGES = AMOUNTS.map((a) => ({ ...a, min: 1 }));
/** The amounts as an adjustment takes them, under `debit`. */
const DEBIT = Object.fromEntries(VALUES.map((v) => [v.field, `debit.${v.field}`]));
/** Remove on an entry of a list: `{ kind, ref }`, the entry's reference taken from the first of `fields` it has. */
const remove = (/** @type {string} */ kind, /** @type {string[]} */ fields) => ({ action: 'dimm-city/remove', fixed: { kind }, entry: { ref: fields } });

export const views = {
	/** The dice buttons a table playing Dimm City offers: a check, two d20, and the Lucid and Surreal checks (dice.js). */
	dice: [
		{ label: '1d20', value: '1d20{success}' },
		{ label: '2d20', value: '2d20' },
		{ label: 'Lucid', value: '2d20{success}{l}' },
		{ label: 'Surreal', value: '2d20{success}{s}' }
	],
	participation: {
		/** What every seat sees of a character. */
		basics: [{ field: 'name', label: 'Name' }],
		values: VALUES,
		/** The site's own page for the character, read from the copy's data. Editing stays there. */
		link: { label: 'Open personal sheet', field: 'sheetUrl' },
		lists: [
			{
				title: 'Abilities',
				path: 'cards',
				key: 'abilityId',
				revision: 'revision',
				label: 'name',
				actions: { path: 'actions', key: 'actionId', label: 'label', cost: 'cost', use: 'dimm-city/use' },
				remove: remove('ability', ['abilityId'])
			},
			// An entry the site sent has its own id; one the host added or gave has the prepared card's
			{ title: 'Gear', path: 'gear', label: 'name', remove: remove('gear', ['gift', 'id']) },
			{ title: 'Augs', path: 'augs', label: 'name', remove: remove('aug', ['gift', 'id']) },
			{ title: 'Effects', path: 'effects', label: 'text', remove: remove('effect', ['text']) }
		],
		/** The forms of the sheet, each one sentence on what it does. The host's first, then the owner's; each seat sees the ones it may use. */
		forms: [
			{
				label: 'Damage',
				about: 'Takes HP for a hit. It needs no note, and the host or the character\u2019s player may record it.',
				inputs: [{ name: 'amount', label: 'HP lost', kind: 'whole', min: 1 }],
				actions: [{ action: 'dimm-city/damage', label: 'Damage' }]
			},
			{
				label: 'Change values',
				about: 'Adds to or takes away from the values, with a note the player is shown. Taking away needs the note.',
				inputs: [...CHANGES, { name: 'note', label: 'Note', kind: 'text' }],
				actions: [
					{ action: 'dimm-city/award', label: 'Add' },
					{ action: 'dimm-city/adjust', label: 'Take away', input: DEBIT }
				]
			},
			{
				label: 'Add a card',
				about: 'Puts one of the prepared cards on the sheet as an ability or an aug. Gear is handed out from Gifts.',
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
				label: 'Add an effect',
				about: 'Puts an effect on the sheet, in a few words. Remove it from the Effects list.',
				inputs: [{ name: 'ref', label: 'Effect', kind: 'text', max: 200 }],
				actions: [{ action: 'dimm-city/add', label: 'Add effect', fixed: { kind: 'effect' } }]
			},
			{
				label: 'Spend',
				about: 'Takes from your values for something no card\u2019s action covers.',
				inputs: AMOUNTS,
				actions: [{ action: 'dimm-city/spend', label: 'Spend' }]
			},
			{
				label: 'Pay another amount',
				about: 'Uses a card\u2019s action at a cost other than its card\u2019s, with the reason. The host sees it.',
				inputs: [{ name: 'action', label: 'Card action', kind: 'entry', list: 'cards' }, ...AMOUNTS, { name: 'reason', label: 'Reason', kind: 'text' }],
				actions: [{ action: 'dimm-city/adjust-spend', label: 'Pay', input: DEBIT }]
			}
		]
	}
};
