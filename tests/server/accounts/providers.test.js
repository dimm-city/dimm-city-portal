import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startHub } from '../fixtures.js';
import { apiOf, newSite } from '../apiFixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { startAccounts } from './fixtures.js';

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
const SECRET = 'gsecret-value-123';

describe('the operator turns providers on and off', () => {
	test('a provider is off until the operator enters what it issued; the secret is kept in a file only its owner reads and never sent back', async () => {
		const t = await accounts();
		const off = await t.asOperator('GET', '/accounts/providers');
		assert.deepEqual(off.body.providers.google, { label: 'Google', on: false, clientId: '', secretSet: false });
		assert.deepEqual(off.body.providers.itch, { label: 'itch.io', on: false, clientId: '' });
		assert.deepEqual((await t.http('GET', '/portal')).body.accounts, []);
		const put = await t.asOperator('PUT', '/accounts/providers/google', { clientId: ' gid ', clientSecret: SECRET });
		assert.equal(put.status, 200);
		const listed = await t.asOperator('GET', '/accounts/providers');
		for (const answer of [put, listed]) {
			assert.ok(!JSON.stringify(answer.body).includes(SECRET), 'the secret is not in an answer');
			assert.deepEqual(answer.body.providers.google, { label: 'Google', on: true, clientId: 'gid', secretSet: true });
		}
		const file = path.join(t.directory, 'providers.json');
		assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
		assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { google: { clientId: 'gid', clientSecret: SECRET } });
		assert.ok(!(await fs.readdir(t.directory)).some((n) => n.endsWith('.tmp')), 'written in one step: no temporary file is left');
		assert.deepEqual((await t.http('GET', '/portal')).body.accounts, ['google']);
		assert.ok(!JSON.stringify((await t.http('GET', '/portal')).body).includes(SECRET));
	});

	test('replace it with a new secret, or keep the secret and change the id; turn it off and nothing of it is kept', async () => {
		const t = await accounts();
		await t.turnOn('google', { clientId: 'one', clientSecret: SECRET });
		await t.asOperator('PUT', '/accounts/providers/google', { clientId: 'two' });
		const read = async () => JSON.parse(await fs.readFile(path.join(t.directory, 'providers.json'), 'utf8'));
		assert.deepEqual((await read()).google, { clientId: 'two', clientSecret: SECRET });
		await t.asOperator('PUT', '/accounts/providers/google', { clientId: 'two', clientSecret: 'another' });
		assert.deepEqual((await read()).google, { clientId: 'two', clientSecret: 'another' });
		await t.turnOn('itch', { clientId: 'iid' });
		const off = await t.asOperator('DELETE', '/accounts/providers/google');
		assert.equal(off.status, 200);
		assert.equal(off.body.providers.google.on, false);
		const text = await fs.readFile(path.join(t.directory, 'providers.json'), 'utf8');
		assert.ok(!text.includes('another') && !text.includes(SECRET) && text.includes('iid'));
		assert.equal((await t.http('GET', '/accounts/google/start')).location, '/account?signin=off');
	});

	test('what is not accepted: no secret, blanks, white space inside, too long, not text, another provider\u2019s name', async () => {
		const t = await accounts();
		const put = (provider, body) => t.asOperator('PUT', `/accounts/providers/${provider}`, body);
		for (const body of [{ clientId: 'x' }, { clientId: 'x', clientSecret: '   ' }, { clientId: '', clientSecret: 's' }, { clientId: 'a b', clientSecret: 's' }, { clientId: 'x'.repeat(513), clientSecret: 's' }, { clientId: 5, clientSecret: 's' }, { clientId: 'x', clientSecret: { a: 1 } }, { clientId: 'x', clientSecret: 's\nt' }]) {
			assert.equal((await put('google', body)).status, 400, JSON.stringify(body));
		}
		assert.equal((await put('itch', { clientId: '' })).status, 400);
		assert.equal((await put('github', { clientId: 'x', clientSecret: 'y' })).status, 404);
		assert.equal((await t.asOperator('DELETE', '/accounts/providers/github')).status, 404);
		await assert.rejects(fs.stat(path.join(t.directory, 'providers.json')), 'nothing was saved');
	});

	test('only the operator: not a site, not a host, not a signed-in person, not nobody', async () => {
		const t = await accounts();
		await t.turnOn();
		const site = await newSite(apiOf(t.hub));
		const { cookie } = await t.signIn();
		for (const method of ['GET', 'PUT', 'DELETE']) {
			const path = method === 'GET' ? '/accounts/providers' : '/accounts/providers/google';
			const body = method === 'GET' ? undefined : { clientId: 'x', clientSecret: 'y' };
			assert.equal((await t.http(method, path, { authorization: `Bearer ${site.key}`, body })).status, 403, `site ${method}`);
			assert.equal((await t.http(method, path, { cookie, body })).status, 401, `a person's cookie is not a credential here ${method}`);
			assert.equal((await t.http(method, path, { cookie, body })).status, 401);
			assert.equal((await t.http(method, path, { body })).status, 401, `nobody ${method}`);
		}
		const person = await t.http('GET', '/accounts/providers', { authorization: `Person ${cookie.split('=')[1]}` });
		assert.equal(person.status, 403, 'a person\u2019s own token is a person, not the operator');
		assert.equal((await t.asOperator('GET', '/accounts/providers')).status, 200);
	});

	test('the operator\u2019s cookie works for the page, with the Origin check', async () => {
		const t = await accounts();
		const { cookies } = await t.http('POST', '/session', { body: { credential: t.operator } });
		const cookie = cookies.portal_session;
		assert.equal((await t.http('PUT', '/accounts/providers/itch', { cookie, origin: 'http://evil.test', body: { clientId: 'x' } })).status, 403);
		assert.equal((await t.http('PUT', '/accounts/providers/itch', { cookie, body: { clientId: 'x' } })).status, 200);
		assert.equal((await t.http('GET', '/accounts/providers', { cookie })).status, 200);
	});

	test('never from an environment variable', async () => {
		const names = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ITCH_CLIENT_ID', 'DISCORD_CLIENT_ID'];
		for (const n of names) process.env[n] = 'from-the-environment';
		try {
			const t = await accounts();
			const listed = await t.asOperator('GET', '/accounts/providers');
			assert.equal(listed.body.providers.google.on, false);
			assert.equal(listed.body.providers.itch.on, false);
			assert.equal((await t.http('GET', '/accounts/google/start')).location, '/account?signin=off');
		} finally {
			for (const n of names) delete process.env[n];
		}
	});

	test('what is kept survives a restart: the provider, the people and their tables', async () => {
		const directory = await tmpDir();
		const first = await accounts({}, { directory });
		await first.turnOn();
		const { cookie } = await first.signIn();
		const id = JSON.parse(await fs.readFile(path.join(directory, 'people.json'), 'utf8')).people[0].id;
		await first.close();
		open.splice(open.indexOf(first), 1);
		const second = await accounts({}, { directory });
		assert.deepEqual((await second.http('GET', '/portal')).body.accounts, ['google']);
		assert.equal((await second.http('GET', '/accounts/me', { cookie })).status, 200, 'sessions are kept in the data folder: a restart signs nobody out');
		const again = await second.signIn();
		assert.ok(again.cookie);
		const people = JSON.parse(await fs.readFile(path.join(directory, 'people.json'), 'utf8')).people;
		assert.deepEqual(people.map((p) => p.id), [id], 'the same account is the same person');
	});

	test('a Portal that keeps nothing cannot keep providers, and says so; a Portal whose people a site signs in has none of its own', async () => {
		const memory = await startHub({});
		open.push(memory);
		await memory.hub.ready;
		const api = apiOf(memory.hub);
		const listed = await api.call(api.operator, 'GET', '/accounts/providers');
		assert.deepEqual(listed.body, { ok: true, kept: false, why: 'memory' });
		const put = await api.call(api.operator, 'PUT', '/accounts/providers/google', { clientId: 'x', clientSecret: 'y' });
		assert.equal(put.status, 409);
		assert.match(put.body.error, /data folder/);
		const sited = await startHub({ storage: createFileStorage(await tmpDir()), authenticate: () => ({ guest: true }) });
		open.push(sited);
		await sited.hub.ready;
		const a2 = apiOf(sited.hub);
		assert.equal((await a2.call(a2.operator, 'GET', '/accounts/providers')).body.why, 'site');
		assert.equal((await a2.call(a2.operator, 'PUT', '/accounts/providers/itch', { clientId: 'x' })).status, 409);
		assert.deepEqual((await a2.call(null, 'GET', '/portal')).body.accounts, []);
	});

	test('a file of people the Portal cannot read does not take it down, and is not written over', async () => {
		const directory = await tmpDir();
		await fs.writeFile(path.join(directory, 'people.json'), '{ not json');
		const t = await accounts({}, { directory });
		assert.equal((await t.asOperator('GET', '/rooms')).status, 200);
		assert.equal((await t.asOperator('GET', '/accounts/providers')).body.why, 'unreadable');
		assert.equal(await fs.readFile(path.join(directory, 'people.json'), 'utf8'), '{ not json');
	});

	test('a file whose tables cannot be read is unreadable as a whole, and is not written over', async () => {
		const directory = await tmpDir();
		const damaged = JSON.stringify({ people: [{ id: 'u1', provider: 'google', subject: 's1', name: 'Ana', createdAt: '2026-01-01T00:00:00.000Z' }], tables: { u1: 5 } });
		await fs.writeFile(path.join(directory, 'people.json'), damaged);
		const t = await accounts({}, { directory });
		assert.equal((await t.asOperator('GET', '/accounts/providers')).body.why, 'unreadable');
		assert.equal(await fs.readFile(path.join(directory, 'people.json'), 'utf8'), damaged);
	});
});
