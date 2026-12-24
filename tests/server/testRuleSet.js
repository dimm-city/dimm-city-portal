/**
 * A small rule set to exercise the mechanism, not a game: three tracked values (hp, ap, credits) and the five kinds of
 * action the design names. The Portal never reads a card or a cost; this module does, as a real rule set would. Each
 * `act` is pure, so a test replays a record by calling it again with what the operation holds.
 */

const spend = (before, debit) => {
	const result = { ...before };
	for (const [name, amount] of Object.entries(debit)) {
		if (!(name in before) || !Number.isInteger(amount) || amount < 0) return { error: `That is not something to spend: ${name}.` };
		result[name] -= amount;
		if (result[name] < 0) return { error: `${name} would go below zero.`, status: 409 };
	}
	return { result };
};

/** The card's action the ref names, or the refusal: a ref to another revision than the sheet's is refused. */
function actionOf(sheet, ref) {
	if (!ref) return { error: 'This action names the card and action it uses.' };
	const card = sheet?.data?.cards?.find((c) => c.abilityId === ref.abilityId);
	if (!card) return { error: 'That card is not in the sheet.', status: 404 };
	if (card.revision !== ref.revision) return { error: `The sheet has revision ${card.revision} of that card, not ${ref.revision}.`, status: 409 };
	const action = card.actions.find((a) => a.actionId === ref.actionId);
	return action ? { action } : { error: 'That action is not on the card.', status: 404 };
}

export const testRuleSet = {
	name: 'test',
	version: '1.0.0',
	/** A prepared gift goes at the end of the sheet's `gear`, under the Give's operation id. */
	give: ({ data, gift, entryId }) => ({ data: { ...data, gear: [...(data?.gear ?? []), { ...gift.data, entryId, gift: gift.id }] } }),
	/** How a `handout` item is drawn: its fields and its picture are read from the item's data by path. */
	views: {
		items: {
			handout: { title: 'name', fields: [{ field: 'what.kind', label: 'Kind' }, { field: 'what.note', label: 'Note' }], picture: { field: 'image', alt: 'imageAlt' }, link: { label: 'Open', field: 'url' } }
		}
	},
	actions: {
		/** The owner uses a card's action. A cost of null is manual use: recorded, nothing debited. A range cost takes the amount from the input. */
		'test/use': {
			who: ['owner'],
			act({ before, sheet, ref, input }) {
				const found = actionOf(sheet, ref);
				if (found.error) return found;
				const { cost } = found.action;
				if (cost === null) return { result: before };
				/** @type {Record<string, number>} */
				const debit = {};
				for (const [name, c] of Object.entries(cost)) {
					debit[name] = typeof c === 'number' ? c : input[name];
					if (typeof c !== 'number' && !(debit[name] >= c.min && debit[name] <= c.max)) return { error: `${name} is from ${c.min} to ${c.max}.` };
				}
				return spend(before, debit);
			}
		},
		/** The owner or the host spends something other than the card's cost, with a reason: one operation, the real actor, no approval. */
		'test/adjust-spend': {
			who: ['owner', 'host'],
			act({ before, sheet, ref, input }) {
				const found = actionOf(sheet, ref);
				if (found.error) return found;
				if (typeof input.reason !== 'string' || !input.reason || typeof input.debit !== 'object') return { error: 'An adjustment gives the debit and a reason.' };
				return spend(before, input.debit);
			}
		},
		/** The owner spends from their own totals. */
		'test/spend': { who: ['owner'], act: ({ before, input }) => spend(before, input) },
		/** The host gives credits. */
		'test/award': {
			who: ['host'],
			act({ before, input }) {
				if (!Number.isInteger(input.credits) || input.credits < 1) return { error: 'An award is a whole number of credits.' };
				return { result: { ...before, credits: before.credits + input.credits }, notice: `Awarded ${input.credits} credits.` };
			}
		},
		/** Spends AP and rolls a d20; a 15 or more earns a credit. The host's house rule is an explicit `adjust` in the input, with its note. */
		'test/attack': {
			who: ['owner'],
			roll: () => ['1d20'],
			act({ before, input, rolls }) {
				const done = spend(before, { ap: input.ap ?? 1 });
				if (done.error) return done;
				const bonus = input.adjust?.credits ?? 0;
				return { result: { ...done.result, credits: done.result.credits + (rolls[0].values[0] >= 15 ? 1 : 0) + bonus } };
			}
		}
	}
};
