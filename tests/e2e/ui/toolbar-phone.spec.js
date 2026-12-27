import { test, expect } from '../helpers/fixtures.js';
import {
	chooseEntry,
	createSession,
	drawStroke,
	drag,
	elementsOfKind,
	expectSameCanvas,
	joinSession,
	layoutProblems
} from '../helpers/portal.js';
import { canvasSelector } from '../helpers/selectors.js';

/** A tab of the phone's bar. */
const tab = (page, name) => page.getByRole('group', { name: 'Panels' }).getByRole('button', { name, exact: true });

test('at 375 px the host picks Eraser and erases a stroke, picks Text and adds text, and a player sees both', async ({
	participant,
	app
}) => {
	const host = await participant('host', { viewport: { width: 375, height: 700 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await drawStroke(host, [
		[60, 300],
		[200, 340],
		[300, 300]
	]);
	await expectSameCanvas([host, ari], 1);

	await host.getByRole('button', { name: 'Eraser', exact: true }).click();
	await drag(host, [
		[130, 280],
		[130, 360]
	]);
	await expect.poll(async () => (await elementsOfKind(host, 'Stroke')).length).toBe(0);
	await expectSameCanvas([host, ari], 0);

	// Text stands in More, and in the row while it is the chosen tool
	const text = host.getByRole('button', { name: 'Text', exact: true });
	await expect(text).toBeHidden();
	await chooseEntry(host, 'Text');
	await expect(host.locator('.toolbar-internalWidgetId--text-tool-widget')).toBeVisible();
	expect((await layoutProblems(host)).problems).toEqual([]);
	const box = await host.locator(canvasSelector).boundingBox();
	await host.mouse.click(box.x + 100, box.y + 300);
	const input = host.getByPlaceholder('Text to insert');
	await input.fill('Hello');
	await host.mouse.click(box.x + 300, box.y + 100); // clicking elsewhere puts the text on the canvas
	await expect.poll(async () => (await elementsOfKind(host, 'Text')).length).toBe(1);
	await expectSameCanvas([host, ari], 1);
	expect(await elementsOfKind(ari, 'Text')).toHaveLength(1);
});

test('at 375 px an open panel gives way while a tool’s menu is open, and a tab closes the menu', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 375, height: 812 } });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const panels = host.locator('.table-panels');
	await tab(host, 'Items').click();
	await expect(panels.getByRole('button', { name: 'Add item' })).toBeVisible();
	await host.locator('.toolbar-button.has-dropdown').filter({ hasText: 'Pen 1' }).click();
	const menu = host.locator('.toolbar-edgemenu');
	await expect(menu).toBeVisible();
	await expect(panels).toBeHidden();
	await tab(host, 'Dice').click();
	await expect(menu).toBeHidden();
	await expect(panels.getByRole('button', { name: '1d20', exact: true })).toBeVisible();
});

const HOST_SESSION = ['Players', 'Invite', 'Manage table (new tab)', 'Save scene', 'Load scene', 'End session'];
const HOST_MORE = ['Page', 'Text', 'Fog of war', 'Fit to window', ...HOST_SESSION];
const PLAYER_MORE = ['Fit to window', 'Players', 'Leave table'];

/** The secondary entries stand in More, each reachable, the page holds, and the focus comes back to More. */
async function expectMore(page, entries) {
	const more = page.getByRole('button', { name: 'More', exact: true });
	await expect(more).toBeVisible();
	for (const name of entries) await expect(page.getByRole('button', { name, exact: true })).toBeHidden();
	expect((await layoutProblems(page)).problems).toEqual([]);
	const box = await more.boundingBox();
	expect(box.width).toBeGreaterThanOrEqual(44);
	expect(box.height).toBeGreaterThanOrEqual(44);

	// From the keyboard: every entry in turn, and Escape gives the focus back
	await more.focus();
	await page.keyboard.press('Enter');
	const menu = page.getByRole('menu', { name: 'More' });
	await expect(menu).toBeVisible();
	await expect(menu.getByRole('menuitem')).toHaveText(entries);
	for (const name of entries) {
		const item = menu.getByRole('menuitem', { name, exact: true });
		await expect(item).toBeFocused();
		const r = await item.boundingBox();
		const width = await page.evaluate(() => document.documentElement.clientWidth);
		expect(r.x).toBeGreaterThanOrEqual(0);
		expect(r.x + r.width).toBeLessThanOrEqual(width);
		expect(r.height).toBeGreaterThanOrEqual(44);
		await page.keyboard.press('ArrowDown');
	}
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(more).toBeFocused();

	// The list opens under More, not in the middle of the screen
	await more.click();
	const list = await menu.boundingBox();
	const trigger = await more.boundingBox();
	expect(list.y).toBeGreaterThanOrEqual(trigger.y + trigger.height - 1);
	expect(list.y).toBeLessThan(trigger.y + trigger.height + 16);

	// Choosing an entry gives the focus back to More; one that opens a dialog gives it back when the dialog shuts
	await menu.getByRole('menuitem', { name: 'Fit to window', exact: true }).click();
	await expect(menu).toBeHidden();
	await expect(more).toBeFocused();
	await more.click();
	await menu.getByRole('menuitem', { name: 'Players', exact: true }).click();
	const players = page.locator('dialog[open]');
	await expect(players).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(players).toBeHidden();
	await expect(more).toBeFocused();
	expect((await layoutProblems(page)).problems).toEqual([]);
}

for (const doubled of [false, true]) {
	test(`at 375 px${doubled ? ' with the text doubled' : ''} the secondary entries stand in one menu, More, and the tools stay`, async ({
		participant,
		app
	}) => {
		const host = await participant('host', { viewport: { width: 375, height: 812 } });
		const id = await createSession(host, app.url, 'Dana', 'Friday Game');
		const ari = await participant('ari', { viewport: { width: 375, height: 812 } });
		await joinSession(ari, app.url, id, 'Ari');
		if (doubled) for (const page of [host, ari]) await page.addStyleTag({ content: 'html { font-size: 200%; }' });
		await expect(host.getByRole('button', { name: 'Eraser', exact: true })).toBeVisible();
		await expectMore(host, HOST_MORE);
		await expectMore(ari, PLAYER_MORE);
	});
}

test('on a wide window the session’s entries stand in one named menu, the last set apart, and the tools show their names', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 1280, height: 800 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(host.getByRole('button', { name: 'More', exact: true })).toBeHidden();
	const menu = host.getByRole('button', { name: 'Session', exact: true });
	await expect(menu).toHaveText('Session');
	await menu.click();
	const entries = host.getByRole('menu', { name: 'Session' }).getByRole('menuitem');
	await expect(entries).toHaveText(HOST_SESSION);
	const [before, last] = [await entries.nth(4).boundingBox(), await entries.nth(5).boundingBox()];
	expect(last.y - (before.y + before.height)).toBeGreaterThanOrEqual(4);
	await host.keyboard.press('Escape');

	// Every name under its icon, inside its button, all on one line
	const lines = new Set();
	for (const name of ['Undo', 'Fit to window', 'Page', 'Image', 'Pen 2', 'Eraser', 'Select', 'Text', 'Pan', 'Fog of war', 'Chat', 'Roll dice']) {
		const button = host.getByRole('button', { name, exact: true });
		const label = button.locator('label');
		await expect(label, name).toHaveCSS('opacity', '1');
		const [b, l, icon] = [await button.boundingBox(), await label.boundingBox(), await button.locator('.toolbar-icon').first().boundingBox()];
		expect(icon.y + icon.height, name).toBeLessThanOrEqual(l.y + 1);
		lines.add(Math.round(l.y));
		expect(l.x, name).toBeGreaterThanOrEqual(b.x);
		expect(l.x + l.width, name).toBeLessThanOrEqual(b.x + b.width + 0.5);
		expect(l.y + l.height, name).toBeLessThanOrEqual(b.y + b.height + 0.5);
	}
	expect(lines.size).toBe(1);
	expect((await layoutProblems(host)).problems).toEqual([]);
	const rows = await host.locator('.toolbar-root').evaluate((t) => new Set([...t.querySelectorAll('.toolbar-button')].filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().bottom))).size);
	expect(rows).toBe(1);

	const ari = await participant('ari', { viewport: { width: 1280, height: 800 } });
	await joinSession(ari, app.url, id, 'Ari');
	await ari.getByRole('button', { name: 'Session', exact: true }).click();
	await expect(ari.getByRole('menuitem')).toHaveText(['Players', 'Leave table']);
});

test('on a phone the panels are tabs under the board: one open at a time, over its lower half, with one row of tools above', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 430, height: 932 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari', { viewport: { width: 375, height: 812 } });
	await joinSession(ari, app.url, id, 'Ari');
	await expect(host.getByRole('group', { name: 'Panels' }).getByRole('button')).toHaveText(['Items', 'Chat', 'Dice']);
	// A player with nothing shown to them has no Items
	await expect(ari.getByRole('group', { name: 'Panels' }).getByRole('button')).toHaveText(['Chat', 'Dice']);
	for (const page of [host, ari]) {
		expect((await layoutProblems(page)).problems).toEqual([]);
		expect((await page.locator('.toolbar-root').boundingBox()).height).toBeLessThanOrEqual(64);
		expect((await page.locator('.tab-bar').boundingBox()).height).toBeLessThanOrEqual(64);
	}

	const shown = {
		Items: host.locator('.table-panels').getByRole('button', { name: 'Add item' }),
		Chat: host.getByRole('textbox', { name: 'Message', exact: true }),
		Dice: host.getByRole('button', { name: '1d20', exact: true })
	};
	const board = await host.locator('.imageEditorContainer').boundingBox();
	for (const name of ['Items', 'Chat', 'Dice', 'Items']) {
		await tab(host, name).click();
		for (const [other, content] of Object.entries(shown)) {
			await expect(tab(host, other)).toHaveAttribute('aria-expanded', String(other === name));
			if (other === name) await expect(content).toBeVisible();
			else await expect(content).toBeHidden();
		}
		const panel = await host.locator(name === 'Chat' ? '.chat-panel' : '.table-panels').boundingBox();
		expect(panel.y, name).toBeGreaterThanOrEqual(board.y + board.height / 2 - 1);
		expect(panel.y + panel.height, name).toBeLessThanOrEqual((await host.locator('.tab-bar').boundingBox()).y + 1);
		// What is drawn goes from edge to edge
		const drawn = await host.locator(name === 'Chat' ? '.chat-panel' : '.table-panels [data-panel]:visible').first().boundingBox();
		expect([drawn.x, drawn.width], name).toEqual([board.x, board.width]);
	}
	// The same tab closes it
	await tab(host, 'Items').click();
	await expect(shown.Items).toBeHidden();

	// Closing the chat, and a roll, which makes way for the dice, give the keyboard back to the tab
	await tab(host, 'Chat').click();
	await expect(shown.Chat).toBeFocused();
	await host.keyboard.press('Escape');
	await expect(tab(host, 'Chat')).toBeFocused();
	await tab(host, 'Dice').click();
	await shown.Dice.click();
	await expect(shown.Dice).toBeHidden();
	await expect(tab(host, 'Dice')).toBeFocused();

	// What the host shows a player opens for them, and a message that came in is marked on the tab
	await tab(host, 'Items').click();
	await shown.Items.click();
	await host.getByLabel('Title', { exact: true }).fill('A letter');
	await shown.Items.click();
	await host.getByRole('button', { name: 'Show to: A letter' }).click();
	await host.getByRole('menuitem', { name: 'Everyone' }).click();
	await expect(ari.locator('.table-panels').getByText('A letter', { exact: true })).toBeVisible();
	await expect(tab(ari, 'Items')).toHaveAttribute('aria-expanded', 'true');
	await tab(host, 'Chat').click();
	await shown.Chat.fill('hello');
	await shown.Chat.press('Enter');
	await expect(ari.getByRole('button', { name: 'Chat, 1 unread' })).toBeVisible();

	// Wider, there is no bar: the folds stand over the board, as they were left
	await ari.setViewportSize({ width: 1024, height: 768 });
	await expect(ari.getByRole('group', { name: 'Panels' })).toHaveCount(0);
	await expect(ari.locator('.table-panels').getByText('A letter', { exact: true })).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Roll dice', exact: true })).toBeVisible();
});
