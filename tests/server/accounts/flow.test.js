import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { removeTmpDirs } from '../storeFixtures.js';
import { startAccounts, stubProvider } from './fixtures.js';
import { challengeOf, encodeFlow } from '../../../src/lib/server/accounts/oauth.js';

const open = [];
after(async () => {
	for (const t of open) await t.close();
	await removeTmpDirs();
});
async function accounts(options, stubs) {
	const t = await startAccounts(options, stubs);
	open.push(t);
	return t;
}

describe('the sign-in flow', () => {
	test('start sends the person to the provider with a state and an S256 challenge, and keeps the verifier in one HttpOnly Lax cookie', async () => {
		const t = await accounts();
		await t.turnOn();
		const started = await t.http('GET', '/accounts/google/start?next=/tables/c12');
		assert.equal(started.status, 303);
		const to = new URL(started.location);
		assert.equal(to.origin, 'https://provider.test');
		const cookie = started.set.find((c) => c.startsWith('portal_oauth='));
		assert.match(cookie, /HttpOnly/);
		assert.match(cookie, /SameSite=Lax/);
		assert.match(cookie, /Max-Age=600/);
		const flow = JSON.parse(Buffer.from(cookie.split('=')[1].split(';')[0], 'base64url').toString());
		assert.equal(to.searchParams.get('state'), flow.state);
		assert.equal(to.searchParams.get('code_challenge'), challengeOf(flow.verifier));
		assert.ok(flow.state.length >= 43 && flow.verifier.length >= 43, '256 random bits each');
		assert.equal(flow.next, '/tables/c12');
		assert.equal(t.google.started[0].redirectUri, 'http://portal.test/api/accounts/google/callback');
		assert.ok(!JSON.stringify(t.google.started).includes('gsecret-value'), 'the secret is not given to the address maker');
	});

	test('the callback signs the person in: an HttpOnly, SameSite=Strict session cookie of 12 hours, of which only a hash is kept, and the provider is given the verifier', async () => {
		const t = await accounts();
		await t.turnOn();
		const { back, started } = await t.signIn('google', { next: '/tables' });
		assert.equal(back.status, 303);
		assert.equal(back.location, '/tables');
		const session = back.set.find((c) => c.startsWith('portal_person='));
		assert.match(session, /HttpOnly/);
		assert.match(session, /SameSite=Strict/);
		assert.match(session, /Max-Age=43200/);
		assert.match(session, /Path=\/(;|$)/);
		assert.ok(back.set.some((c) => c.startsWith('portal_oauth=;') && /Max-Age=0/.test(c)), 'the flow cookie is cleared');
		const flow = JSON.parse(Buffer.from(started.cookies.portal_oauth.split('=')[1], 'base64url').toString());
		assert.equal(t.google.finished[0].verifier, flow.verifier);
		assert.equal(t.google.finished[0].code, 'code-1');
		assert.deepEqual({ ...t.google.finished[0].settings }, { clientId: 'gid', clientSecret: 'gsecret-value' });
		// who am I
		const me = await t.http('GET', '/accounts/me', { cookie: session.split(';')[0] });
		assert.equal(me.status, 200);
		assert.deepEqual(me.body, { ok: true, name: 'Alice', provider: 'Google' });
	});

	test('a person is a row of the Portal\u2019s own: a made id, the provider and its id, a name; no email, no token; a second provider is a second person', async () => {
		const t = await accounts();
		await t.turnOn('google');
		await t.turnOn('itch');
		t.google.who = { subject: 'same', name: 'Alice' };
		t.itch.who = { subject: 'same', name: 'Alice' };
		const a = await t.signIn('google');
		const b = await t.signIn('itch');
		const again = await t.signIn('google', { code: 'code-2' });
		const file = JSON.parse(await fs.readFile(path.join(t.directory, 'people.json'), 'utf8'));
		assert.equal(file.people.length, 2, 'nobody is matched by name, or by the provider\u2019s id alone');
		assert.deepEqual(Object.keys(file.people[0]).sort(), ['createdAt', 'id', 'name', 'provider', 'subject']);
		for (const p of file.people) assert.ok(/^u[0-9a-f]{32}$/.test(p.id) && !p.id.includes('same'), 'an id made by the Portal, not the provider\u2019s');
		assert.notEqual(file.people[0].id, file.people[1].id);
		assert.equal(again.cookie.startsWith('portal_person='), true);
		const first = await t.http('GET', '/accounts/rooms', { cookie: a.cookie });
		assert.equal(first.status, 200);
		assert.equal((await fs.stat(path.join(t.directory, 'people.json'))).mode & 0o777, 0o600);
		assert.ok(!(await fs.readFile(path.join(t.directory, 'people.json'), 'utf8')).includes('gsecret'));
		assert.ok(b.cookie);
	});

	test('a name the person chose is not overwritten by the provider at the next sign-in; a name is 1 to 60 characters', async () => {
		const t = await accounts();
		await t.turnOn();
		const { cookie } = await t.signIn();
		assert.equal((await t.http('PATCH', '/accounts/me', { cookie, body: { name: '  Bo  ' } })).body.name, 'Bo');
		for (const name of ['', '   ', 'x'.repeat(61), 7, null]) assert.equal((await t.http('PATCH', '/accounts/me', { cookie, body: { name } })).status, 400, JSON.stringify(name));
		assert.equal((await t.http('PATCH', '/accounts/me', { cookie, body: { name: 'x'.repeat(60) } })).status, 200);
		await t.http('PATCH', '/accounts/me', { cookie, body: { name: 'Bo' } });
		const second = await t.signIn('google', { code: 'c2' });
		assert.equal((await t.http('GET', '/accounts/me', { cookie: second.cookie })).body.name, 'Bo');
	});

	test('sign-out ends the session: the cookie is cleared and stops working', async () => {
		const t = await accounts();
		await t.turnOn();
		const { cookie } = await t.signIn();
		const out = await t.http('DELETE', '/accounts/me', { cookie });
		assert.equal(out.status, 200);
		assert.match(out.set[0], /^portal_person=;.*Max-Age=0/);
		assert.equal((await t.http('GET', '/accounts/me', { cookie })).status, 401);
	});

	test('a write with the cookie from another origin (or none) is refused, as the operator\u2019s is', async () => {
		const t = await accounts();
		await t.turnOn();
		const { cookie } = await t.signIn();
		for (const origin of ['http://evil.test', null]) {
			assert.equal((await t.http('PATCH', '/accounts/me', { cookie, origin, body: { name: 'Eve' } })).status, 403);
			assert.equal((await t.http('DELETE', '/accounts/me', { cookie, origin })).status, 403);
			assert.equal((await t.http('POST', '/accounts/claim', { cookie, origin, body: { seats: [] } })).status, 403);
		}
		assert.equal((await t.http('GET', '/accounts/me', { cookie })).body.name, 'Alice', 'still signed in, and unchanged');
		const proxied = await t.http('PATCH', '/accounts/me', { cookie, origin: 'https://portal.test', headers: { 'x-forwarded-proto': 'https' }, body: { name: 'Via proxy' } });
		assert.equal(proxied.status, 200);
	});

	test('the callback refuses a missing or wrong state, a missing cookie, another provider\u2019s cookie, an expired flow and a flow used twice', async () => {
		const t = await accounts();
		await t.turnOn('google');
		await t.turnOn('itch');
		const start = async (p = 'google') => {
			const s = await t.http('GET', `/accounts/${p}/start`);
			return { cookie: s.cookies.portal_oauth, state: new URL(s.location).searchParams.get('state') };
		};
		const failed = (r) => r.status === 303 && r.location === '/account?signin=failed' && !r.cookies.portal_person;
		let s = await start();
		assert.ok(failed(await t.http('GET', '/accounts/google/callback?code=c', { cookie: s.cookie })), 'no state');
		assert.ok(failed(await t.http('GET', '/accounts/google/callback?code=c&state=wrong', { cookie: s.cookie })), 'wrong state');
		assert.ok(failed(await t.http('GET', `/accounts/google/callback?code=c&state=${s.state}`)), 'no cookie');
		assert.ok(failed(await t.http('GET', `/accounts/itch/callback?code=c&state=${s.state}`, { cookie: s.cookie })), 'another provider\u2019s callback');
		assert.ok(failed(await t.http('GET', `/accounts/google/callback?code=c&state=${s.state.slice(0, -1)}${s.state.endsWith('A') ? 'B' : 'A'}`, { cookie: s.cookie })), 'one character off');
		assert.equal(t.google.finished.length, 0, 'the provider was never asked for any of them');
		// an expired flow
		const flow = JSON.parse(Buffer.from(s.cookie.split('=')[1], 'base64url').toString());
		const expired = `portal_oauth=${encodeFlow({ ...flow, expires: Date.now() - 1 })}`;
		assert.ok(failed(await t.http('GET', `/accounts/google/callback?code=c&state=${s.state}`, { cookie: expired })));
		// used twice: the second is refused though the cookie and state are right
		s = await start();
		const first = await t.http('GET', `/accounts/google/callback?code=c&state=${s.state}`, { cookie: s.cookie });
		assert.ok(first.cookies.portal_person);
		assert.ok(failed(await t.http('GET', `/accounts/google/callback?code=c&state=${s.state}`, { cookie: s.cookie })));
		assert.equal(t.google.finished.length, 1);
		// the provider refused the person (access_denied)
		s = await start();
		assert.ok(failed(await t.http('GET', `/accounts/google/callback?error=access_denied&state=${s.state}`, { cookie: s.cookie })));
		// the provider said it could not tell who it was
		s = await start();
		t.google.who = null;
		assert.ok(failed(await t.http('GET', `/accounts/google/callback?code=c&state=${s.state}`, { cookie: s.cookie })));
	});

	test('the person goes only to a path on this Portal afterwards', async () => {
		const t = await accounts();
		await t.turnOn();
		const wanted = [
			['/tables/c12?x=1#y', '/tables/c12?x=1#y'],
			['//evil.test/x', '/tables'],
			['https://evil.test', '/tables'],
			['/\\evil.test', '/tables'],
			['/%0d%0aSet-Cookie: x=y', '/%0d%0aSet-Cookie:%20x=y'],
			['javascript:alert(1)', '/tables'],
			['evil', '/tables'],
			['/a\tb', '/tables'],
			['/' + 'a'.repeat(600), '/tables']
		];
		for (const [next, goes] of wanted) {
			const { back } = await t.signIn('google', { next, code: `c-${next.length}` });
			assert.equal(back.location, goes, next);
			assert.ok(!/^[a-z]+:/i.test(back.location ?? '') && !back.location?.startsWith('//'));
		}
	});

	test('a provider turned off refuses a sign-in already under way, one turned off while its answer is awaited too; and start on a provider that is off goes nowhere', async () => {
		const t = await accounts();
		await t.turnOn();
		const s = await t.http('GET', '/accounts/google/start');
		const state = new URL(s.location).searchParams.get('state');
		assert.equal((await t.asOperator('DELETE', '/accounts/providers/google')).status, 200);
		const back = await t.http('GET', `/accounts/google/callback?code=c&state=${state}`, { cookie: s.cookies.portal_oauth });
		assert.equal(back.location, '/account?signin=failed');
		assert.equal(back.cookies.portal_person, undefined);
		assert.equal(t.google.finished.length, 0);
		const off = await t.http('GET', '/accounts/google/start');
		assert.equal(off.location, '/account?signin=off');
		assert.equal(off.cookies.portal_oauth, undefined);
		// turned off while the provider's answer is being awaited
		await t.turnOn();
		const s2 = await t.http('GET', '/accounts/google/start');
		const state2 = new URL(s2.location).searchParams.get('state');
		let release;
		t.google.gate = new Promise((r) => (release = r));
		const pending = t.http('GET', `/accounts/google/callback?code=c&state=${state2}`, { cookie: s2.cookies.portal_oauth });
		while (t.google.finished.length === 0) await new Promise((r) => setTimeout(r, 5));
		await t.asOperator('DELETE', '/accounts/providers/google');
		release();
		const late = await pending;
		assert.equal(late.location, '/account?signin=failed');
		assert.equal(late.cookies.portal_person, undefined);
		const people = await fs.readFile(path.join(t.directory, 'people.json'), 'utf8').catch(() => '{"people":[]}');
		assert.equal(JSON.parse(people).people.length, 0, 'nobody was made');
	});

	test('the sign-in is throttled by address, as the operator\u2019s is', async () => {
		const t = await accounts({ limits: { joinSession: { burst: 2, perSecond: 0.001 } } });
		await t.turnOn();
		const go = () => t.http('GET', '/accounts/google/start', { address: '10.0.0.9' });
		assert.equal((await go()).status, 303);
		assert.equal((await go()).status, 303);
		const limited = await go();
		assert.equal(limited.status, 429);
		assert.ok(limited.body.retryAfterMs > 0);
		assert.equal((await t.http('GET', '/accounts/google/start', { address: '10.0.0.10' })).status, 303, 'another address is not held back');
	});

	test('an address that reads "undefined" is an address like any other, and is throttled', async () => {
		const t = await accounts({ limits: { joinSession: { burst: 1, perSecond: 0.001 }, address: () => 'undefined' } });
		await t.turnOn();
		const go = () => t.http('GET', '/accounts/google/start', { address: '10.0.0.9' });
		assert.equal((await go()).status, 303);
		assert.equal((await go()).status, 429);
	});

	test('a failure never shows what the provider gave: the secret and the code are in no answer', async () => {
		const t = await accounts();
		await t.turnOn();
		const logged = [];
		const original = console.error;
		console.error = (...a) => logged.push(a.join(' '));
		try {
			const { back } = await t.signIn('google', { code: 'the-code-xyz' });
			t.google.who = null;
			const s = await t.http('GET', '/accounts/google/start');
			const failed = await t.http('GET', `/accounts/google/callback?code=the-code-xyz&state=${new URL(s.location).searchParams.get('state')}`, { cookie: s.cookies.portal_oauth });
			for (const text of [JSON.stringify(back), JSON.stringify(failed), logged.join('\n')]) {
				assert.ok(!text.includes('gsecret-value') && !text.includes('the-code-xyz'));
			}
		} finally {
			console.error = original;
		}
	});

	test('stubProvider has no network: itch.io and Google are stand-ins', () => {
		assert.equal(typeof stubProvider().finish, 'function');
	});
});
