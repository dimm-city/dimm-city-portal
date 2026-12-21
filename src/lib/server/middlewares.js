/**
 * Who a connection is, decided before it connects: the allowed origins and the site's `authenticate` hook, and a signed-in person's
 * session cookie on a Portal with accounts. What they say is kept in `users`, by socket, never on `socket.data` (which a site's own
 * middleware may write to).
 */

import { readCookie } from './accounts/oauth.js';
import { PERSON_COOKIE } from './accounts/routes.js';
import { MAX_USER_ID_LENGTH } from './limits.js';
import { cleanName } from './values.js';

/** @typedef {WeakMap<object, { id: string, name: string, canCreate: boolean, person?: string }>} Users */

/**
 * Origin first, then the site's hook. Registered only when an option asks for it, so a hub with neither option behaves exactly as
 * before. The messages are short and say nothing about why.
 * @param {import('socket.io').Server} io
 * @param {{ allowedOrigins?: string[], authenticate?: (handshake: { headers: any, auth: any, query: any, address: string }) => unknown, users: Users }} deps
 */
export function checkOriginAndHook(io, { allowedOrigins, authenticate, users }) {
	if (!allowedOrigins && !authenticate) return;
	io.use(async (socket, next) => {
		try {
			const handshake = socket.handshake;
			const origin = handshake?.headers?.origin;
			// No Origin header: a same-origin GET, or a client that is not a browser. Accepted.
			// JSONP polling (`j` in the query) is not: a <script src> on any site sends a GET with no
			// Origin and can read the answer, so the rule above would let that site in.
			if (
				allowedOrigins &&
				((origin !== undefined && !allowedOrigins.includes(origin)) ||
					handshake.query?.j !== undefined)
			) {
				return next(new Error('Origin not allowed'));
			}
			if (authenticate) {
				const { headers, auth, query, address } = handshake;
				const result = /** @type {any} */ (await authenticate({ headers, auth, query, address }));
				// `{ guest: true }`: no user. The connection is handled as on a hub without the hook.
				if (result?.guest === true) return next();
				const name = cleanName(result?.name);
				const id = result?.id;
				const canCreate = result?.canCreate === undefined ? true : result.canCreate;
				if (
					!result ||
					typeof id !== 'string' ||
					id.length < 1 ||
					id.length > MAX_USER_ID_LENGTH ||
					!name ||
					typeof canCreate !== 'boolean'
				) {
					return next(new Error('Authentication failed'));
				}
				users.set(socket, { id, name, canCreate });
			}
			next();
		} catch {
			// Touch nothing about `e`: its text may carry a credential, and a hostile value can throw
			// when read, which would escape this middleware and take the process down.
			console.error('Portal connection check failed');
			next(new Error('Authentication failed'));
		}
	});
}

/**
 * A signed-in person's connection: the session cookie names them, as `authenticate` names a site's user. Their id, and the name they
 * have now, are what seats are bound by. A connection from another origin is a guest: the cookie is for this Portal's own page.
 * @param {import('socket.io').Server} io
 * @param {{ users: Users, sessionOf: (token: string) => Promise<{ person: { id: string, name: string }, key: string }|null> }} deps
 *   `sessionOf`: the person a session token stands for, once the accounts are read
 */
export function signInPeople(io, { users, sessionOf }) {
	io.use(async (socket, next) => {
		try {
			const { headers } = socket.handshake;
			const token = readCookie(headers?.cookie, PERSON_COOKIE);
			if (!token) return next();
			const origin = headers.origin;
			if (origin !== undefined && (() => { try { return new URL(origin).host; } catch { return null; } })() !== headers.host) return next();
			const found = await sessionOf(token);
			if (found) users.set(socket, { id: found.person.id, name: found.person.name, canCreate: true, person: found.key });
		} catch {
			console.error('Portal sign-in check failed');
		}
		next();
	});
}
