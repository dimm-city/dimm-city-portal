// The words the built-in screens share.

/** A table's state as people read it. @type {Record<string, string>} */
export const STATE_WORDS = { none: 'Not started', active: 'Running', paused: 'Paused', ended: 'Ended', closed: 'Closed' };

/** A moment, in the reader's own way of writing it. @param {string|undefined} at */
export const when = (at) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** What ending the session at a table does to it. @param {{ name: string, kept: boolean }} table */
export const endMessage = ({ name, kept }) => `Play at “${name}” stops for everyone${kept ? '. Seats and items stay.' : ', and the table is deleted.'}`;
