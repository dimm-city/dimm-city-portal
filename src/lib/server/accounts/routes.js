/**
 * The two addresses a sign-in passes through, which are navigations and not commands: `GET /accounts/<provider>/start` sends the person
 * to the provider, `GET /accounts/<provider>/callback` is where the provider sends them back. Everything else about an account
 * (who am I, rename, sign out, claim, the providers' settings) is a command that passes `authorize`.
 */

import { FLOW_COOKIE, FLOW_MS, readCookie, setCookie } from './oauth.js';
import { PROVIDERS } from './providers.js';
import { SIGNIN_MS } from '../signins.js';

/** The cookie that stands for a signed-in person's session. */
export const PERSON_COOKIE = 'portal_person';
/** Where a failed sign-in lands. */
const FAILED = '/account?signin=failed';

/**
 * @param {{ accounts: Awaited<ReturnType<typeof import('./service.js').createAccounts>>, signInWait: (headers: Headers, address: string|undefined) => number }} deps
 * @returns {(request: Request, parts: string[], where: { base: string, origin: string, address?: string }) => Promise<Response|null>}
 */
export function createAccountRoutes({ accounts, signInWait }) {
	/** @param {string} to @param {string[]} cookies */
	const redirect = (to, cookies = []) => {
		const headers = new Headers({ location: to, 'cache-control': 'no-store' });
		for (const c of cookies) headers.append('set-cookie', c);
		return new Response(null, { status: 303, headers });
	};
	return async function accountRoutes(request, parts, { base, origin, address }) {
		const [, provider, step] = parts;
		if (parts[0] !== 'accounts' || parts.length !== 3 || !(provider in PROVIDERS) || !['start', 'callback'].includes(step)) return null;
		if (request.method !== 'GET') return new Response(JSON.stringify({ ok: false, error: 'That method is not used here.' }), { status: 405, headers: { allow: 'GET', 'content-type': 'application/json' } });
		const secure = origin.startsWith('https:');
		const flowCookie = (/** @type {string} */ value, /** @type {number} */ maxAge) => setCookie(FLOW_COOKIE, value, { path: `${base}/accounts`, maxAge, sameSite: 'Lax', secure });
		const wait = signInWait(request.headers, address);
		if (wait) return new Response(JSON.stringify({ ok: false, error: 'Too many sign-ins from here. Try again in a moment.', retryAfterMs: wait }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': String(Math.ceil(wait / 1000)) } });
		const url = new URL(request.url);
		const redirectUri = `${origin}${base}/accounts/${provider}/callback`;
		if (step === 'start') {
			const begun = accounts.begin(provider, { redirectUri, next: url.searchParams.get('next') });
			// The flow cookie is Lax, not Strict: the provider's redirect back is a cross-site navigation, which Strict would not carry.
			return begun ? redirect(begun.url, [flowCookie(begun.flow, FLOW_MS / 1000)]) : redirect('/account?signin=off');
		}
		const done = await accounts.complete(provider, {
			flow: readCookie(request.headers.get('cookie'), FLOW_COOKIE),
			state: url.searchParams.get('state'),
			code: url.searchParams.get('code'),
			denied: url.searchParams.has('error'),
			redirectUri
		});
		const cleared = flowCookie('', 0);
		if ('error' in done) return redirect(FAILED, [cleared]);
		// A sign-in ends the session this browser had: a token is never carried from one sign-in to the next.
		// If the old one cannot be ended, the new token is not given out: the sign-in fails, and the old session stays the only one.
		try {
			await accounts.signIns.drop(readCookie(request.headers.get('cookie'), PERSON_COOKIE));
		} catch (e) {
			console.error('Portal could not end a sign-in', e);
			return redirect(FAILED, [cleared]);
		}
		return redirect(done.next, [cleared, setCookie(PERSON_COOKIE, done.token, { path: '/', maxAge: SIGNIN_MS / 1000, sameSite: 'Strict', secure })]);
	};
}
