/**
 * The pieces of an OAuth sign-in that do not depend on a provider: the state and PKCE values, the one short-lived cookie that
 * keeps them while the person is at the provider, cookie text, and the rule for where the person goes afterwards. Pure.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const FLOW_COOKIE = 'portal_oauth';
export const FLOW_MS = 10 * 60 * 1000;
/** Where a sign-in ends when it names nowhere. */
export const DEFAULT_NEXT = '/tables';

/** A new sign-in's state and PKCE verifier: 256 random bits each. */
export const newFlow = () => ({ state: randomBytes(32).toString('base64url'), verifier: randomBytes(32).toString('base64url') });

/** RFC 7636's S256 challenge of a verifier. @param {string} verifier */
export const challengeOf = (verifier) => createHash('sha256').update(verifier).digest('base64url');

/** Whether two state values are the same, in constant time (both are hashed first, so their lengths show nothing). @param {unknown} a @param {unknown} b */
export function sameState(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string' || a === '' || b === '') return false;
	return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/**
 * Where to send the person after sign-in: a path on this Portal, or the default. Anything with a scheme, a host, a protocol-relative
 * `//`, a backslash or a control character is not a path of ours.
 * @param {unknown} next
 */
export function safeNext(next) {
	if (typeof next !== 'string' || next.length === 0 || next.length > 512) return DEFAULT_NEXT;
	if (!next.startsWith('/') || next.startsWith('//') || /[\\\p{Cc}]/u.test(next)) return DEFAULT_NEXT;
	try {
		const url = new URL(next, 'http://portal.invalid');
		// Checked again once normalised: `/.//evil.test` is the path `//evil.test`, which a browser reads as another host.
		const path = url.pathname + url.search + url.hash;
		return url.origin === 'http://portal.invalid' && !path.startsWith('//') ? path : DEFAULT_NEXT;
	} catch {
		return DEFAULT_NEXT;
	}
}

/**
 * What the flow cookie holds. It is not signed: it binds the sign-in to this browser, and nothing in it is trusted beyond that. Where to
 * go afterwards is checked again when it is used, the redirect address is made again from the Portal's own, and the expiry is held to
 * `FLOW_MS` from now.
 * @typedef {{ provider: string, state: string, verifier: string, next: string, expires: number }} Flow
 */

/** @param {Flow} flow */
export const encodeFlow = (flow) => Buffer.from(JSON.stringify(flow)).toString('base64url');

/** @param {unknown} value @returns {Flow|null} */
export function decodeFlow(value) {
	if (typeof value !== 'string' || value.length > 2048) return null;
	try {
		const flow = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
		const text = ['provider', 'state', 'verifier', 'next'];
		return flow && text.every((k) => typeof flow[k] === 'string') && Number.isFinite(flow.expires) ? flow : null;
	} catch {
		return null;
	}
}

/** The value of one cookie of a `Cookie` header. @param {string|null|undefined} header @param {string} name */
export function readCookie(header, name) {
	for (const part of (header ?? '').split(';')) {
		const at = part.indexOf('=');
		if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
	}
	return undefined;
}

/** A `Set-Cookie` value. @param {string} name @param {string} value @param {{ path: string, maxAge: number, sameSite: 'Strict'|'Lax', secure: boolean }} options */
export const setCookie = (name, value, { path, maxAge, sameSite, secure }) => `${name}=${value}; Path=${path}; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
