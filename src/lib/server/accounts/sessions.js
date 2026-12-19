/**
 * Signed-in people's sessions, in memory: a random token (the cookie), of which only the hash is kept, good for 12 hours. The
 * interface is `add`, `find` and `drop`, so they can be kept elsewhere (a file of sign-ins) without changing the callers.
 */

import { createHash, randomBytes } from 'node:crypto';

export const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;
/** The key a token is kept under: its hash. @param {string} token */
export const keyOf = (token) => createHash('sha256').update(token).digest('hex');

/** @returns {{ add: (person: string) => { token: string, key: string }, find: (token: unknown) => { person: string, key: string }|null, drop: (token: unknown) => string|null, dropPerson: (person: string) => void }} */
export function memorySessions(now = Date.now) {
	/** @type {Map<string, { person: string, expires: number }>} */
	const held = new Map();
	return {
		add(person) {
			for (const [key, s] of held) if (s.expires <= now()) held.delete(key);
			if (held.size >= MAX_SESSIONS) held.delete(/** @type {string} */ (held.keys().next().value));
			const token = randomBytes(32).toString('base64url');
			held.set(keyOf(token), { person, expires: now() + SESSION_MS });
			return { token, key: keyOf(token) };
		},
		find(token) {
			if (typeof token !== 'string' || token.length > 128) return null;
			const key = keyOf(token);
			const s = held.get(key);
			if (!s) return null;
			if (s.expires <= now()) {
				held.delete(key);
				return null;
			}
			return { person: s.person, key };
		},
		drop(token) {
			if (typeof token !== 'string') return null;
			const key = keyOf(token);
			return held.delete(key) ? key : null;
		},
		dropPerson(person) {
			for (const [key, s] of held) if (s.person === person) held.delete(key);
		}
	};
}
