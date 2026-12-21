import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession } from '../helpers/portal.js';

const SECRET = 'The vault code is <b>4417</b>';

test('an item shown to one player is on that player\'s page and not on the other\'s, and Hide takes it back', { tag: '@smoke' }, async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	const bo = await participant('bo');
	await joinSession(bo, app.url, id, 'Bo');

	// The host adds a note: it starts for the host alone.
	await host.getByText('Items (0)', { exact: true }).click();
	await host.getByLabel('Item title').fill('Vault');
	await host.getByLabel('Item text').fill(SECRET);
	await host.getByRole('button', { name: 'Add item' }).click();
	await expect(host.getByText('Shown to only you')).toBeVisible();
	await expect(ann.getByText('Shown to you')).toHaveCount(0);

	// Show to a seat: Ann's page lists it, as text; Bo's page has nothing of it.
	await host.getByLabel('Seat for Vault').selectOption({ label: 'Ann' });
	await host.getByRole('button', { name: 'Show to a seat' }).click();
	await ann.getByText('Shown to you').click();
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
	await expect(ann.getByText(SECRET)).toBeVisible();
	await expect(ann.locator('[data-panel] b')).toHaveCount(0);
	await expect(bo.getByText('Shown to you')).toHaveCount(0);
	expect(await inApp(bo, ({ m, g }) => g(m.items))).toEqual([]);
	expect(await bo.content()).not.toContain('Vault');
	expect((await inApp(ann, ({ m, g }) => g(m.items))).map((i) => i.data.title)).toEqual(['Vault']);

	// Hide: gone from Ann's page.
	await host.getByRole('button', { name: 'Hide' }).click();
	await expect(ann.getByText('Shown to you')).toHaveCount(0);
	expect(await inApp(ann, ({ m, g }) => g(m.items))).toEqual([]);

	// Show to everyone: both pages have it.
	await host.getByRole('button', { name: 'Show to everyone' }).click();
	await expect(bo.getByText('Shown to you')).toBeVisible();
	await expect(ann.getByText('Shown to you')).toBeVisible();
});
