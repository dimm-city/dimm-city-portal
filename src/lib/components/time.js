/** A time of day, as the chat and a shown sheet say it. @param {number} at */
export const timeOf = (at) => new Date(at).toLocaleTimeString([], { timeStyle: 'short' });
