/**
 * The people of a standalone Portal, kept as `people.json` in the data folder: an id the Portal makes (random, never derived from
 * the provider's), the provider and the provider's id for the account, and a display name the person may change. No email address
 * and no provider token. Nobody is matched by address, or by name: only by the provider and its id.
 */

import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { replaceFile } from '../diskFiles.js';

export const MAX_NAME = 60;
/** What a person's id looks like: `u` and 128 random bits. A seat bound to such an id is a person's. */
export const PERSON_ID = /^u[0-9a-f]{32}$/;
/** The most tables one person's list keeps. */
export const MAX_TABLES = 200;
export const CREATOR_LINK = 'creator-link';
/** @typedef {{ id: string, provider: string, subject: string, name: string, createdAt: string, revoked?: boolean }} Person */

/** A display name of 1 to 60 characters with no control characters, or null. @param {unknown} value */
export function cleanPersonName(value) {
	if (typeof value !== 'string') return null;
	const name = value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
	return name.length >= 1 && [...name].length <= MAX_NAME ? name : null;
}

/** @param {string} directory */
export async function openPeople(directory) {
	const file = path.join(directory, 'people.json');
	/** @type {Map<string, Person>} */
	const byId = new Map();
	/** @type {Map<string, string>} */
	const bySubject = new Map();
	const key = (/** @type {string} */ provider, /** @type {string} */ subject) => `${provider}\n${subject}`;
	/** The tables each person has a seat at, so "Your tables" finds them on any device: person id to table ids. @type {Map<string, Set<string>>} */
	const tables = new Map();
	const stored = await readFile(file, 'utf8').then(JSON.parse, (e) => (e?.code === 'ENOENT' ? {} : Promise.reject(e)));
	for (const p of stored.people ?? []) {
		byId.set(p.id, p);
		bySubject.set(key(p.provider, p.subject), p.id);
	}
	for (const [id, rooms] of Object.entries(stored.tables ?? {})) tables.set(id, new Set(/** @type {string[]} */ (rooms)));
	let tail = Promise.resolve();
	/** @param {Person[]} people */
	const persist = (people) => replaceFile(file, JSON.stringify({ people, tables: Object.fromEntries([...tables].map(([id, rooms]) => [id, [...rooms]])) }), true, 0o600);
	/** @param {() => Promise<void>} write */
	const enqueue = (write) => {
		const run = tail.then(write);
		tail = run.catch(() => {});
		return run;
	};
	const save = () => enqueue(() => persist([...byId.values()]));
	return {
		/** @param {string} id */
		get: (id) => byId.get(id) ?? null,
		/** @param {string} subject */
		creator: (subject) => byId.get(bySubject.get(key(CREATOR_LINK, subject)) ?? '') ?? null,
		creators: () => [...byId.values()].filter((p) => p.provider === CREATOR_LINK && !p.revoked).map(({ id, name }) => ({ id, name })),
		/** @param {string} id */
		async revokeCreator(id) {
			const person = byId.get(id);
			if (person?.provider !== CREATOR_LINK) return false;
			await enqueue(async () => {
				if (person.revoked) return;
				await persist([...byId.values()].map((p) => p === person ? { ...p, revoked: true } : p));
				person.revoked = true;
			});
			return true;
		},
		/**
		 * The person this provider account is: found, or made. A name the provider gives is used only for a new person.
		 * @param {string} provider @param {string} subject @param {string} name
		 * @returns {Promise<Person|null>} null when it could not be stored
		 */
		async signIn(provider, subject, name) {
			const known = byId.get(bySubject.get(key(provider, subject)) ?? '');
			if (known) return known;
			/** @type {Person} */
			const person = { id: `u${randomBytes(16).toString('hex')}`, provider, subject, name: cleanPersonName([...(typeof name === 'string' ? name.trim() : '')].slice(0, MAX_NAME).join('')) ?? 'Player', createdAt: new Date().toISOString() };
			byId.set(person.id, person);
			bySubject.set(key(provider, subject), person.id);
			try {
				await save();
			} catch (e) {
				byId.delete(person.id);
				bySubject.delete(key(provider, subject));
				console.error('Portal could not save its people', /** @type {any} */ (e)?.code);
				return null;
			}
			return person;
		},
		/** The tables a person has a seat at, as last recorded (a table that is gone is dropped when it is found so). @param {string} id */
		tablesOf: (id) => [...(tables.get(id) ?? [])],
		/** Record that a person has a seat at a table. @param {string} id @param {string} room */
		async addTable(id, room) {
			const set = tables.get(id) ?? new Set();
			if (set.has(room) || set.size >= MAX_TABLES) return;
			tables.set(id, set.add(room));
			await save().catch((e) => console.error('Portal could not save its people', e?.code));
		},
		/** @param {string} id @param {string} room */
		async dropTable(id, room) {
			if (!tables.get(id)?.delete(room)) return;
			await save().catch((e) => console.error('Portal could not save its people', e?.code));
		},
		/** @param {string} id @param {unknown} name @returns {Promise<Person|null>} */
		async rename(id, name) {
			const person = byId.get(id);
			const clean = cleanPersonName(name);
			if (!person || !clean) return null;
			const before = person.name;
			person.name = clean;
			try {
				await save();
			} catch (e) {
				person.name = before;
				console.error('Portal could not save its people', /** @type {any} */ (e)?.code);
				return null;
			}
			return person;
		}
	};
}
