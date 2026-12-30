// The words the built-in screens share.

/** A table's state as people read it. @type {Record<string, string>} */
export const STATE_WORDS = { none: 'Not started', active: 'Running', paused: 'Paused', ended: 'Ended', closed: 'Closed' };

export const NOBODY = 'Nobody at the table';

/**
 * How a table stands now: a table opened in the browser has the one session, so what tells is who is there.
 * @param {{ state: string, kept: boolean, seats: { connected: boolean }[] }} table
 */
export function stateWords({ state, kept, seats }) {
	if (kept || state !== 'active') return STATE_WORDS[state] ?? state;
	const here = seats.filter((s) => s.connected).length;
	return here ? `${here} at the table` : NOBODY;
}

/** Who has a seat at a table, its host first; the last of many are counted. A host who has not come yet is only called Host. @param {{ name: string, host: boolean }[]} seats */
export function names(seats) {
	const all = seats
		.filter((s) => !s.host || s.name !== 'Host')
		.toSorted((a, b) => Number(b.host) - Number(a.host))
		.map((s) => s.name);
	if (!all.length) return 'Nobody yet';
	return all.length > 5 ? `${all.slice(0, 4).join(', ')} and ${all.length - 4} more` : all.join(', ');
}

/** The day a table was last used. @param {string} at */
export function lastUsed(at) {
	const then = new Date(at);
	return then.toDateString() === new Date().toDateString() ? 'Today' : then.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** A moment, in the reader's own way of writing it. @param {string|undefined} at */
export const when = (at) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** The day of a moment, and its hour. @param {string} at */
export const day = (at) => new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
/** @param {string} at */
export const time = (at) => new Date(at).toLocaleTimeString(undefined, { timeStyle: 'short' });

/** What ending the session at a table does. @param {{ name: string }} table */
export const endMessage = ({ name }) => `Play at “${name}” stops for everyone. Seats and handouts stay.`;

/**
 * How long a table is kept if nobody plays at it, '' for always. @param {{ stored: boolean, deletes: string|null }} table
 * @param {number} [within] - only when it goes within so many days
 */
export function keptWords({ stored, deletes }, within = Infinity) {
	if (!stored) return 'This Portal keeps tables only while it runs: this one goes when the Portal stops, or some time after everybody has left.';
	if (!deletes || Date.parse(deletes) - Date.now() > within * 86_400_000) return '';
	// The date stays on one line
	const date = new Date(deletes).toLocaleDateString(undefined, { dateStyle: 'long' }).replaceAll(' ', '\u00a0');
	return `If nobody plays, it is deleted on ${date}.`;
}
