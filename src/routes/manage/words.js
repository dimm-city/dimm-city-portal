// The words the built-in screens share.

/** A table's state as people read it. @type {Record<string, string>} */
export const STATE_WORDS = { none: 'Not started', active: 'Running', paused: 'Paused', ended: 'Ended', closed: 'Closed' };

/**
 * How a table stands now: a table opened in the browser has the one session, so what tells is who is there.
 * @param {{ state: string, kept: boolean, seats: { connected: boolean }[] }} table
 */
export function stateWords({ state, kept, seats }) {
	if (kept || state !== 'active') return STATE_WORDS[state] ?? state;
	const here = seats.filter((s) => s.connected).length;
	return here ? `${here} at the table` : 'Nobody at the table';
}

/** A moment, in the reader's own way of writing it. @param {string|undefined} at */
export const when = (at) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** What ending the session at a table does. @param {{ name: string }} table */
export const endMessage = ({ name }) => `Play at “${name}” stops for everyone. Seats and handouts stay.`;

/**
 * How long a table is kept if nobody plays at it, '' for always. @param {{ stored: boolean, deletes: string|null }} table
 * @param {number} [within] - only when it goes within so many days
 */
export function keptWords({ stored, deletes }, within = Infinity) {
	if (!stored) return 'This Portal keeps tables only while it runs: this one goes when the Portal stops, or some time after everybody has left.';
	if (!deletes || Date.parse(deletes) - Date.now() > within * 86_400_000) return '';
	return `Deleted on ${new Date(deletes).toLocaleDateString(undefined, { dateStyle: 'long' })} if nobody plays before then.`;
}
