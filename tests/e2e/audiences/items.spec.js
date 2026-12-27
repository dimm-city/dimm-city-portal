import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, toasts } from '../helpers/portal.js';

const SECRET = 'The vault code is <b>4417</b>';
/** The panel of items: a player has one only while something is shown to them. @param {import('@playwright/test').Page} page */
const itemsFold = (page) => page.locator('summary', { hasText: /Items \(\d+\)/ });

/** Add an item with the host's form. @param {import('@playwright/test').Page} host @param {string} title @param {string} [text] */
async function addItem(host, title, text) {
	await host.getByRole('button', { name: 'Add item' }).click();
	await host.getByLabel('Title', { exact: true }).fill(title);
	if (text) await host.getByLabel('Text', { exact: true }).fill(text);
	await host.getByRole('button', { name: 'Add item' }).click();
	await expect(host.getByRole('button', { name: `Delete ${title}` })).toBeVisible();
}
/** Show an item of the host's open row to `who`, in the row's menu. @param {import('@playwright/test').Page} host @param {string} title @param {string} who */
async function showTo(host, title, who) {
	await host.getByRole('button', { name: `Show to: ${title}` }).click();
	await host.getByRole('menuitem', { name: who, exact: true }).click();
}

test('an item shown to one player is on that player\'s page and not on the other\'s, and Hide takes it back', { tag: '@smoke' }, async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	const bo = await participant('bo');
	await joinSession(bo, app.url, id, 'Bo');

	// The host adds a note: it starts for the host alone.
	await host.getByText('Items (0)', { exact: true }).click();
	await addItem(host, 'Vault', SECRET);
	await expect(host.getByText('Hidden from players')).toBeVisible();
	await expect(itemsFold(ann)).toHaveCount(0);

	// Show to a seat: Ann's page lists it, as text; Bo's page has nothing of it.
	await showTo(host, 'Vault', 'Ann');
	await expect(host.getByText('Shown to 1 player')).toBeVisible();
	await expect(host.getByText('Shown to Ann.')).toBeVisible();
	// Ann is told, and the fold opens by itself
	await expect.poll(async () => await toasts(ann)).toContain('Vault was shown to you: it is under Items.');
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
	await expect(ann.getByText(SECRET)).toBeVisible();
	await expect(ann.locator('[data-panel] b')).toHaveCount(0);
	await expect(itemsFold(bo)).toHaveCount(0);
	expect(await toasts(bo)).not.toContain('Vault was shown to you: it is under Items.');
	expect(await inApp(bo, ({ m, g }) => g(m.items))).toEqual([]);
	expect(await bo.content()).not.toContain('Vault');
	expect((await inApp(ann, ({ m, g }) => g(m.items))).map((i) => i.data.title)).toEqual(['Vault']);

	// Hide: gone from Ann's page.
	await host.getByRole('button', { name: 'Hide Vault' }).click();
	await expect(itemsFold(ann)).toHaveCount(0);
	await expect.poll(async () => await toasts(ann)).toContain('Vault is no longer shown to you.');
	expect(await inApp(ann, ({ m, g }) => g(m.items))).toEqual([]);

	// Show to everyone: both pages have it.
	await showTo(host, 'Vault', 'Everyone');
	await expect(itemsFold(bo)).toBeVisible();
	await expect(itemsFold(ann)).toBeVisible();
});

test('a player who shut the fold has it opened again by the next item shown to them', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	await host.getByText('Items (0)', { exact: true }).click();
	for (const title of ['Vault', 'Map']) await addItem(host, title);
	await expect(host.getByText('Items (2)', { exact: true })).toBeVisible();
	await showTo(host, 'Vault', 'Everyone');
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
	// Ann shuts the fold; the next item opens it again
	await itemsFold(ann).click();
	await expect(ann.getByText('Vault', { exact: true })).toBeHidden();
	await showTo(host, 'Map', 'Everyone');
	await expect(itemsFold(ann)).toHaveText('Items (2)');
	await expect(ann.getByText('Map', { exact: true })).toBeVisible();
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
});

test('the host\u2019s items are rows that open: one line each while closed, a new one opened, and its words read across the panel', async ({ participant, app }) => {
	const host = await participant('host');
	await host.setViewportSize({ width: 1440, height: 900 });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await host.getByText('Items (0)', { exact: true }).click();
	await expect(host.getByText('No items yet. Players see an item when you show it to them.')).toBeVisible();
	await addItem(host, 'Vault');
	await addItem(host, 'Letter from the Baron', 'Meet me at the old mill at midnight.');
	const box = async (locator) => /** @type {{ width: number, height: number }} */ (await locator.boundingBox());
	const panel = await box(host.locator('[data-panel]', { has: host.locator('[data-item]') }));
	const text = host.getByText('Meet me at the old mill at midnight.');
	expect((await box(text)).width).toBeGreaterThan(panel.width * 0.7);
	// Shut, a row is its title and who sees it
	const row = host.locator('[data-item]', { hasText: 'Letter from the Baron' });
	await row.locator('summary').click();
	await expect(text).toBeHidden();
	expect((await box(row)).height).toBeLessThan(60);
	await expect(row.locator('summary')).toContainText('Hidden from players');
});

test('Cancel puts the form for a new item away with what was typed, and Everyone is offered once', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await host.getByText('Items (0)', { exact: true }).click();
	await host.getByRole('button', { name: 'Add item' }).click();
	await host.getByLabel('Title', { exact: true }).fill('Vau');
	await host.getByRole('button', { name: 'Cancel' }).click();
	await expect(host.getByLabel('Title', { exact: true })).toHaveCount(0);
	await expect(host.getByRole('button', { name: 'Add item' })).toBeFocused();
	await addItem(host, 'Vault');
	await showTo(host, 'Vault', 'Everyone');
	await expect(host.getByText('Shown to everyone')).toBeVisible();
	await host.getByRole('button', { name: 'Show to: Vault' }).click();
	await expect(host.getByRole('menuitem', { name: 'Everyone' })).toBeDisabled();
});

test('an empty title is told at the field, the text is a box of lines, and Delete asks first', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await host.getByText('Items (0)', { exact: true }).click();
	await host.getByRole('button', { name: 'Add item' }).click();
	const title = host.getByLabel('Title', { exact: true });
	await expect(title).toBeFocused();
	await host.getByRole('button', { name: 'Add item' }).click();
	await expect(title).toHaveAccessibleDescription(/Enter a title/);
	await expect(title).toBeFocused();
	await expect(host.getByLabel('Text', { exact: true })).toHaveJSProperty('tagName', 'TEXTAREA');

	await title.fill('Vault');
	await expect(title).not.toHaveAccessibleDescription(/Enter a title/);
	await host.getByLabel('Text', { exact: true }).fill('Line one\nLine two');
	await host.getByRole('button', { name: 'Add item' }).click();
	await expect(host.locator('[data-item]')).toHaveCount(1);

	const asked = host.getByRole('dialog', { name: 'Delete item?' });
	const remove = host.getByRole('button', { name: 'Delete Vault' });
	await remove.click();
	await expect(asked).toContainText('\u201cVault\u201d goes for everyone it was shown to. This can\u2019t be undone.');
	await asked.getByRole('button', { name: 'Cancel' }).click();
	await expect(host.locator('[data-item]')).toHaveCount(1);
	await remove.click();
	await asked.getByRole('button', { name: 'Delete item' }).click();
	await expect(host.locator('[data-item]')).toHaveCount(0);
});
