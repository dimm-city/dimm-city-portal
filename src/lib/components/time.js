/** A time of day, as the chat and a shown sheet say it. @param {number} at */
export const timeOf = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
