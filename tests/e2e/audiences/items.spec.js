import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, toasts } from '../helpers/portal.js';

const SECRET = 'The vault code is <b>4417</b>';
/** A player's fold of the items shown to them. @param {import('@playwright/test').Page} page */
const shownFold = (page) => page.locator('summary', { hasText: /Shown to you \(\d+\)/ });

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
	await expect(shownFold(ann)).toHaveCount(0);

	// Show to a seat: Ann's page lists it, as text; Bo's page has nothing of it.
	await host.getByLabel('Seat for Vault').selectOption({ label: 'Ann' });
	await host.getByRole('button', { name: 'Show to a seat' }).click();
	// Ann is told, and the fold opens by itself
	await expect.poll(async () => await toasts(ann)).toContain('Vault was shown to you: it is under Shown to you.');
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
	await expect(ann.getByText(SECRET)).toBeVisible();
	await expect(ann.locator('[data-panel] b')).toHaveCount(0);
	await expect(shownFold(bo)).toHaveCount(0);
	expect(await toasts(bo)).not.toContain('Vault was shown to you: it is under Shown to you.');
	expect(await inApp(bo, ({ m, g }) => g(m.items))).toEqual([]);
	expect(await bo.content()).not.toContain('Vault');
	expect((await inApp(ann, ({ m, g }) => g(m.items))).map((i) => i.data.title)).toEqual(['Vault']);

	// Hide: gone from Ann's page.
	await host.getByRole('button', { name: 'Hide' }).click();
	await expect(shownFold(ann)).toHaveCount(0);
	await expect.poll(async () => await toasts(ann)).toContain('Vault is no longer shown to you.');
	expect(await inApp(ann, ({ m, g }) => g(m.items))).toEqual([]);

	// Show to everyone: both pages have it.
	await host.getByRole('button', { name: 'Show to everyone' }).click();
	await expect(shownFold(bo)).toBeVisible();
	await expect(shownFold(ann)).toBeVisible();
});

test('a player who shut the fold has it opened again by the next item shown to them', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	await host.getByText('Items (0)', { exact: true }).click();
	for (const [i, title] of ['Vault', 'Map'].entries()) {
		await host.getByLabel('Item title').fill(title);
		await host.getByRole('button', { name: 'Add item' }).click();
		await expect(host.getByText(`Items (${i + 1})`, { exact: true })).toBeVisible();
	}
	const show = (title) => host.locator('[data-item]', { hasText: title }).getByRole('button', { name: 'Show to everyone' });
	await show('Vault').click();
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
	// Ann shuts the fold; the next item opens it again
	await shownFold(ann).click();
	await expect(ann.getByText('Vault', { exact: true })).toBeHidden();
	await show('Map').click();
	await expect(shownFold(ann)).toHaveText('Shown to you (2)');
	await expect(ann.getByText('Map', { exact: true })).toBeVisible();
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
});

test('at 1440 px the host’s item controls are readable: the seat select has the panel’s width, and no button grows tall', async ({ participant, app }) => {
	const host = await participant('host');
	await host.setViewportSize({ width: 1440, height: 900 });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	await host.getByText('Items (0)', { exact: true }).click();
	await host.getByLabel('Item title').fill('Letter from the Baron');
	await host.getByLabel('Item text').fill('Meet me at the old mill at midnight.');
	await host.getByRole('button', { name: 'Add item' }).click();
	const item = host.locator('[data-item]');
	await expect(item).toHaveCount(1);
	const box = async (locator) => /** @type {{ width: number, height: number }} */ (await locator.boundingBox());
	const select = await box(host.getByLabel('Seat for Letter from the Baron'));
	const row = await box(item);
	// The select takes the item's width, so the seat's name can be read; before it was squeezed to a sliver beside a button.
	expect(select.width).toBeGreaterThan(row.width * 0.8);
	for (const name of ['Show to everyone', 'Show to a seat', 'Hide', 'Delete']) {
		expect((await box(item.getByRole('button', { name }))).height, name).toBeLessThan(80);
	}
	await host.getByLabel('Seat for Letter from the Baron').selectOption({ label: 'Ann' });
	await expect(host.getByLabel('Seat for Letter from the Baron')).toHaveValue(/.+/);
});

test('an empty title is told at the field, the text is a box of lines, and Delete asks first', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await host.getByText('Items (0)', { exact: true }).click();
	await host.getByRole('button', { name: 'Add item' }).click();
	const title = host.getByLabel('Item title');
	await expect(title).toHaveAccessibleDescription(/Enter a title for the item\./);
	await expect(title).toBeFocused();
	await expect(host.getByLabel('Item text')).toHaveJSProperty('tagName', 'TEXTAREA');

	await title.fill('Vault');
	await expect(title).not.toHaveAccessibleDescription(/Enter a title/);
	await host.getByLabel('Item text').fill('Line one\nLine two');
	await host.getByRole('button', { name: 'Add item' }).click();
	await expect(host.locator('[data-item]')).toHaveCount(1);

	const asked = host.getByRole('dialog', { name: 'Delete' });
	await host.locator('[data-item]').getByRole('button', { name: 'Delete' }).click();
	await expect(asked).toContainText('Delete Vault? It cannot be undone');
	await asked.getByRole('button', { name: 'Cancel' }).click();
	await expect(host.locator('[data-item]')).toHaveCount(1);
	await host.locator('[data-item]').getByRole('button', { name: 'Delete' }).click();
	await asked.locator('.dcg-dialog__footer button').last().click();
	await expect(host.locator('[data-item]')).toHaveCount(0);
});
