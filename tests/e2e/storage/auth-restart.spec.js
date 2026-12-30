import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { chooseEntry, createIn, drawStroke, editorReady, expectSameCanvas, inApp, joinIn, signIn, state, toasts, withoutToken } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// With a site sign-in the hub finds a seat by the user, so a rejoin carries no secret.
const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-auth-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const USERS = { ada: { id: 'u-ada', name: 'Ada' }, bo: { id: 'u-bo', name: 'Bo' } };
test.use({ hubOptions: { ruleSets: [dimmCity], authenticate: (h) => USERS[h.auth?.token], storage: createFileStorage(dir) } });

const RESTARTED = 'The Portal restarted. Check that your last change is there.';

/** The page as a signed-in site would open it: sign in, with the invite's id as `portalId`. */
async function open(page, url, token, id) {
	await withoutToken(page);
	await page.goto(`${url}/?mode=join&session=${id}`);
	await signIn(page, token, id);
}

async function start(participant, app) {
	const host = await participant('ada');
	await host.goto(app.url);
	await signIn(host, 'ada');
	await createIn(host, null, 'Friday Game');
	return { host, id: (await state(host)).sessionId };
}

test('a second browser of a signed-in user is put back in its seat on a reload', async ({ participant, app }) => {
	const { id } = await start(participant, app);
	const laptop = await participant('bo-laptop');
	await open(laptop, app.url, 'bo', id);
	await joinIn(laptop, null);
	const phone = await participant('bo-phone');
	await open(phone, app.url, 'bo', id);
	await editorReady(phone); // the user has a seat there: no form is in the way
	expect((await state(phone)).credentials).toEqual([`dc-portal:${id}`]);

	await phone.reload();
	await open(phone, app.url, 'bo', id);
	await expect.poll(async () => (await state(phone)).inSession).toBe(true);
});

test('a signed-in user who left and joined again is put back in the seat on a reload', async ({ participant, app }) => {
	const { id } = await start(participant, app);
	const bo = await participant('bo');
	await open(bo, app.url, 'bo', id);
	await joinIn(bo, null);
	await chooseEntry(bo, 'Leave table');
	await expect(bo.getByLabel('Table name')).toBeVisible();
	await bo.getByRole('button', { name: 'join a table' }).click();
	await bo.getByLabel('Invite link').fill(id);
	await joinIn(bo, null);
	expect((await state(bo)).credentials).toEqual([`dc-portal:${id}`]);

	await bo.reload();
	await open(bo, app.url, 'bo', id);
	await expect.poll(async () => (await state(bo)).inSession).toBe(true);
});

test('after a restart a signed-in user keeps the seat through a plain reconnect', async ({ participant, app }) => {
	const { host, id } = await start(participant, app);
	const laptop = await participant('bo-laptop');
	await open(laptop, app.url, 'bo', id);
	await joinIn(laptop, null);
	const phone = await participant('bo-phone');
	await open(phone, app.url, 'bo', id);
	await editorReady(phone); // a rejoin of the seat the laptop made: no secret comes with it
	await drawStroke(host, [[300, 300], [350, 350]]);
	await expectSameCanvas([host, laptop, phone], 1);

	await app.restartHub();
	for (const page of [host, laptop, phone]) await expect.poll(async () => (await toasts(page)).includes(RESTARTED)).toBe(true);
	app.hub.io.disconnectSockets(true);
	for (const page of [host, laptop, phone]) {
		await expect.poll(async () => (await toasts(page)).some((t) => /back in the session/.test(t))).toBe(true);
		expect((await state(page)).inSession).toBe(true);
		await expect.poll(() => inApp(page, ({ g, m }) => g(m.connectionStatus))).toBe('connected');
	}
	// Below the toasts: they stand under the toolbar, and three of them reach down to about y = 300
	await drawStroke(host, [[400, 450], [450, 500]]);
	await expectSameCanvas([host, laptop, phone], 2);
});
