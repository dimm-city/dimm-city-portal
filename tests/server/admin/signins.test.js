// A sign-in that is kept survives a restart: a hash and an expiry in the data folder (src/lib/server/signins.js).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, chmod, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { startApi } from '../apiFixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { MAX_SIGNINS, SIGNIN_MS, addSignIn, createSignIns, dropSignIn, findSignIn, hashToken, parseSignIns, pruneSignIns, signInsText } from '../../../src/lib/server/signins.js';

after(removeTmpDirs);

const BASE = '/api';
const ORIGIN = 'http://portal.test';
async function browser(api, method, path, { body, cookie } = {}) {
	const headers = { 'content-type': 'application/json', origin: ORIGIN };
	if (cookie) headers.cookie = cookie;
	const response = await api.hub.handler(new Request(`${ORIGIN}${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { base: BASE });
	const set = response.headers.get('set-cookie');
	return { status: response.status, body: await response.json(), set, cookie: set ? set.split(';')[0] : undefined };
}
const file = (dir) => path.join(dir, 'signins.json');
/** The sign-ins kept in `dir`, as a hub started on it has them. @param {string} dir */
const signInsOn = (dir) => {
	const { loadSignIns: load, saveSignIns: save } = createFileStorage(dir);
	return createSignIns({ store: { load, save } });
};

describe('the pure functions', () => {
	test('add, find, drop and prune work on a plain map by the token\u2019s hash', () => {
		const map = new Map();
		const token = addSignIn(map, { kind: 'operator', subject: 'operator', now: 1000 });
		assert.deepEqual([...map.keys()], [hashToken(token)]);
		assert.deepEqual(findSignIn(map, token, 2000), { kind: 'operator', subject: 'operator', expires: 1000 + SIGNIN_MS });
		assert.equal(findSignIn(map, `${token}x`, 2000), null);
		assert.equal(findSignIn(map, token, 1000 + SIGNIN_MS), null, 'expired');
		assert.equal(map.size, 0, 'and dropped');
		const a = addSignIn(map, { kind: 'person', subject: 'u1', now: 0, ttl: 10 });
		const b = addSignIn(map, { kind: 'person', subject: 'u2', now: 0, ttl: 100 });
		assert.equal(pruneSignIns(map, 50), true);
		assert.equal(findSignIn(map, a, 50), null);
		assert.equal(dropSignIn(map, b)?.subject, 'u2');
		assert.equal(map.size, 0);
	});

	test('the 201st sign-in drops the oldest', () => {
		const map = new Map();
		const tokens = Array.from({ length: MAX_SIGNINS + 1 }, (_, i) => addSignIn(map, { kind: 'operator', subject: 'operator', now: i }));
		assert.equal(map.size, MAX_SIGNINS);
		assert.equal(findSignIn(map, tokens[0], 1000), null);
		assert.ok(findSignIn(map, tokens[1], 1000));
		assert.ok(findSignIn(map, tokens[MAX_SIGNINS], 1000));
	});

	test('the cap is per kind: a flood of one kind does not drop the other\u2019s sign-in, and the other way', () => {
		const map = new Map();
		const operator = addSignIn(map, { kind: 'operator', subject: 'operator', now: 0, max: 2 });
		const people = Array.from({ length: 6 }, (_, i) => addSignIn(map, { kind: 'person', subject: `u${i}`, now: i, max: 3 }));
		assert.ok(findSignIn(map, operator, 100), 'the operator\u2019s stays');
		assert.equal([...map.values()].filter((s) => s.kind === 'person').length, 3);
		assert.equal(findSignIn(map, people[2], 100), null);
		assert.ok(findSignIn(map, people[3], 100));
		const more = [1, 2, 3].map(() => addSignIn(map, { kind: 'operator', subject: 'operator', now: 10, max: 2 }));
		assert.equal(findSignIn(map, operator, 100), null);
		assert.ok(findSignIn(map, more[2], 100));
		assert.ok(findSignIn(map, people[5], 100), 'nor do theirs go');
	});

	test('a store keeps a person\u2019s sign-in beside the operator\u2019s, each under its own cap', async () => {
		const signIns = createSignIns();
		const operator = await signIns.add('operator', 'operator', 1);
		for (let i = 0; i < 4; i += 1) await signIns.add('person', `u${i}`, 2);
		assert.deepEqual(await signIns.find(operator), { kind: 'operator', subject: 'operator', expires: (await signIns.find(operator))?.expires });
	});

	test('a file is read back in its order, leaving out the expired and the malformed', () => {
		const map = new Map();
		const keep = addSignIn(map, { kind: 'operator', subject: 'operator', now: 100, ttl: 1000 });
		addSignIn(map, { kind: 'operator', subject: 'operator', now: 0, ttl: 10 });
		const text = JSON.parse(signInsText(map));
		text.signins.push({ hash: 'not a hash', kind: 'operator', subject: 'x', expires: 5000 }, { hash: hashToken('z'), kind: 1, subject: 'x', expires: 5000 });
		const back = parseSignIns(JSON.stringify(text), 500);
		assert.deepEqual([...back.keys()], [hashToken(keep)]);
		assert.equal(parseSignIns('{}', 0).size, 0);
	});

	test('a store that cannot be written gives no sign-in, and one that cannot be read starts empty', async () => {
		const broken = createSignIns({ store: { load: async () => new Map(), save: async () => Promise.reject(new Error('disk full')) } });
		await assert.rejects(broken.add('operator', 'operator'), /disk full/);
		assert.equal(await broken.find('anything'), null);
		const lost = createSignIns({ store: { load: async () => Promise.reject(new Error('unreadable')), save: async () => {} } });
		const token = await lost.add('operator', 'operator');
		assert.ok(await lost.find(token));
	});

	test('a sign-in that cannot be written signs nobody else out: the ones its cap pushed out are kept, still the oldest', async () => {
		let failing = false;
		const signIns = createSignIns({ store: { load: async () => new Map(), save: async () => (failing ? Promise.reject(new Error('disk full')) : undefined) } });
		const a = await signIns.add('person', 'u1', 2);
		const b = await signIns.add('person', 'u2', 2);
		failing = true;
		await assert.rejects(signIns.add('person', 'u3', 2), /disk full/);
		assert.equal((await signIns.find(a))?.subject, 'u1');
		assert.equal((await signIns.find(b))?.subject, 'u2');
		failing = false;
		await signIns.add('person', 'u4', 2);
		assert.equal(await signIns.find(a), null, 'the oldest is the one the next sign-in pushes out');
		assert.equal((await signIns.find(b))?.subject, 'u2');
	});
});

describe('across a restart', () => {
	test('a sign-in still works from the same data folder; the file holds a hash, never the token, and is mode 0600', async () => {
		const dir = await tmpDir();
		const token = await signInsOn(dir).add('person', 'u1');
		const text = await readFile(file(dir), 'utf8');
		assert.ok(!text.includes(token), 'the cookie\u2019s value is not in the file');
		assert.ok(text.includes(hashToken(token)));
		assert.equal((await stat(file(dir))).mode & 0o777, 0o600);
		assert.equal((await signInsOn(dir).find(token))?.subject, 'u1');
		assert.equal(await signInsOn(dir).find(`${token}x`), null);
	});

	test('the mode is set again on every write, whatever the file had', async () => {
		const dir = await tmpDir();
		const signIns = signInsOn(dir);
		await signIns.add('person', 'u1');
		await chmod(file(dir), 0o644);
		await signIns.add('person', 'u2');
		assert.equal((await stat(file(dir))).mode & 0o777, 0o600);
		assert.deepEqual((await readdir(dir)).filter((n) => n.includes('signins')), ['signins.json'], 'no temporary file is left');
	});

	test('an entry that has expired does not sign in after a restart', async () => {
		const dir = await tmpDir();
		const token = await signInsOn(dir).add('person', 'u1');
		const doc = JSON.parse(await readFile(file(dir), 'utf8'));
		doc.signins[0].expires = Date.now() - 1;
		await writeFile(file(dir), JSON.stringify(doc));
		assert.equal(await signInsOn(dir).find(token), null);
	});

	test('signing out removes the entry from the file, and the token is dead after a restart', async () => {
		const dir = await tmpDir();
		const signIns = signInsOn(dir);
		const one = await signIns.add('person', 'u1');
		const two = await signIns.add('person', 'u2');
		await signIns.drop(one);
		assert.deepEqual(JSON.parse(await readFile(file(dir), 'utf8')).signins.map((s) => s.hash), [hashToken(two)]);
		assert.equal(await signInsOn(dir).find(one), null);
		assert.equal((await signInsOn(dir).find(two))?.subject, 'u2');
	});

	test('a host link\u2019s sign-in is not kept: it holds a credential, so it stays in memory', async () => {
		const dir = await tmpDir();
		const api = await startApi({ storage: createFileStorage(dir) });
		await api.call(api.operator, 'PUT', '/rooms/early', { name: 'Early' });
		const made = await api.call(api.operator, 'POST', '/rooms/early/seats/host/invite', { op: 'op-host-link' });
		assert.equal(made.status, 200, JSON.stringify(made.body));
		const login = await browser(api, 'POST', '/session', { body: { credential: `early:host:${made.body.secret}` } });
		assert.equal(login.status, 200);
		await assert.rejects(readFile(file(dir)), { code: 'ENOENT' });
		await api.close();
	});
});
