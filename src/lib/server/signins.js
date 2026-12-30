/**
 * Sign-ins: the sessions a browser holds with an HttpOnly cookie. A session is a random token (the cookie), of a `kind` (what
 * it signs in as: 'person') and an opaque `subject` (who, for that kind). The hub keeps a SHA-256
 * hash of the token and the session's expiry, never the token: a copy of the file cannot sign anyone in. A token is found by
 * looking its hash up, so no comparison depends on the token's bytes.
 *
 * The first half is pure functions over a plain `Map` (hash to session, oldest first); the second half reads and writes the
 * file and keeps the Map for a hub (`createSignIns`).
 */

import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { replaceFile } from './diskFiles.js';
import { readCookie } from './accounts/oauth.js';

export const SIGNINS_FILE = 'signins.json';
/** How long a sign-in lasts, and how many of one kind a hub keeps (the oldest of that kind is dropped for a new one). */
export const SIGNIN_MS = 12 * 60 * 60 * 1000;
export const MAX_SIGNINS = 200;

export const OPERATOR_COOKIE = 'portal_operator';

/** @param {ReturnType<typeof createSignIns>} signIns @param {() => Promise<string>} key */
export function operatorSessions(signIns, key) {
	const tokenOf = (/** @type {string|null|undefined} */ cookie) => readCookie(cookie ?? null, OPERATOR_COOKIE);
	return {
		async holds(/** @type {string|null|undefined} */ cookie) {
			const token = tokenOf(cookie);
			const session = token && await signIns.find(token);
			return !!session && session.kind === 'operator' && session.subject === hashToken(await key());
		},
		async open(/** @type {string|null} */ cookie) {
			await signIns.drop(tokenOf(cookie));
			return signIns.add('operator', hashToken(await key()));
		},
		close: (/** @type {string|null} */ cookie) => signIns.drop(tokenOf(cookie))
	};
}

/** @typedef {{ kind: string, subject: string, expires: number }} SignIn */
/** @typedef {Map<string, SignIn>} SignInMap - by the token's hash, in the order they were made */

/** The hash a token is kept and found by. @param {string} token */
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

/** Drop the sign-ins that have expired; whether any went. @param {SignInMap} map @param {number} now */
export function pruneSignIns(map, now) {
	let dropped = false;
	for (const [hash, s] of map) {
		if (s.expires <= now) {
			map.delete(hash);
			dropped = true;
		}
	}
	return dropped;
}

/**
 * Add a sign-in: expired ones go first, then the oldest of its kind while the map holds `max` of that kind, so one kind cannot push
 * another's out. Returns the token (once: only its hash is kept).
 * @param {SignInMap} map
 * @param {{ kind: string, subject: string, now: number, ttl?: number, max?: number }} made
 */
export function addSignIn(map, { kind, subject, now, ttl = SIGNIN_MS, max = MAX_SIGNINS }) {
	pruneSignIns(map, now);
	const ofKind = [...map].filter(([, s]) => s.kind === kind).map(([hash]) => hash);
	for (const hash of ofKind.slice(0, Math.max(0, ofKind.length - max + 1))) map.delete(hash);
	const token = randomBytes(24).toString('base64url');
	map.set(hashToken(token), { kind, subject, expires: now + ttl });
	return token;
}

/** The sign-in a token stands for now, or null. An expired one is dropped on the way. @param {SignInMap} map @param {unknown} token @param {number} now */
export function findSignIn(map, token, now) {
	if (typeof token !== 'string' || token === '') return null;
	const hash = hashToken(token);
	const s = map.get(hash);
	if (!s) return null;
	if (s.expires <= now) {
		map.delete(hash);
		return null;
	}
	return s;
}

/** End the sign-in a token stands for; the sign-in it was, or null. @param {SignInMap} map @param {unknown} token */
export function dropSignIn(map, token) {
	if (typeof token !== 'string') return null;
	const hash = hashToken(token);
	const s = map.get(hash) ?? null;
	map.delete(hash);
	return s;
}

/** The file's text for a map. @param {SignInMap} map */
export const signInsText = (map) => JSON.stringify({ signins: [...map].map(([hash, s]) => ({ hash, kind: s.kind, subject: s.subject, expires: s.expires })) });

/**
 * The map a file's text holds: its well-formed, unexpired sign-ins, in order. Anything else in it is left out.
 * @param {string} text @param {number} now @returns {SignInMap}
 */
export function parseSignIns(text, now) {
	/** @type {SignInMap} */
	const map = new Map();
	const list = JSON.parse(text)?.signins;
	if (!Array.isArray(list)) return map;
	for (const s of list) {
		if (s && typeof s.hash === 'string' && /^[0-9a-f]{64}$/.test(s.hash) && typeof s.kind === 'string' && typeof s.subject === 'string' && Number.isFinite(s.expires) && s.expires > now) {
			map.set(s.hash, { kind: s.kind, subject: s.subject, expires: s.expires });
		}
	}
	return map;
}

/** @param {string} directory */
export const signInsFile = (directory) => path.join(directory, SIGNINS_FILE);

/** Read the file in `directory`: the unexpired sign-ins it holds, none if it is not there. @param {string} directory @param {number} now */
export async function readSignIns(directory, now) {
	try {
		return parseSignIns(await readFile(signInsFile(directory), 'utf8'), now);
	} catch (e) {
		if (/** @type {any} */ (e)?.code === 'ENOENT') return new Map();
		throw e;
	}
}

/**
 * Write the map in one step and synced, as `admin.json` is (`replaceFile`, diskFiles.js), mode 0600.
 * @param {string} directory @param {SignInMap} map
 */
export async function writeSignIns(directory, map) {
	await replaceFile(signInsFile(directory), signInsText(map), true, 0o600);
}

/**
 * The sign-ins of one hub. With a `store` (`load` and `save`, which a storage may give: `createFileStorage` does) they are kept
 * there too and survive a restart; without one they are in memory. `add` and `drop` answer once the store holds the same, and
 * reject when it cannot be written, with that sign-in as it was.
 * @param {{ store?: { load: (now: number) => Promise<SignInMap>, save: (map: SignInMap) => Promise<void> }|null, now?: () => number, ttl?: number }} [options]
 */
export function createSignIns({ store = null, now = Date.now, ttl = SIGNIN_MS } = {}) {
	/** @type {SignInMap} */
	let map = new Map();
	const ready = (async () => {
		if (!store) return;
		try {
			map = await store.load(now());
		} catch (e) {
			// A store that cannot be read signs everyone out, which is safe; the next write replaces it.
			console.error('Portal could not read its sign-ins', e);
		}
	})();
	/** Writes one at a time, each of the map as it is when its turn comes. */
	let tail = Promise.resolve();
	const save = () => {
		if (!store) return Promise.resolve();
		const written = tail.then(() => store.save(map));
		tail = written.catch(() => {});
		return written;
	};

	return {
		ready,
		/** A new sign-in: its token (the cookie), after the store holds its hash. `max` is how many of this kind are kept. @param {string} kind @param {string} subject @param {number} [max] */
		async add(kind, subject, max = MAX_SIGNINS) {
			await ready;
			const at = now();
			const before = new Map(map);
			const token = addSignIn(map, { kind, subject, now: at, ttl, max });
			try {
				await save();
			} catch (e) {
				// Nothing changed: the new one goes, and the ones its cap pushed out come back, still the oldest of their kind (a
				// failed sign-in must not sign anyone else out).
				map.delete(hashToken(token));
				const pushedOut = [...before].filter(([hash, s]) => s.expires > at && !map.has(hash));
				if (pushedOut.length > 0) map = new Map([...pushedOut, ...map]);
				throw e;
			}
			return token;
		},
		/** The sign-in a token stands for, or null. @param {unknown} token @returns {Promise<SignIn|null>} */
		async find(token) {
			await ready;
			const before = map.size;
			const found = findSignIn(map, token, now());
			if (map.size !== before) save().catch((e) => console.error('Portal could not save its sign-ins', e));
			return found;
		},
		/** End a sign-in, in the store too. @param {unknown} token */
		async drop(token) {
			await ready;
			const had = dropSignIn(map, token);
			if (!had) return false;
			try {
				await save();
			} catch (e) {
				map.set(hashToken(/** @type {string} */ (token)), had);
				throw e;
			}
			return true;
		}
	};
}
