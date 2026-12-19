/**
 * itch.io, behind the same interface as Google's. The flow is the authorization code with PKCE, as the Dimm City site already uses it
 * with itch.io (itch.io's OAuth application takes no client secret): the person is sent to `itch.io/user/oauth` with scope `profile:me`,
 * the code is traded at `api.itch.io/oauth/token`, and who the person is comes from `api.itch.io/profile` with that token, which is then
 * revoked (`api.itch.io/oauth/revoke`, as the site does: an itch.io token does not end by itself soon) and kept nowhere. Only the
 * account's number and display name are read.
 */

const AUTHORIZE = 'https://itch.io/user/oauth';
const API = 'https://api.itch.io';
const TIMEOUT_MS = 5000;

/** @param {{ settings: { clientId: string }, redirectUri: string, state: string, challenge: string }} of */
export function start({ settings, redirectUri, state, challenge }) {
	const url = new URL(AUTHORIZE);
	url.search = new URLSearchParams({ client_id: settings.clientId, scope: 'profile:me', redirect_uri: redirectUri, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state }).toString();
	return url.toString();
}

/**
 * @param {{ settings: { clientId: string }, code: string, verifier: string, redirectUri: string }} of
 * @param {typeof fetch} [fetcher]
 * @returns {Promise<{ subject: string, name: string }|null>}
 */
export async function finish({ settings, code, verifier, redirectUri }, fetcher = fetch) {
	try {
		const token = await fetcher(`${API}/oauth/token`, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri, client_id: settings.clientId }).toString(),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
		if (!token.ok) return null;
		const access = (await token.json())?.access_token;
		if (typeof access !== 'string' || access === '') return null;
		const me = await fetcher(`${API}/profile`, { headers: { authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }).finally(() => revoke(settings.clientId, access, fetcher));
		if (!me.ok) return null;
		const user = (await me.json())?.user;
		if (!Number.isSafeInteger(user?.id) || user.id < 1) return null;
		const name = typeof user.display_name === 'string' && user.display_name ? user.display_name : typeof user.username === 'string' ? user.username : '';
		return { subject: String(user.id), name };
	} catch {
		return null;
	}
}

/**
 * Ends a token: one try, and whether it worked changes nothing for the sign-in.
 * @param {string} clientId @param {string} token @param {typeof fetch} fetcher
 */
async function revoke(clientId, token, fetcher) {
	try {
		await fetcher(`${API}/oauth/revoke`, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ token, client_id: clientId }).toString(),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch {
		// nothing of it is logged: the request holds the token
	}
}
