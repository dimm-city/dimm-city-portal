import { test, expect } from '../helpers/fixtures.js';
import { createSession, joinSession, toasts } from '../helpers/portal.js';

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
