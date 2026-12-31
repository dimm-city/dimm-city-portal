// The most each tracked value may hold at a Dimm City table. The rule set owns these numbers: a result above one is refused
// where it is made (the host's award), so a table never holds a value its characters cannot.

/** Hit Points and Ability Points. */
export const POINTS_MAX = 999;
export const DREAM_CREDITS_MAX = 999_999;
/** The most of each tracked value, by its field. */
export const LIMITS = { hp: POINTS_MAX, ap: POINTS_MAX, dreamCredits: DREAM_CREDITS_MAX };

export const OUT_OF_RANGE = `Use whole values from 0 to ${POINTS_MAX} for HP or AP, and 0 to ${DREAM_CREDITS_MAX} for Dream Credits.`;

/** Whether any of the values is above its most. @param {Record<string, number>} values */
export const overLimit = (values) => Object.entries(LIMITS).some(([field, max]) => values[field] > max);
