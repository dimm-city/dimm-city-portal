// The built-in screens' only way to the Portal: the HTTP API, the same commands a site sends, with the sign-in cookie
// the browser keeps (HttpOnly: this code never sees the credential it stands for), or, for "Your tables", the seat this
// browser already keeps for a table (`Authorization: Seat table:seat:secret`, as a site would send it).

import { get } from 'svelte/store';
import { inviteOrigin } from '../../lib/components/PortalStore.js';
import { inWords } from '../../lib/components/refusals.js';
import { randomId } from '../../lib/id.js';

export const BASE = '/portal-api';

/** An operation id for a write: the caller's, and new for each intended change. */
export const opId = () => randomId();

/**
 * One API request. Resolves `{ ok, status, ...answer }`; an answer that is not JSON, or no answer at all, is a refusal in words.
 * @param {string} method
 * @param {string} path - under the API's base, such as `/rooms/c12`
 * @param {Record<string, any>|BodyInit} [body] - an object is sent as JSON; a `File` or `Blob` as it is
 * @param {string} [authorization] - a credential to send in place of the cookie
 * @returns {Promise<Record<string, any> & { ok: boolean, status: number }>}
 */
export async function call(method, path, body, authorization) {
	const plain = body !== undefined && body !== null && !(body instanceof Blob);
	try {
		const response = await fetch(BASE + path, {
			method,
			credentials: 'same-origin',
			headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(authorization ? { authorization } : {}) },
			body: body === undefined ? undefined : plain ? JSON.stringify(body) : body
		});
		const answer = await response.json().catch(() => ({}));
		return { ...answer, ok: response.ok && answer.ok !== false, status: response.status, error: answer.error ? inWords(answer.error) : response.ok ? undefined : 'That didn’t work. Try again.' };
	} catch {
		return { ok: false, status: 0, error: 'The Portal cannot be reached. Check the connection and try again.' };
	}
}

/**
 * A write inside a sitting: the operation id and the sitting and generation it names.
 * @param {string} method @param {string} path
 * @param {{ sitting: string|null, generation: string|null }} room - the table as last read
 * @param {Record<string, any>} [body]
 */
export const write = (method, path, room, body = {}) => call(method, path, { op: opId(), sitting: room.sitting, generation: room.generation, ...body });

/** Where a person goes to play: an invite link, as the Portal's join page reads it. @param {string} room @param {string} seat @param {string} secret */
export const playLink = (room, seat, secret) =>
	`${get(inviteOrigin) || location.origin}/?mode=join&session=${encodeURIComponent(room)}#seat=${encodeURIComponent(seat)}&secret=${encodeURIComponent(secret)}`;

/** Where anyone the host sends it to can join: the table's own link. @param {string} room */
export const inviteLink = (room) => `${get(inviteOrigin) || location.origin}/?mode=join&session=${encodeURIComponent(room)}`;

/**
 * An id for something new, made from its name: its letters and digits, with a number after it when another has that id.
 * @param {string} name @param {string[]} taken @param {string} fallback - for a name with neither
 */
export function freeId(name, taken, fallback) {
	const plain = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
	const base = plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || fallback;
	let id = base;
	for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
	return id;
}

/** The address of the host's page for a table: the one builder of it, which the Portal's config is given as `hostPage`. @param {string} room */
export const hostPage = (room) => `/tables/${encodeURIComponent(room)}`;

/** Where a host manages the table: the host link. @param {string} room @param {string} seat @param {string} secret */
export const hostLink = (room, seat, secret) => `${location.origin}${hostPage(room)}#${encodeURIComponent(seat)}:${encodeURIComponent(secret)}`;

/**
 * A GET whose answer is text (a sitting's operations as NDJSON, a room export), not one JSON document.
 * @param {string} path
 * @returns {Promise<{ ok: boolean, status: number, text: string }>}
 */
export async function readText(path) {
	try {
		const response = await fetch(BASE + path, { credentials: 'same-origin' });
		return { ok: response.ok, status: response.status, text: await response.text() };
	} catch {
		return { ok: false, status: 0, text: '' };
	}
}
