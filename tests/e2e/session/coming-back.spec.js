import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { barButton, chooseEntry, createSession, joinIn, joinSession, state, tokenInfo } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// A table opened in the browser goes on until its host deletes it: everyone gets up and comes back to the same seat, on any device.

const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-coming-back-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
test.use({ hubOptions: { ruleSets: [dimmCity], storage: createFileStorage(dir) } });

const yourTables = (page) => page.getByRole('list', { name: 'Your tables' });

test('host and player leave and come back from the front page to the same table', { tag: '@smoke' }, async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const seats = [await state(host), await state(ari)].map((s) => s.player.id);

	await chooseEntry(host, 'Leave table');
	await expect(host.getByRole('status').filter({ hasText: 'You left Friday Game.' })).toBeVisible();
	expect((await state(ari)).inSession).toBe(true);
	await chooseEntry(ari, 'Leave table');
	await expect(yourTables(ari).getByRole('listitem')).toContainText('you play here');
	await expect(ari.getByRole('button', { name: /^Delete/ })).toHaveCount(0);

	for (const [i, page] of [host, ari].entries()) {
		await yourTables(page).getByRole('link', { name: 'Open Friday Game' }).click();
		await expect.poll(async () => (await state(page)).player.id).toBe(seats[i]);
	}
	expect((await state(host)).isHost).toBe(true);
});

test('the host gives a player a new link: it opens their seat on another device, and the first one can’t return', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	await host.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => (await tokenInfo(ari)).tokenComponentId ?? null).toBe(null);
	const seat = (await state(ari)).player.id;

	await barButton(host, 'Players').click();
	await host.getByRole('region', { name: 'Players' }).getByRole('button', { name: 'Ari', exact: true }).click();
	await host.getByRole('menuitem', { name: 'Copy a new link' }).click();
	const asked = host.getByRole('dialog', { name: 'New link for Ari?' });
	await expect(asked).toContainText('It takes Ari back to their seat on any device. The browser they play in now can’t return to it.');
	await asked.getByRole('button', { name: 'Copy new link' }).click();
	await expect(host.getByText('The new link for Ari is copied.')).toBeVisible();
	const link = await host.evaluate(() => navigator.clipboard.readText());

	// Pasted into the form, as well as opened
	const phone = await participant('ari-phone');
	await phone.goto(`${app.url}/?mode=join`);
	await phone.getByLabel('Your name').fill('Whoever');
	await phone.getByLabel('Invite link').fill(link);
	await phone.getByRole('button', { name: 'Join table' }).click();
	await expect.poll(async () => (await state(phone)).player.id).toBe(seat);
	expect((await state(phone)).player.name).toBe('Ari');

	await ari.reload();
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	expect((await state(host)).players.map((p) => p.name)).toEqual(['Ari']);
});

test('the form of a paused table says so, and an invite link pasted into the form joins', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await chooseEntry(host, 'Pause session');
	const ari = await participant('ari');
	await ari.goto(`${app.url}/?mode=join&session=${id}`);
	await expect(ari.getByText('The session is paused. You can join and wait for the host.')).toBeVisible();
	await joinIn(ari, 'Ari');

	const bo = await participant('bo');
	await bo.goto(`${app.url}/?mode=join`);
	await bo.getByRole('button', { name: 'Join table' }).click();
	await expect(bo.getByRole('alert').filter({ hasText: 'Paste the invite link.' })).toBeVisible();
	await bo.getByLabel('Your name').fill('Bo');
	await bo.getByLabel('Invite link').fill(` ${app.url}/?mode=join&session=${id} `);
	await bo.getByRole('button', { name: 'Join table' }).click();
	await expect.poll(async () => (await state(bo)).sessionId).toBe(id);
});

test('the host changes the table’s name and rule set, and everyone at it has them at once', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect(ari).toHaveTitle('Friday Game · Dimm City Portal');
	await barButton(ari, 'Dice').click();
	const dice = ari.locator('.dice-tray').getByRole('button');
	const plain = await dice.allInnerTexts();

	await chooseEntry(host, 'Manage table');
	await expect(host.getByText(/^Deleted on .* if nobody plays before then\.$/)).toBeVisible();
	await host.getByLabel('Table name').fill('Saturday Game');
	await host.getByLabel('Rule set').selectOption('dimm-city');
	await host.getByRole('button', { name: 'Save settings' }).click();
	await expect(host.getByRole('heading', { level: 1, name: 'Saturday Game' })).toBeVisible();
	await expect(ari).toHaveTitle('Saturday Game · Dimm City Portal');
	await expect.poll(() => dice.allInnerTexts()).not.toEqual(plain);
	expect((await state(ari)).sessionName).toBe('Saturday Game');
	await host.reload();
	await expect(host.getByLabel('Rule set')).toHaveValue('dimm-city');
});
