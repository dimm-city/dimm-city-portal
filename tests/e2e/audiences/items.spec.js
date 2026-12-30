import { test, expect } from '../helpers/fixtures.js';
import { PNG_1PX, barButton, createSession, inApp, joinSession, openPanel, toasts } from '../helpers/portal.js';

const SECRET = 'The vault code is <b>4417</b>';
/** The button of the Handouts panel: a player has one only while something is shown to them. @param {import('@playwright/test').Page} page */
const itemsButton = (page) => barButton(page, 'Handouts');

/** Write a handout with the host's form. @param {import('@playwright/test').Page} host @param {string} title @param {string} [text] */
async function addItem(host, title, text) {
	await host.getByRole('button', { name: 'New handout' }).click();
	await host.getByLabel('Title', { exact: true }).fill(title);
	if (text) await host.getByRole('textbox', { name: 'Text', exact: true }).fill(text);
	await host.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(host.getByRole('button', { name: `Delete ${title}` })).toBeVisible();
}
/** Press an entry of who sees a handout, in its open row's menu. @param {import('@playwright/test').Page} host @param {string} title @param {string} entry */
async function seen(host, title, entry) {
	await host.getByRole('button', { name: `Who sees it: ${title}` }).click();
	await host.getByRole('menuitem', { name: entry, exact: true }).click();
}

test('a handout shown to one player is on that player\'s page and not on the other\'s, and Hide takes it back', { tag: '@smoke' }, async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	const bo = await participant('bo');
	await joinSession(bo, app.url, id, 'Bo');

	// The host writes one: it starts for the host alone.
	await openPanel(host, 'items');
	await addItem(host, 'Vault', SECRET);
	await expect(host.getByText('Only you see it', { exact: true })).toBeVisible();
	await expect(itemsButton(ann)).toHaveCount(0);

	// Show to a seat: Ann's page lists it, as text; Bo's page has nothing of it.
	await seen(host, 'Vault', 'Show to Ann');
	await expect(host.getByText('Shown to Ann', { exact: true })).toBeVisible();
	// Ann is told, and the panel opens by itself
	await expect.poll(async () => await toasts(ann)).toContain('Vault was shown to you: it is under Handouts.');
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
	await expect(ann.getByText(SECRET)).toBeVisible();
	await expect(ann.locator('[data-item] b')).toHaveCount(0);
	await expect(itemsButton(bo)).toHaveCount(0);
	expect(await toasts(bo)).not.toContain('Vault was shown to you: it is under Handouts.');
	expect(await inApp(bo, ({ m, g }) => g(m.items))).toEqual([]);
	expect(await bo.content()).not.toContain('Vault');
	expect((await inApp(ann, ({ m, g }) => g(m.items))).map((i) => i.data.title)).toEqual(['Vault']);

	// Shown to Bo too, then hidden from Ann alone: gone from her page, not from his.
	await seen(host, 'Vault', 'Show to Bo');
	await expect(host.getByText('Shown to Ann, Bo', { exact: true })).toBeVisible();
	await expect(itemsButton(bo)).toBeVisible();
	await seen(host, 'Vault', 'Hide from Ann');
	await expect(itemsButton(ann)).toHaveCount(0);
	await expect.poll(async () => await toasts(ann)).toContain('Vault is no longer shown to you.');
	expect(await inApp(ann, ({ m, g }) => g(m.items))).toEqual([]);

	await expect(host.getByText('Shown to Bo', { exact: true })).toBeVisible();
	expect((await inApp(bo, ({ m, g }) => g(m.items))).map((i) => i.data.title)).toEqual(['Vault']);

	// Show to everyone: both pages have it. Hide from everyone: neither.
	await seen(host, 'Vault', 'Show to everyone');
	await expect(itemsButton(ann)).toBeVisible();
	await expect(host.getByText('Shown to everyone', { exact: true })).toBeVisible();
	await seen(host, 'Vault', 'Hide from everyone');
	for (const page of [ann, bo]) await expect(itemsButton(page)).toHaveCount(0);
	await expect(host.getByText('Only you see it', { exact: true })).toBeVisible();
});

test('a player who closed the panel has it opened again by the next handout shown to them', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	await openPanel(host, 'items');
	for (const title of ['Vault', 'Map']) await addItem(host, title);
	await expect(host.locator('[data-item]')).toHaveCount(2);
	await seen(host, 'Vault', 'Show to everyone');
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
	// Ann closes the panel; the next item opens it again
	await itemsButton(ann).click();
	await expect(ann.getByText('Vault', { exact: true })).toBeHidden();
	await seen(host, 'Map', 'Show to everyone');
	await expect(ann.locator('[data-item]')).toHaveCount(2);
	await expect(ann.getByText('Map', { exact: true })).toBeVisible();
	await expect(ann.getByText('Vault', { exact: true })).toBeVisible();
});

test('the host\u2019s handouts are rows that open: one line each while closed, a new one opened, and its words read across the panel', async ({ participant, app }) => {
	const host = await participant('host');
	await host.setViewportSize({ width: 1440, height: 900 });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await openPanel(host, 'items');
	await expect(host.getByText('Letters, pictures and clues for your players. Only you see one until you show it.')).toBeVisible();
	await addItem(host, 'Vault');
	await addItem(host, 'Letter from the Baron', 'Meet me at the old mill at midnight.');
	const box = async (locator) => /** @type {{ width: number, height: number }} */ (await locator.boundingBox());
	const panel = await box(host.getByRole('region', { name: 'Handouts', exact: true }));
	const text = host.getByText('Meet me at the old mill at midnight.');
	expect((await box(text)).width).toBeGreaterThan(panel.width * 0.7);
	// Shut, a row is its title and who sees it
	const row = host.locator('[data-item]', { hasText: 'Letter from the Baron' });
	await row.locator('summary').click();
	await expect(text).toBeHidden();
	// Its name on one line and who sees it on another: a third would make it 80 or more
	expect((await box(row)).height).toBeLessThan(70);
	await expect(row.locator('summary')).toContainText('Only you see it');
});

test('Cancel puts the form for a new handout away with what was typed', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await openPanel(host, 'items');
	await host.getByRole('button', { name: 'New handout' }).click();
	await host.getByLabel('Title', { exact: true }).fill('Vau');
	await host.getByRole('button', { name: 'Cancel' }).click();
	await expect(host.getByLabel('Title', { exact: true })).toHaveCount(0);
	const add = host.getByRole('button', { name: 'New handout' });
	await expect(add).toBeFocused();
	await add.click();
	await expect(host.getByLabel('Title', { exact: true })).toHaveValue('');
});

/** Give the form a picture; `more` bytes after its end make it another. @param {import('@playwright/test').Page} host @param {string} button @param {number} [more] */
async function choosePicture(host, button, more = 0) {
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), host.getByRole('button', { name: button, exact: true }).click()]);
	await chooser.setFiles({ name: 'picture.png', mimeType: 'image/png', buffer: Buffer.from([...PNG_1PX, ...Array(more).fill(0)]) });
}

test('a handout with a picture reaches the player, opens large, and is changed under their eyes', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	await openPanel(host, 'items');
	await host.getByRole('button', { name: 'New handout' }).click();
	await host.getByLabel('Title', { exact: true }).fill('Vault');
	await choosePicture(host, 'Choose a picture');
	await host.getByRole('button', { name: 'Save', exact: true }).click();
	await seen(host, 'Vault', 'Show to Ann');
	const drawn = (page, name) => page.getByRole('region', { name: 'Handouts' }).getByRole('img', { name }).evaluate((img) => /** @type {HTMLImageElement} */ (img).naturalWidth);
	await expect.poll(() => drawn(ann, 'Vault')).toBeGreaterThan(0);
	const first = await ann.getByRole('img', { name: 'Vault' }).getAttribute('src');
	await ann.getByRole('button', { name: 'Show the picture of Vault large' }).click();
	await expect(ann.getByRole('dialog', { name: 'Vault' }).getByRole('img')).toBeVisible();
	await ann.keyboard.press('Escape');
	await expect(ann.getByRole('dialog', { name: 'Vault' })).toBeHidden();
	await expect(ann.getByRole('region', { name: 'Handouts' })).toBeVisible();

	// Another title, a text and another picture, with nobody's sight of it changed
	await host.getByRole('button', { name: 'Edit Vault' }).click();
	await expect(host.getByLabel('Title', { exact: true })).toHaveValue('Vault');
	await host.getByLabel('Title', { exact: true }).fill('The open vault');
	await host.getByRole('textbox', { name: 'Text', exact: true }).fill('It is empty.');
	await choosePicture(host, 'Change', 9);
	await host.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(host.getByRole('button', { name: 'Edit The open vault' })).toBeFocused();
	await expect(ann.getByText('The open vault', { exact: true })).toBeVisible();
	await expect(ann.getByText('It is empty.')).toBeVisible();
	await expect.poll(() => ann.getByRole('img', { name: 'The open vault' }).getAttribute('src')).not.toBe(first);
	await expect(host.getByText('Shown to Ann', { exact: true })).toBeVisible();

	// And with no picture
	await host.getByRole('button', { name: 'Edit The open vault' }).click();
	await host.getByRole('button', { name: 'Remove', exact: true }).click();
	await host.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(ann.getByRole('region', { name: 'Handouts' }).getByRole('img')).toHaveCount(0);
});

test('an empty title is told at the field, the text is a box of lines, and Delete asks first', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await openPanel(host, 'items');
	await host.getByRole('button', { name: 'New handout' }).click();
	const title = host.getByLabel('Title', { exact: true });
	await expect(title).toBeFocused();
	await host.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(title).toHaveAccessibleDescription(/Enter a title/);
	await expect(title).toBeFocused();
	await expect(host.getByRole('textbox', { name: 'Text', exact: true })).toHaveJSProperty('tagName', 'TEXTAREA');

	await title.fill('Vault');
	await expect(title).not.toHaveAccessibleDescription(/Enter a title/);
	await host.getByRole('textbox', { name: 'Text', exact: true }).fill('Line one\nLine two');
	await host.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(host.locator('[data-item]')).toHaveCount(1);

	const asked = host.getByRole('dialog', { name: 'Delete handout?' });
	const remove = host.getByRole('button', { name: 'Delete Vault' });
	await remove.click();
	await expect(asked).toContainText('\u201cVault\u201d goes for everyone it was shown to. This can\u2019t be undone.');
	await asked.getByRole('button', { name: 'Cancel' }).click();
	await expect(host.locator('[data-item]')).toHaveCount(1);
	await remove.click();
	await asked.getByRole('button', { name: 'Delete handout' }).click();
	await expect(host.locator('[data-item]')).toHaveCount(0);
});

test('a handout that comes while a player reads another panel is counted on the button, opened from the toast and marked new', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ann = await participant('ann');
	await joinSession(ann, app.url, id, 'Ann');
	await openPanel(ann, 'chat');
	await openPanel(host, 'items');
	for (const title of ['Vault', 'Letter', 'Map']) {
		await addItem(host, title);
		await seen(host, title, 'Show to everyone');
	}
	const counted = (/** @type {number} */ n) => ann.locator('.bar').getByRole('button', { name: `Handouts, ${n} unread`, exact: true });
	await expect(counted(3)).toBeVisible();
	await expect(ann.getByRole('log', { name: 'Chat messages' })).toBeVisible();
	// One that is taken back is no longer waiting
	await seen(host, 'Letter', 'Hide from everyone');
	await expect(counted(2)).toBeVisible();

	await ann.getByRole('button', { name: 'Open', exact: true }).last().click();
	await expect(ann.locator('[data-item]')).toHaveText([/^Vault New/, /^Map New/]);
	await expect(itemsButton(ann)).toBeVisible();
	// Seen, they are not new the next time
	await openPanel(ann, 'chat');
	await openPanel(ann, 'items');
	await expect(ann.locator('[data-item]')).toHaveText(['Vault', 'Map']);
});
