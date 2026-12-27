/** The longest name of a person, a table, a seat or a site, as the hub takes it. */
export const NAME_MAX = 60;

/** What a name's field says about its length: nothing until the limit is reached. @param {string|undefined} typed */
export const nameHint = (typed) => ((typed ?? '').length >= NAME_MAX ? `${NAME_MAX} characters is the limit.` : undefined);
