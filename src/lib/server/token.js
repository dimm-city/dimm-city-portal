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
