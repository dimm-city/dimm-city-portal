import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createPortalToken, verifyPortalToken } from '../../src/lib/server/token.js';

const SECRET = 'a secret only the site and the hub know';
const user = { id: 'user-1', name: 'Ari' };

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
/** A token signed the way the module signs, with any header and claims. */
const forge = (header, claims, secret = SECRET, hash = 'sha256') => {
	const body = `${b64(header)}.${b64(claims)}`;
	return `${body}.${createHmac(hash, secret).update(body).digest('base64url')}`;
};
const soon = () => Math.floor(Date.now() / 1000) + 600;

describe('portal token', () => {
	test('a token round trips to the user it was made for', () => {
		const token = createPortalToken(user, SECRET);
		assert.deepEqual(verifyPortalToken(token, SECRET), { id: 'user-1', name: 'Ari' });
	});

	test('it is an HS256 JWT with sub, name, iat and exp, valid for 12 hours by default', () => {
		const before = Math.floor(Date.now() / 1000);
		const token = createPortalToken(user, SECRET);
		const after = Math.floor(Date.now() / 1000);
		const [header, payload, signature] = token.split('.');
		assert.deepEqual(decode(header), { alg: 'HS256', typ: 'JWT' });
		const claims = decode(payload);
		assert.deepEqual(Object.keys(claims).sort(), ['exp', 'iat', 'name', 'sub']);
		assert.equal(claims.sub, 'user-1');
		assert.equal(claims.name, 'Ari');
		assert.ok(claims.iat >= before && claims.iat <= after);
		assert.equal(claims.exp - claims.iat, 43200);
		// Any JWT library would accept the signature.
		const expected = createHmac('sha256', SECRET)
			.update(`${header}.${payload}`)
			.digest('base64url');
		assert.equal(signature, expected);
	});

	test('a missing name is carried as an empty string and a long one is cut to 200 characters', () => {
		assert.deepEqual(verifyPortalToken(createPortalToken({ id: 'u' }, SECRET), SECRET), {
			id: 'u',
			name: ''
		});
		const long = createPortalToken({ id: 'u', name: 'n'.repeat(5000) }, SECRET);
		assert.equal(verifyPortalToken(long, SECRET)?.name, 'n'.repeat(200));
	});

	test('a token expires: valid until exp, refused from exp on', () => {
		const start = 1_700_000_000_000;
		let now = start;
		const clock = mock.method(Date, 'now', () => now);
		try {
			const token = createPortalToken(user, SECRET);
			const short = createPortalToken(user, SECRET, { expiresInSeconds: 60 });
			assert.deepEqual(verifyPortalToken(short, SECRET), user);
			now = start + 59_999;
			assert.deepEqual(verifyPortalToken(short, SECRET), user);
			now = start + 60_000;
			assert.equal(verifyPortalToken(short, SECRET), null);

			// The default is 12 hours.
			now = start + 43200_000 - 1;
			assert.deepEqual(verifyPortalToken(token, SECRET), user);
			now = start + 43200_000;
			assert.equal(verifyPortalToken(token, SECRET), null);
		} finally {
			clock.mock.restore();
		}
	});

	test('a token signed with another secret is refused', () => {
		const token = createPortalToken(user, 'another secret');
		assert.equal(verifyPortalToken(token, SECRET), null);
		assert.equal(verifyPortalToken(createPortalToken(user, SECRET), SECRET + ' '), null);
	});

	test('a token whose payload or signature was changed is refused', () => {
		const token = createPortalToken(user, SECRET);
		const [header, payload, signature] = token.split('.');
		const claims = decode(payload);

		const other = b64({ ...claims, sub: 'user-2' });
		assert.equal(verifyPortalToken(`${header}.${other}.${signature}`, SECRET), null);
		const later = b64({ ...claims, exp: claims.exp + 1 });
		assert.equal(verifyPortalToken(`${header}.${later}.${signature}`, SECRET), null);

		const last = signature.at(-1) === 'A' ? 'B' : 'A';
		assert.equal(
			verifyPortalToken(`${header}.${payload}.${signature.slice(0, -1)}${last}`, SECRET),
			null
		);
		assert.equal(verifyPortalToken(`${header}.${payload}.${signature}A`, SECRET), null);
		assert.equal(verifyPortalToken(`${header}.${payload}.${signature.slice(0, -1)}`, SECRET), null);
		assert.equal(verifyPortalToken(`${header}.${payload}.`, SECRET), null);
		// Positive control: the untouched token is fine.
		assert.deepEqual(verifyPortalToken(token, SECRET), user);
	});

	test('only HS256 is accepted, whatever the signature', () => {
		const claims = { sub: 'user-1', name: 'Ari', iat: soon() - 600, exp: soon() };
		// Positive control: the same claims under HS256.
		assert.deepEqual(verifyPortalToken(forge({ alg: 'HS256', typ: 'JWT' }, claims), SECRET), user);

		// Unsigned tokens.
		const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`;
		assert.equal(verifyPortalToken(none, SECRET), null);
		assert.equal(verifyPortalToken(none.slice(0, -1), SECRET), null);
		// Another algorithm named in the header, even with a signature this module would compute.
		for (const alg of [
			'none',
			'None',
			'hs256',
			'HS384',
			'HS512',
			'RS256',
			'',
			null,
			256,
			['HS256']
		]) {
			assert.equal(
				verifyPortalToken(forge({ alg, typ: 'JWT' }, claims), SECRET),
				null,
				`alg ${alg}`
			);
		}
		assert.equal(verifyPortalToken(forge({ typ: 'JWT' }, claims), SECRET), null, 'no alg');
		// A real HS512 token made with the same secret.
		assert.equal(
			verifyPortalToken(forge({ alg: 'HS512' }, claims, SECRET, 'sha512'), SECRET),
			null
		);
	});

	test('claims the hub cannot use are refused even when correctly signed', () => {
		const header = { alg: 'HS256', typ: 'JWT' };
		const bad = [
			{ name: 'Ari', exp: soon() },
			{ sub: '', exp: soon() },
			{ sub: 7, exp: soon() },
			{ sub: 'x'.repeat(256), exp: soon() },
			{ sub: 'user-1' },
			{ sub: 'user-1', exp: String(soon()) },
			{ sub: 'user-1', exp: null },
			{ sub: 'user-1', exp: Math.floor(Date.now() / 1000) - 1 },
			null,
			'user-1',
			['user-1']
		];
		for (const claims of bad) {
			assert.equal(verifyPortalToken(forge(header, claims), SECRET), null, JSON.stringify(claims));
		}
		// A name that is not a string is dropped, not refused.
		assert.deepEqual(verifyPortalToken(forge(header, { sub: 'u', name: 5, exp: soon() }), SECRET), {
			id: 'u',
			name: ''
		});
		assert.equal(
			verifyPortalToken(forge(header, { sub: 'x'.repeat(255), exp: soon() }), SECRET)?.id.length,
			255
		);
		// A token is at most 4096 characters, however well it is signed.
		const padded = (n) => forge(header, { sub: 'u', exp: soon(), pad: 'x'.repeat(n) });
		assert.equal(verifyPortalToken(padded(1000), SECRET)?.id, 'u');
		assert.ok(padded(4000).length > 4096);
		assert.equal(verifyPortalToken(padded(4000), SECRET), null);
	});

	test('malformed input is refused and never throws', () => {
		const token = createPortalToken(user, SECRET);
		const [header, payload, signature] = token.split('.');
		const sign = (body) => createHmac('sha256', SECRET).update(body).digest('base64url');
		const notJson = `${header}.${Buffer.from('not json').toString('base64url')}`;
		const badHeader = `${Buffer.from('{').toString('base64url')}.${payload}`;
		const values = [
			undefined,
			null,
			'',
			42,
			{},
			[token],
			'a',
			'a.b',
			'a.b.c',
			'...',
			`${token}.extra`,
			`${header}.${payload}`,
			` ${token}`,
			`Bearer ${token}`,
			`${notJson}.${sign(notJson)}`,
			`${badHeader}.${sign(badHeader)}`,
			`${header}.${payload}.${signature}`.replace('.', '..'),
			'x'.repeat(5000)
		];
		for (const value of values) {
			assert.doesNotThrow(() => verifyPortalToken(value, SECRET));
			assert.equal(verifyPortalToken(value, SECRET), null, String(value).slice(0, 40));
		}
	});

	test('nothing verifies without a secret', () => {
		const token = createPortalToken(user, SECRET);
		const unsigned = forge({ alg: 'HS256', typ: 'JWT' }, { sub: 'user-1', exp: soon() }, '');
		for (const secret of ['', undefined, null, 0, {}, Buffer.from(SECRET)]) {
			assert.equal(verifyPortalToken(token, /** @type {any} */ (secret)), null);
			assert.equal(verifyPortalToken(unsigned, /** @type {any} */ (secret)), null);
		}
	});

	test('createPortalToken refuses to sign without a secret, a usable id or a lifetime', () => {
		const any = /** @type {any} */ (createPortalToken);
		assert.throws(() => any(user), TypeError);
		assert.throws(() => any(user, ''), TypeError);
		assert.throws(() => any(user, 5), TypeError);
		assert.throws(() => any(undefined, SECRET), TypeError);
		assert.throws(() => any({}, SECRET), TypeError);
		assert.throws(() => any({ id: '' }, SECRET), TypeError);
		assert.throws(() => any({ id: 7 }, SECRET), TypeError);
		assert.throws(() => any({ id: 'x'.repeat(256) }, SECRET), TypeError);
		for (const expiresInSeconds of [0, -1, NaN, Infinity, '60']) {
			assert.throws(() => any(user, SECRET, { expiresInSeconds }), TypeError);
		}
		assert.equal(typeof any({ id: 'x'.repeat(255) }, SECRET), 'string');
	});

	test('the module depends on node:crypto and nothing else', () => {
		const source = readFileSync(new URL('../../src/lib/server/token.js', import.meta.url), 'utf8');
		const imports = [
			...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g)
		];
		assert.deepEqual(
			imports.map((m) => m[1] ?? m[2]),
			['node:crypto']
		);
	});
});
