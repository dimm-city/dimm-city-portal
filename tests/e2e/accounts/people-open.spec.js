import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { createIn, state } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// `whoMayOpen: 'people'`: only a signed-in person opens a table, and a guest is told so.

const bounce = {
	start: ({ redirectUri, state }) => `${redirectUri}?code=ok&state=${state}`,
	finish: async () => ({ subject: 'p-sub', name: 'Pat' })
};
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-accounts-people-'));
test.afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));
test.use({ hubOptions: { ruleSets: [dimmCity], whoMayOpen: 'people', storage: createFileStorage(directory), accounts: { clients: { google: bounce } } } });

test('a guest cannot open a table and is pointed to signing in; a person opens one', async ({ participant, app }) => {
	await app.hub.ready;
	await fetch(`${app.url}/portal-api/accounts/providers/google`, { method: 'PUT', headers: { authorization: `Bearer ${app.hub.operatorKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'id', clientSecret: 's' }) });
	const guest = await participant('guest');
	await guest.goto(app.url + '/tables');
	await expect(guest.getByText('Tables here are created by people who are signed in.')).toBeVisible();
	await expect(guest.getByRole('link', { name: 'Create a table' })).toHaveCount(0);
	await guest.goto(app.url);
	// The front page offers no form that the hub would refuse: signing in stands in its place, and joining stays open
	await expect(guest.getByText('Sign in to create a table here.')).toBeVisible();
	await expect(guest.getByLabel('Table name')).toBeHidden();
	await expect(guest.getByLabel('Rule set for a new table')).toBeHidden();
	await guest.getByRole('button', { name: 'join a table' }).click();
	await expect(guest.getByLabel('Table ID')).toBeVisible();
	await guest.getByRole('button', { name: 'create a table' }).click();
	await guest.getByRole('link', { name: 'Sign in with Google' }).click();
	await expect(guest).toHaveURL(app.url + '/');
	// a person is not asked for a name: the table is theirs, under their own
	await expect(guest.getByLabel('Table name')).toBeVisible();
	await expect(guest.getByLabel('Your name')).toHaveCount(0);
	await createIn(guest, null, 'Pat’s table');
	expect(await state(guest)).toMatchObject({ isHost: true, sessionName: 'Pat’s table', player: { name: 'Pat' } });
});
