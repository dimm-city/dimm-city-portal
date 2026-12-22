import { test, expect } from '../helpers/fixtures.js';
import { createSession, joinSession, state, toasts } from '../helpers/portal.js';

// What the table says to the people at it: the words of the UX review's findings, in a table with no rule set.

test('the host is named the host, never by one game’s word', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await host.getByRole('button', { name: 'players' }).click();
	const roster = host.getByRole('dialog', { name: 'Players' });
	await expect(roster.getByRole('listitem').first()).toHaveText(/^Dana \(host\)/);
	await expect(roster).not.toContainText('Dream Master');
});

test('the host’s toolbar has one way to the invite link: no settings button that opens only the link', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(host.getByRole('button', { name: /^invite$/i })).toHaveCount(1);
	await expect(host.getByRole('button', { name: /^settings$/i })).toHaveCount(0);
});

test('invite says the link was copied, and the link is what was copied', async ({ participant, app }) => {
	const host = await participant('host', { permissions: ['clipboard-read', 'clipboard-write'] });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await host.getByRole('button', { name: /^invite$/i }).click();
	await expect.poll(async () => (await toasts(host)).at(-1)).toBe('Invite link copied.');
	expect(await host.evaluate(() => navigator.clipboard.readText())).toContain(`session=${id}`);
});

test('an empty table tells the host its name and the first step, until a player joins', async ({ participant, app }) => {
	const host = await participant('host', { permissions: ['clipboard-read', 'clipboard-write'] });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(host.getByText('Friday Game: no one else is here yet.')).toBeVisible();
	await host.getByRole('button', { name: 'Copy invite link' }).click();
	await expect.poll(async () => (await toasts(host)).at(-1)).toBe('Invite link copied.');

	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect(host.getByText('Friday Game: no one else is here yet.')).toHaveCount(0);
	await expect(ari.getByText('no one else is here yet', { exact: false })).toHaveCount(0);
});

test('an invite link opens a form that asks only for the name: no table id, rule set or switch to opening a table', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await ari.goto(`${app.url}/?mode=join&session=${id}`);
	await expect(ari.getByText('You are invited to this table.')).toBeVisible();
	await expect(ari.getByLabel('Your Name')).toBeVisible();
	await expect(ari.getByLabel('Table ID')).toHaveCount(0);
	await expect(ari.getByLabel('Rule set for a new table')).toHaveCount(0);
	await expect(ari.getByRole('button', { name: 'open a table' })).toHaveCount(0);
	await ari.getByLabel('Your Name').fill('Ari');
	await ari.getByRole('button', { name: 'Join', exact: true }).click();
	await expect.poll(async () => (await state(ari)).sessionId).toBe(id);
});
