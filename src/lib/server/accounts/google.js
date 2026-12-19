/**
 * Google, behind the interface the tests replace: `start` makes the address to send the person to, `finish` trades the code for who
 * the person is. The flow is the authorization code with PKCE and Google's OpenID Connect endpoints, scope `openid profile`. Who the
 * person is comes from Google's userinfo endpoint, asked with the access token Google's token endpoint just gave over TLS; the token is
 * discarded at once and none is kept. (Reading the id token instead would add its signature, issuer, audience, expiry and nonce checks
 * for no gain: the userinfo answer is the same facts, from Google, for this token.) Nothing here logs a secret, a code or a token.
 */

const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo';
const TIMEOUT_MS = 5000;

/** @param {{ settings: { clientId: string }, redirectUri: string, state: string, challenge: string }} of */
export function start({ settings, redirectUri, state, challenge }) {
	const url = new URL(AUTHORIZE);
	url.search = new URLSearchParams({ client_id: settings.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid profile', state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' }).toString();
	return url.toString();
}

/**
 * @param {{ settings: { clientId: string, clientSecret?: string }, code: string, verifier: string, redirectUri: string }} of
 * @param {typeof fetch} [fetcher]
 * @returns {Promise<{ subject: string, name: string }|null>}
 */
export async function finish({ settings, code, verifier, redirectUri }, fetcher = fetch) {
	try {
		const token = await fetcher(TOKEN, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri, client_id: settings.clientId, client_secret: settings.clientSecret ?? '' }).toString(),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
		if (!token.ok) return null;
		const access = (await token.json())?.access_token;
		if (typeof access !== 'string' || access === '') return null;
		const info = await fetcher(USERINFO, { headers: { authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
		if (!info.ok) return null;
		const who = await info.json();
		return typeof who?.sub === 'string' && who.sub !== '' ? { subject: who.sub, name: typeof who.name === 'string' ? who.name : '' } : null;
	} catch {
		// Nothing of `e` is logged: a request error can carry the address, which holds the code.
		return null;
	}
}
