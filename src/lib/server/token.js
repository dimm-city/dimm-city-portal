/**
 * The token a host site gives its signed-in users so the hub knows who they are: a plain HS256
 * JWT (`sub`, `name`, `iat`, `exp`). The site's server creates it, the page passes it on as
 * `config.auth = { token }`, and the hub's `authenticate` hook verifies it with the same secret.
 * Every token this module creates names a user the hub accepts, and `verifyPortalToken` answers
 * `null` for one that does not.
 *
 * This module imports nothing but `node:crypto`, so a site's server code can use it without
 * loading Socket.IO.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
const DEFAULT_EXPIRES_IN_SECONDS = 12 * 60 * 60;
// The hub's limits for a user id and a name.
const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 60;
const MAX_TOKEN_LENGTH = 4096;

/**
 * @param {string} data
 * @param {string} secret
 */
function sign(data, secret) {
	return createHmac('sha256', secret).update(data).digest('base64url');
}

/** A secret is a string with something in it besides white space. It is used exactly as given. @param {unknown} secret */
const isSecret = (secret) => typeof secret === 'string' && secret.trim().length > 0;

/** @param {unknown} id */
const isUserId = (id) => typeof id === 'string' && id.length >= 1 && id.length <= MAX_ID_LENGTH;

/**
 * The hub's rule for a name: 1 to 60 characters after trimming.
 * @param {unknown} name
 * @returns {string|null} the trimmed name, or null
 */
function cleanName(name) {
	if (typeof name !== 'string') return null;
	const trimmed = name.trim();
	return trimmed.length >= 1 && trimmed.length <= MAX_NAME_LENGTH ? trimmed : null;
}

/**
 * The name the hub accepts, made from any string: trimmed, and cut to 60 characters (never through a
 * surrogate pair) when it is longer, then trimmed again.
 * @param {unknown} name
 * @returns {string|null} a value `createPortalToken` accepts as `user.name`, or null when nothing usable is left
 */
export function portalName(name) {
	if (typeof name !== 'string') return null;
	let cut = name.trim();
	if (cut.length > MAX_NAME_LENGTH) {
		const high = cut.charCodeAt(MAX_NAME_LENGTH - 1);
		const low = cut.charCodeAt(MAX_NAME_LENGTH);
		// a cut between the halves of a pair would leave a lone half
		cut = cut.slice(0, high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? MAX_NAME_LENGTH - 1 : MAX_NAME_LENGTH).trim();
	}
	return cut === '' ? null : cut;
}

/**
 * The hook for `createPortalServer`'s `authenticate` option: a handshake with no `auth.token` (`undefined` or
 * `null`) is a guest; any other token is checked with `verifyPortalToken`, so the hook answers the user, or `null`
 * to refuse the connection. The function it returns never throws.
 * @param {string} secret - The secret the site signs its tokens with.
 * @returns {(handshake: { auth?: any }) => { guest: true } | { id: string, name: string } | null}
 */
export function portalTokenAuth(secret) {
	if (!isSecret(secret)) throw new TypeError('portalTokenAuth: a secret is required');
	return (handshake) => {
		try {
			const token = handshake?.auth?.token;
			return token === undefined || token === null ? { guest: true } : verifyPortalToken(token, secret);
		} catch {
			return null;
		}
	};
}

/**
 * Create a token for a signed-in user. Call it on the server only: whoever holds the secret can
 * be anyone.
 * @param {{ id: string, name: string }} user - `id` is what identifies the user from one device to the next (1 to 128 characters). `name` is the display name (1 to 60 characters after trimming).
 * @param {string} secret - The secret shared with the hub (`PORTAL_AUTH_SECRET` in `server.js`).
 * @param {{ expiresInSeconds?: number }} [options] - How long the token is valid. Defaults to 12 hours (43200).
 * @returns {string} An HS256 JWT.
 */
export function createPortalToken(
	user,
	secret,
	{ expiresInSeconds = DEFAULT_EXPIRES_IN_SECONDS } = {}
) {
	if (!isSecret(secret)) throw new TypeError('createPortalToken: a secret is required');
	if (!isUserId(user?.id)) {
		throw new TypeError('createPortalToken: user.id must be a string of 1 to 128 characters');
	}
	const name = cleanName(user.name);
	if (name === null) {
		throw new TypeError('createPortalToken: user.name must be a string of 1 to 60 characters');
	}
	if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
		throw new TypeError('createPortalToken: expiresInSeconds must be a positive number');
	}
	const iat = Math.floor(Date.now() / 1000);
	const payload = { sub: user.id, name, iat, exp: iat + Math.ceil(expiresInSeconds) };
	const body = `${HEADER}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
	return `${body}.${sign(body, secret)}`;
}

/**
 * Check a token. Never throws.
 * @param {unknown} token
 * @param {string} secret
 * @returns {{ id: string, name: string } | null} The user, or null when the token is malformed, was
 *   signed with another secret or another algorithm, was changed, has expired, or has no usable
 *   user id or name.
 */
export function verifyPortalToken(token, secret) {
	try {
		if (!isSecret(secret)) return null;
		if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
		const parts = token.split('.');
		if (parts.length !== 3) return null;
		const [header, payload, signature] = parts;

		// Only the algorithm this module signs with. In particular never `none`.
		const { alg } = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) ?? {};
		if (alg !== 'HS256') return null;

		// Constant-time, and of the signature exactly as this module would have written it.
		const given = Buffer.from(signature);
		const expected = Buffer.from(sign(`${header}.${payload}`, secret));
		if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

		const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
		if (claims === null || typeof claims !== 'object') return null;
		if (!Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) return null;
		const name = cleanName(claims.name);
		if (!isUserId(claims.sub) || name === null) return null;
		return { id: claims.sub, name };
	} catch {
		return null;
	}
}

// ---- Seat tickets: a site's signed statement that one person may take one seat at one table ----

const DEFAULT_TICKET_SECONDS = 5 * 60;

/**
 * The secret tickets are signed and checked with, made from a site key. The Portal keeps only this and a hash of
 * the key, never the key. Tickets are HS256 (a shared secret), so the Portal can check them but whoever reads
 * its storage could forge them: a public-key signature would avoid that and is not built.
 * @param {string} siteKey
 */
export const ticketSecret = (siteKey) => createHmac('sha256', siteKey).update('portal-seat-ticket').digest('base64url');

/**
 * Create a seat ticket. Call it on the site's server only.
 * @param {{ site: string, portal: string, room: string, sitting: string, generation: string, seat: string, incarnation: number, person: string, name: string, moderate?: boolean }} claims
 *   `site` is the site's id and `portal` this Portal's id (both answered when the operator issues the site key); `sitting`, `generation` and `incarnation` are the table's current ones.
 * @param {string} siteKey - the site key the operator issued
 * @param {{ expiresInSeconds?: number }} [options] - five minutes by default
 * @returns {string}
 */
export function createSeatTicket(claims, siteKey, { expiresInSeconds = DEFAULT_TICKET_SECONDS } = {}) {
	if (!isSecret(siteKey)) throw new TypeError('createSeatTicket: a site key is required');
	const name = cleanName(claims?.name);
	if (name === null || !isUserId(claims.person)) throw new TypeError('createSeatTicket: a person (1 to 128 characters) and a name (1 to 60) are required');
	for (const k of ['site', 'portal', 'room', 'sitting', 'generation', 'seat']) {
		if (typeof claims[k] !== 'string' || claims[k] === '') throw new TypeError(`createSeatTicket: ${k} is required`);
	}
	if (!Number.isSafeInteger(claims.incarnation) || claims.incarnation < 1) throw new TypeError('createSeatTicket: incarnation must be a positive integer');
	if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) throw new TypeError('createSeatTicket: expiresInSeconds must be a positive number');
	const iat = Math.floor(Date.now() / 1000);
	const payload = {
		iss: claims.site,
		aud: claims.portal,
		room: claims.room,
		sitting: claims.sitting,
		generation: claims.generation,
		seat: claims.seat,
		inc: claims.incarnation,
		sub: claims.person,
		name,
		mod: claims.moderate === true,
		iat,
		exp: iat + Math.ceil(expiresInSeconds)
	};
	const body = `${HEADER}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
	return `${body}.${sign(body, ticketSecret(siteKey))}`;
}

/** @param {string} part */
const readPart = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/**
 * Who a ticket says issued it, before it is checked, to find the key to check it with. Never throws.
 * @param {unknown} token
 * @returns {string|null} the issuing site's id
 */
export function ticketIssuer(token) {
	try {
		if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
		const iss = readPart(token.split('.')[1])?.iss;
		return typeof iss === 'string' ? iss : null;
	} catch {
		return null;
	}
}

/**
 * Check a seat ticket's signature and expiry. The caller checks it is current: this Portal, the room, the
 * sitting, the generation, the seat's incarnation. Never throws.
 * @param {unknown} token
 * @param {string} secret - the `ticketSecret` of the issuing site's key
 * @returns {{ site: string, portal: string, room: string, sitting: string, generation: string, seat: string, incarnation: number, person: string, name: string, moderate: boolean } | null}
 */
export function verifySeatTicket(token, secret) {
	try {
		if (!isSecret(secret) || typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
		const parts = token.split('.');
		if (parts.length !== 3) return null;
		if (readPart(parts[0])?.alg !== 'HS256') return null;
		const given = Buffer.from(parts[2]);
		const expected = Buffer.from(sign(`${parts[0]}.${parts[1]}`, secret));
		if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
		const c = readPart(parts[1]);
		if (!c || !Number.isFinite(c.exp) || c.exp <= Date.now() / 1000) return null;
		const name = cleanName(c.name);
		if (name === null || !isUserId(c.sub) || !Number.isSafeInteger(c.inc)) return null;
		for (const k of ['iss', 'aud', 'room', 'sitting', 'generation', 'seat']) if (typeof c[k] !== 'string' || c[k] === '') return null;
		return { site: c.iss, portal: c.aud, room: c.room, sitting: c.sitting, generation: c.generation, seat: c.seat, incarnation: c.inc, person: c.sub, name, moderate: c.mod === true };
	} catch {
		return null;
	}
}
