// What the screens know of accounts: which providers are on, who is signed in, and keeping what the browser holds.

import { writable } from 'svelte/store';
import { heldSeats } from '../../lib/components/PortalStore.js';
import { call, reach } from './api.js';

/** The sign-in services by the names they go by. @type {Record<string, string>} */
export const PROVIDERS = { google: 'Google', itch: 'itch.io' };

/** The ways to sign in that are on, as last read. @type {import('svelte/store').Writable<string[]>} */
export const providers = writable([]);

/** Who is signed in, as last read: null for a guest, undefined while it is not known. @type {import('svelte/store').Writable<{ name: string, provider: string }|null|undefined>} */
export const me = writable(undefined);

/** Goes up when the person here changes their name or signs out: an answer asked for before that is out of date. */
let changes = 0;

/** What the person here just made of it. @param {{ name: string, provider: string }|null} who */
export function setMe(who) {
	changes++;
	me.set(who);
}

/** Read both, once for every page (the layout does). A Portal with no provider on is asked nothing about a person. */
export async function readAccount() {
	if ((await providersOn()).length > 0) await whoAmI();
	else me.update((who) => who ?? null);
}

/** The names of the providers the operator has turned on. @returns {Promise<string[]>} */
export async function providersOn() {
	const about = await reach('/portal');
	const on = Array.isArray(about.accounts) ? about.accounts : [];
	providers.set(on);
	return on;
}

/** Who is signed in, or null. @returns {Promise<{ name: string, provider: string }|null>} */
export async function whoAmI() {
	const before = changes;
	const answer = await call('GET', '/accounts/me');
	const who = answer.ok ? { name: answer.name, provider: answer.provider } : null;
	if (changes === before) me.set(who);
	return who;
}

/** How many seats this browser holds at tables that are not the signed-in person's yet, which `claimHeld` would offer. */
export async function heldCount() {
	const theirs = new Set(((await call('GET', '/accounts/rooms')).rooms ?? []).map((/** @type {{ room: string }} */ r) => r.room));
	return heldSeats().filter(({ room }) => !theirs.has(room)).length;
}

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
	setMe(null);
}
