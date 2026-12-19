// A signed-in person stays signed in across a restart: their session is a `person` entry of signins.json, a hash and an expiry,
// beside the operator's (src/lib/server/signins.js).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { hashToken } from '../../../src/lib/server/signins.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { startAccounts, stubProvider } from './fixtures.js';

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
const tokenOf = (cookie) => cookie.split('=')[1];
const signinsOf = async (dir) => JSON.parse(await fs.readFile(path.join(dir, 'signins.json'), 'utf8')).signins;

describe('people\u2019s sessions are kept', () => {
	test('a person\u2019s cookie still works after a restart from the same data folder, and the file holds a hash of kind person', async () => {
		const dir = await tmpDir();
		const google = stubProvider({ subject: 'g-1', name: 'Alice' });
		const first = await startAccounts({}, { directory: dir, google });
		await first.turnOn();
		const { cookie } = await first.signIn();
		assert.equal((await first.http('GET', '/accounts/me', { cookie })).body.name, 'Alice');
		const entries = await signinsOf(dir);
		const mine = entries.find((e) => e.hash === hashToken(tokenOf(cookie)));
		assert.equal(mine.kind, 'person');
		assert.ok(!JSON.stringify(entries).includes(tokenOf(cookie)), 'the token is not in the file');
		await first.close();

		const again = await accounts({}, { directory: dir, google });
		assert.equal((await again.http('GET', '/accounts/me', { cookie })).body.name, 'Alice', 'still signed in');
		const socket = await again.connect(cookie);
		assert.ok(socket.connected);
	});

	test('signing out removes the entry from the file, and the cookie no longer works after a restart', async () => {
		const dir = await tmpDir();
		const google = stubProvider({ subject: 'g-1', name: 'Alice' });
		const t = await startAccounts({}, { directory: dir, google });
		await t.turnOn();
		const { cookie } = await t.signIn();
		assert.equal((await t.http('DELETE', '/accounts/me', { cookie })).status, 200);
		assert.equal((await signinsOf(dir)).some((e) => e.hash === hashToken(tokenOf(cookie))), false);
		await t.close();
		const again = await accounts({}, { directory: dir, google });
		assert.equal((await again.http('GET', '/accounts/me', { cookie })).status, 401);
	});

	test('a sign-in that cannot be written answers an error and sets no cookie; a sign-out that cannot keeps the entry', async () => {
		const dir = await tmpDir();
		const storage = createFileStorage(dir);
		let failing = false;
		const t = await accounts({ storage: { ...storage, saveSignIns: (map) => (failing ? Promise.reject(new Error('disk full')) : storage.saveSignIns(map))} }, { directory: dir });
		await t.turnOn();
		failing = true;
		const started = await t.http('GET', '/accounts/google/start');
		const state = new URL(started.location).searchParams.get('state');
		const back = await t.http('GET', `/accounts/google/callback?code=c&state=${state}`, { cookie: started.cookies.portal_oauth });
		assert.equal(back.location, '/account?signin=failed');
		assert.equal(back.cookies.portal_person, undefined);
		failing = false;
		const { cookie } = await t.signIn();
		failing = true;
		const out = await t.http('DELETE', '/accounts/me', { cookie });
		assert.equal(out.status, 503);
		failing = false;
		assert.equal((await t.http('GET', '/accounts/me', { cookie })).status, 200, 'the entry was kept');
	});
});
