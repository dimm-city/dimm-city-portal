import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as google from '../../../src/lib/server/accounts/google.js';
import * as itch from '../../../src/lib/server/accounts/itch.js';
import { DEFAULT_NEXT, challengeOf, decodeFlow, encodeFlow, newFlow, readCookie, safeNext, sameState, setCookie } from '../../../src/lib/server/accounts/oauth.js';
import { memorySessions } from '../../../src/lib/server/accounts/sessions.js';
import { cleanPersonName } from '../../../src/lib/server/accounts/people.js';

/** A fetch that answers from a script and records what it was asked: nothing reaches the network. */
function scripted(...answers) {
	const asked = [];
	const fetcher = async (url, init = {}) => {
		asked.push({ url: String(url), init });
		const next = answers.shift();
		if (next instanceof Error) throw next;
		return { ok: next.status === undefined || next.status < 400, status: next.status ?? 200, json: async () => next.body };
	};
	return { fetcher, asked };
}

describe('the two provider modules, with no network', () => {
	const of = { settings: { clientId: 'gid', clientSecret: 'gs' }, code: 'the-code', verifier: 'the-verifier', redirectUri: 'https://p.test/api/accounts/google/callback' };

	test('Google: the address asks for scope openid profile, the code flow, state and an S256 challenge', () => {
		const url = new URL(google.start({ settings: { clientId: 'gid' }, redirectUri: of.redirectUri, state: 'st', challenge: 'ch' }));
		assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
		assert.deepEqual(Object.fromEntries(url.searchParams), { client_id: 'gid', redirect_uri: of.redirectUri, response_type: 'code', scope: 'openid profile', state: 'st', code_challenge: 'ch', code_challenge_method: 'S256', prompt: 'select_account' });
	});

	test('Google: the code and verifier are traded for a token, the token is used once for userinfo, and only the subject and name come out', async () => {
		const { fetcher, asked } = scripted({ body: { access_token: 'tok', id_token: 'ignored', scope: 'openid' } }, { body: { sub: '123', name: 'Alice A', email: 'a@x.test', picture: 'u' } });
		const who = await google.finish(of, fetcher);
		assert.deepEqual(who, { subject: '123', name: 'Alice A' });
		assert.equal(asked[0].url, 'https://oauth2.googleapis.com/token');
		const form = new URLSearchParams(asked[0].init.body);
		assert.deepEqual(Object.fromEntries(form), { grant_type: 'authorization_code', code: 'the-code', code_verifier: 'the-verifier', redirect_uri: of.redirectUri, client_id: 'gid', client_secret: 'gs' });
		assert.equal(asked[1].url, 'https://openidconnect.googleapis.com/v1/userinfo');
		assert.equal(asked[1].init.headers.authorization, 'Bearer tok');
		assert.ok(!JSON.stringify(who).includes('a@x.test') && !JSON.stringify(who).includes('tok'), 'no address, no token');
	});

	test('Google: a refusal, a missing token, a missing subject, a thrown error and a hostile answer are all nobody', async () => {
		for (const answers of [[{ status: 400, body: {} }], [{ body: {} }], [{ body: { access_token: 'tok' } }, { status: 401, body: {} }], [{ body: { access_token: 'tok' } }, { body: { name: 'x' } }], [{ body: { access_token: 'tok' } }, { body: { sub: 5 } }], [new Error('boom code=the-code')], [{ body: null }]]) {
			assert.equal(await google.finish(of, scripted(...answers).fetcher), null, JSON.stringify(answers));
		}
	});

	test('itch.io: the address asks for profile:me with the code flow and PKCE; no secret is part of it', () => {
		const url = new URL(itch.start({ settings: { clientId: 'iid' }, redirectUri: 'https://p.test/cb', state: 'st', challenge: 'ch' }));
		assert.equal(url.origin + url.pathname, 'https://itch.io/user/oauth');
		assert.deepEqual(Object.fromEntries(url.searchParams), { client_id: 'iid', scope: 'profile:me', redirect_uri: 'https://p.test/cb', response_type: 'code', code_challenge: 'ch', code_challenge_method: 'S256', state: 'st' });
	});

	test('itch.io: the token is traded and used for the profile; the subject is the account\u2019s number, the name its display name', async () => {
		const { fetcher, asked } = scripted({ body: { access_token: 'tok' } }, { body: { user: { id: 42, username: 'ito', display_name: 'Ito D' } } });
		assert.deepEqual(await itch.finish({ settings: { clientId: 'iid' }, code: 'c', verifier: 'v', redirectUri: 'https://p.test/cb' }, fetcher), { subject: '42', name: 'Ito D' });
		assert.equal(asked[0].url, 'https://api.itch.io/oauth/token');
		assert.deepEqual(Object.fromEntries(new URLSearchParams(asked[0].init.body)), { grant_type: 'authorization_code', code: 'c', code_verifier: 'v', redirect_uri: 'https://p.test/cb', client_id: 'iid' });
		assert.equal(asked[1].url, 'https://api.itch.io/profile');
		const plain = scripted({ body: { access_token: 'tok' } }, { body: { user: { id: 7, username: 'seven' } } });
		assert.deepEqual(await itch.finish({ settings: { clientId: 'iid' }, code: 'c', verifier: 'v', redirectUri: 'r' }, plain.fetcher), { subject: '7', name: 'seven' });
		for (const answers of [[{ status: 500, body: {} }], [{ body: { access_token: 'tok' } }, { body: { user: { id: 'x' } } }], [{ body: { access_token: 'tok' } }, { body: {} }], [new Error('x')]]) {
			assert.equal(await itch.finish({ settings: { clientId: 'i' }, code: 'c', verifier: 'v', redirectUri: 'r' }, scripted(...answers).fetcher), null);
		}
	});
});

describe('the sign-in\u2019s own rules, pure', () => {
	test('state and verifier are 256 random bits, different each time; the challenge is the S256 of the verifier', () => {
		const a = newFlow();
		const b = newFlow();
		assert.notEqual(a.state, b.state);
		assert.notEqual(a.verifier, b.verifier);
		assert.equal(Buffer.from(a.state, 'base64url').length, 32);
		// RFC 7636, appendix B
		assert.equal(challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
	});

	test('states are compared whole: equal ones match, nothing else does, and empty or missing ones never do', () => {
		assert.equal(sameState('abc', 'abc'), true);
		for (const [x, y] of [['abc', 'abd'], ['abc', 'abcd'], ['', ''], [undefined, undefined], ['a', null], [1, 1]]) assert.equal(sameState(x, y), false);
	});

	test('the redirect target is a path on this Portal or the default', () => {
		for (const ok of ['/', '/tables', '/tables/c12?x=1#y', '/account']) assert.equal(safeNext(ok), ok);
		for (const bad of [undefined, null, 5, '', 'tables', '//evil.test', '///evil.test', '/\\evil.test', 'https://evil.test/', 'http:evil', 'javascript:alert(1)', '/a\nb', '/a\u0000b', '/' + 'a'.repeat(513)]) assert.equal(safeNext(bad), DEFAULT_NEXT, String(bad));
	});

	test('the flow cookie round-trips and refuses damage', () => {
		const flow = { provider: 'google', state: 's', verifier: 'v', next: '/x', redirectUri: 'r', expires: 5 };
		assert.deepEqual(decodeFlow(encodeFlow(flow)), flow);
		for (const bad of [undefined, '', 'x', 'e30', encodeFlow({ ...flow, expires: 'soon' }), Buffer.from('[1]').toString('base64url'), 'a'.repeat(3000)]) assert.equal(decodeFlow(bad), null);
	});

	test('cookies are read by name and written HttpOnly', () => {
		assert.equal(readCookie('a=1; portal_oauth=xyz; b=2', 'portal_oauth'), 'xyz');
		assert.equal(readCookie('xportal_oauth=1', 'portal_oauth'), undefined);
		assert.equal(readCookie(null, 'a'), undefined);
		assert.equal(setCookie('n', 'v', { path: '/', maxAge: 5, sameSite: 'Strict', secure: true }), 'n=v; Path=/; HttpOnly; SameSite=Strict; Max-Age=5; Secure');
	});

	test('sessions: only a hash is kept, 12 hours, dropped on request, a person\u2019s all at once', () => {
		let now = 1000;
		const sessions = memorySessions(() => now);
		const { token, key } = sessions.add('u1');
		assert.notEqual(token, key);
		assert.equal(sessions.find(token)?.person, 'u1');
		assert.equal(sessions.find(key), null, 'the hash is not the credential');
		assert.equal(sessions.find(undefined), null);
		now += 12 * 3600 * 1000 - 1;
		assert.ok(sessions.find(token));
		now += 2;
		assert.equal(sessions.find(token), null);
		const a = sessions.add('u2');
		const b = sessions.add('u2');
		assert.equal(sessions.drop(a.token), a.key);
		assert.equal(sessions.drop(a.token), null);
		sessions.dropPerson('u2');
		assert.equal(sessions.find(b.token), null);
	});

	test('a display name is 1 to 60 characters without control characters', () => {
		assert.equal(cleanPersonName('  A  B \n'), 'A B');
		assert.equal(cleanPersonName('x'.repeat(60))?.length, 60);
		for (const bad of ['', '   ', 'x'.repeat(61), 4, null, '\u0000']) assert.equal(cleanPersonName(bad), null);
	});
});
