// What the screens know of accounts: which providers are on, who is signed in, and keeping what the browser holds.

import { heldSeats } from '../../lib/components/PortalStore.js';
import { call } from './api.js';

/** The names of the providers the operator has turned on. @returns {Promise<string[]>} */
export async function providersOn() {
	const about = await call('GET', '/portal');
	return Array.isArray(about.accounts) ? about.accounts : [];
}

/** Who is signed in, or null. @returns {Promise<{ name: string, provider: string }|null>} */
export async function whoAmI() {
	const me = await call('GET', '/accounts/me');
	return me.ok ? { name: me.name, provider: me.provider } : null;
}

/** How many tables and seats this browser holds, which `claimHeld` would offer. */
export const heldCount = () => heldSeats().length;

/**
 * The signed-in person keeps the tables and seats this browser holds: each is shown to the Portal with its secret, and only what that
 * proves becomes theirs. Only ever on the person's own press of a button on their account page, which names who is signed in: never by
 * itself, so a browser signed in to somebody else's account by a trick gives that account nothing. Resolves how many were kept.
 */
export async function claimHeld() {
	const seats = heldSeats().map(({ room, playerId, secret }) => ({ room, seat: playerId, secret }));
	if (seats.length === 0) return 0;
	const answer = await call('POST', '/accounts/claim', { seats: seats.slice(0, 50) });
	return answer.ok ? answer.claimed : 0;
}

export async function signOut() {
	await call('DELETE', '/accounts/me');
}
