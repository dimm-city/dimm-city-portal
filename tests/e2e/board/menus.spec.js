import { test, expect } from '../helpers/fixtures.js';
import { createSession, drawStroke, elements, inApp } from '../helpers/portal.js';

// The drawing library's own tool menus, as the Portal finishes them: names, states and the colour picker.

const menu = (page) => page.locator('.toolbar-edgemenu');
const picker = (page) => page.locator('#clr-picker');

/** The host's table, with the menu of a tool open: a tool's first press chooses it, the next opens its menu. */
async function withMenu(participant, app, tool) {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const button = host.locator('.toolbar-button.has-dropdown').filter({ hasText: tool }).first();
	await button.click();
	if (!(await menu(host).isVisible())) await button.click();
	await expect(menu(host)).toBeVisible();
	return host;
}

/** The colour the chosen pen draws with now, as #rrggbb. */
const penColour = (page) =>
	inApp(page, ({ ed }) => {
		const pen = ed.toolController.getPrimaryTools().find((tool) => tool.isEnabled());
		return pen.getColor().toHexString().slice(0, 7);
	});

test('a colour typed in the picker is the pen’s at once, Escape puts the old one back and closes the picker alone, Enter keeps the new one', async ({ participant, app }) => {
	const host = await withMenu(participant, app, 'Pen 1');
	const field = menu(host).getByLabel('Colour', { exact: true });
	const before = await penColour(host);

	await field.click();
	await expect(picker(host)).toHaveClass(/\bclr-open\b/);
	const code = host.getByLabel('Colour code');
	await code.fill('#12ab34');
	await code.dispatchEvent('change');
	await expect.poll(() => penColour(host)).toBe('#12ab34');
	await host.keyboard.press('Escape');
	await expect(picker(host)).not.toHaveClass(/\bclr-open\b/);
	await expect(menu(host)).toBeVisible();
	await expect.poll(() => penColour(host)).toBe(before);

	await field.click();
	await code.fill('#12ab34');
	await code.press('Enter');
	await expect(picker(host)).not.toHaveClass(/\bclr-open\b/);
	await expect(menu(host)).toBeVisible();
	await expect.poll(() => penColour(host)).toBe('#12ab34');
	await host.keyboard.press('Escape');
	await expect(menu(host)).toBeHidden();
});

test('a press on a ready colour takes it and closes the picker, and the next stroke has it', async ({ participant, app }) => {
	const host = await withMenu(participant, app, 'Pen 1');
	await menu(host).getByLabel('Colour', { exact: true }).click();
	const ready = picker(host).locator('.clr-swatches button').nth(1);
	const colour = await ready.evaluate((b) => getComputedStyle(b).color);
	await ready.click();
	await expect(picker(host)).not.toHaveClass(/\bclr-open\b/);
	const hex = `#${colour.match(/\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
	await expect.poll(() => penColour(host)).toBe(hex);
	await host.keyboard.press('Escape');
	await drawStroke(host, [[300, 400], [450, 450]]);
	await expect.poll(async () => (await elements(host)).length).toBe(1);
	expect(await inApp(host, ({ ed }) => ed.image.getAllElements()[0].getStyle().color.toHexString().slice(0, 7))).toBe(hex);
});

test('the field of a colour shows that colour, and its button is not a second, nameless stop for the keyboard', async ({ participant, app }) => {
	const host = await withMenu(participant, app, 'Pen 1');
	const field = menu(host).locator('.clr-field').first();
	await expect(field).toBeVisible();
	const shown = await field.evaluate((f) => getComputedStyle(f.querySelector('button')).color);
	const [r, g, b] = shown.match(/\d+/g).map(Number);
	expect(`#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`).toBe(await penColour(host));
	await expect(field.locator('button')).toHaveAttribute('aria-hidden', 'true');
	await expect(field.locator('button')).toHaveAttribute('tabindex', '-1');
});

test('the Pan and Select settings are switches that say whether they are on, and the zoom buttons say what they do', async ({ participant, app }) => {
	const host = await withMenu(participant, app, 'Pan');
	const settings = menu(host).getByRole('switch');
	expect(await settings.count()).toBeGreaterThan(1);
	const first = settings.first();
	const before = await first.getAttribute('aria-checked');
	await first.click();
	await expect(first).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
	const scale = () => inApp(host, ({ ed }) => ed.viewport.getScaleFactor());
	const from = await scale();
	await menu(host).getByRole('button', { name: 'Zoom in' }).click();
	await expect.poll(scale).toBeGreaterThan(from);
	await menu(host).getByRole('button', { name: 'Zoom out' }).click();
	await expect.poll(scale).toBeCloseTo(from, 3);
});

test('a tool’s name shows under the toolbar while the mouse rests on it, and makes way once the tool is pressed', async ({ participant, app }) => {
	// Narrower than the names need to stand under the icons
	const host = await participant('host', { viewport: { width: 700, height: 700 } });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const eraser = host.locator('.toolbar-internalWidgetId--eraser-tool-widget > .toolbar-button');
	const name = eraser.locator('label');
	await expect(name).toHaveCSS('opacity', '0');
	await eraser.hover();
	await expect(name).toHaveCSS('opacity', '1');
	await eraser.click();
	await expect(name).toHaveCSS('opacity', '0');
});

test('no menu has a control without a name', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const tools = host.locator('.toolbar-edge-toolbar .toolbar-button.has-dropdown');
	const seen = [];
	for (let i = 0; i < (await tools.count()); i++) {
		await tools.nth(i).click();
		if (!(await menu(host).isVisible())) await tools.nth(i).click();
		await expect(menu(host)).toBeVisible();
		seen.push((await tools.nth(i).innerText()).trim());
		const controls = menu(host).locator('button:visible, input:visible, select:visible, [role="switch"]:visible');
		for (const control of await controls.all()) {
			if ((await control.getAttribute('aria-hidden')) === 'true') continue;
			await expect(control, seen.at(-1)).toHaveAccessibleName(/\p{L}|\d/u);
		}
		await host.keyboard.press('Escape');
		await expect(menu(host)).toBeHidden();
	}
	expect(seen.length).toBeGreaterThan(6);
});
