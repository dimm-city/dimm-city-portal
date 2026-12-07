/**
 * The token a host site gives its signed-in users so the hub knows who they are: a plain HS256
 * JWT (`sub`, `name`, `iat`, `exp`). The site's server creates it, the client passes it on as
 * `config.authToken`, and the hub verifies it with the same secret.
 *
 * This module imports nothing but `node:crypto`, so a site's server code can use it without
 * loading Socket.IO.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
const DEFAULT_EXPIRES_IN_SECONDS = 12 * 60 * 60;
const MAX_ID_LENGTH = 255;
const MAX_NAME_LENGTH = 200;
const MAX_TOKEN_LENGTH = 4096;

/**
 * @param {string} data
 * @param {string} secret
 */
function sign(data, secret) {
	return createHmac('sha256', secret).update(data).digest('base64url');
}

/** @param {unknown} secret */
const isSecret = (secret) => typeof secret === 'string' && secret.length > 0;

/** @param {unknown} id */
const isUserId = (id) => typeof id === 'string' && id.length >= 1 && id.length <= MAX_ID_LENGTH;

/**
 * Create a token for a signed-in user. Call it on the server only: whoever holds the secret can
 * be anyone.
 * @param {{ id: string, name?: string }} user - `id` is what identifies the user from one device to the next (1 to 255 characters). `name` is carried along (its first 200 characters).
 * @param {string} secret - The secret shared with the hub (`authSecret`).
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
		throw new TypeError('createPortalToken: user.id must be a string of 1 to 255 characters');
	}
	if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
		throw new TypeError('createPortalToken: expiresInSeconds must be a positive number');
	}
	const iat = Math.floor(Date.now() / 1000);
	const payload = {
		sub: user.id,
		name: typeof user.name === 'string' ? user.name.slice(0, MAX_NAME_LENGTH) : '',
		iat,
		exp: iat + Math.ceil(expiresInSeconds)
	};
	const body = `${HEADER}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
	return `${body}.${sign(body, secret)}`;
}

/**
 * Check a token. Never throws.
 * @param {unknown} token
 * @param {string} secret
 * @returns {{ id: string, name: string } | null} The user, or null when the token is malformed, was
 *   signed with another secret or another algorithm, was changed, or has expired.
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
		if (!isUserId(claims.sub)) return null;
		return { id: claims.sub, name: typeof claims.name === 'string' ? claims.name : '' };
	} catch {
		return null;
	}
}
