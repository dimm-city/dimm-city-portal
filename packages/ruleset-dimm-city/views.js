// How a participation is presented at the table: DATA the Portal's own components draw (labels, fields, the buttons of
// actions), never code or markup. The vocabulary is the Portal's (docs/rulesets.md, "Views"); the words are Dimm City's.

const VALUES = [
	{ field: 'hp', label: 'HP' },
	{ field: 'ap', label: 'AP' },
	{ field: 'dreamCredits', label: 'Dream Credits' }
];

/** One number field for each tracked value, under `prefix` ('' or 'debit.'): the input of a spend, an award or an adjustment. */
const amounts = (prefix = '', suffix = '') => VALUES.map((v) => ({ name: `${prefix}${v.field}`, label: `${v.label}${suffix}`, kind: 'number' }));

export const views = {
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
				actions: {
					path: 'actions',
					key: 'actionId',
					label: 'label',
					cost: 'cost',
					use: 'dimm-city/use',
					adjust: { action: 'dimm-city/adjust-spend', label: 'Adjust spend', fields: [...amounts('debit.', ' spent'), { name: 'reason', label: 'Reason', kind: 'text' }] }
				}
			},
			{ title: 'Gear', path: 'gear', label: 'name' },
			{ title: 'Augs', path: 'augs', label: 'name' }
		],
		actions: [
			{ action: 'dimm-city/spend', label: 'Spend', fields: amounts() },
			{ action: 'dimm-city/damage', label: 'Damage', fields: [{ name: 'amount', label: 'HP of damage', kind: 'number' }] },
			{ action: 'dimm-city/award', label: 'Award', fields: [...amounts('', ' to give'), { name: 'note', label: 'Note', kind: 'text' }] },
			{ action: 'dimm-city/adjust', label: 'Adjust', fields: [...amounts('debit.', ' to take'), { name: 'note', label: 'Note', kind: 'text' }] }
		]
	}
};
