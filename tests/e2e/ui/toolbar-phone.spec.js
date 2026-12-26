import { test, expect } from '../helpers/fixtures.js';
import {
	createSession,
	drawStroke,
	drag,
	elementsOfKind,
	expectSameCanvas,
	joinSession,
	layoutProblems
} from '../helpers/portal.js';
import { canvasSelector } from '../helpers/selectors.js';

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

	await host.getByRole('button', { name: 'Text', exact: true }).click();
	const box = await host.locator(canvasSelector).boundingBox();
	await host.mouse.click(box.x + 100, box.y + 300);
	const input = host.getByPlaceholder('Text to insert');
	await input.fill('Hello');
	await host.mouse.click(box.x + 300, box.y + 100); // clicking elsewhere puts the text on the canvas
	await expect.poll(async () => (await elementsOfKind(host, 'Text')).length).toBe(1);
	await expectSameCanvas([host, ari], 1);
	expect(await elementsOfKind(ari, 'Text')).toHaveLength(1);
});

test('at 375 px the table panels give way while the dice tray is open and come back when it is closed', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 375, height: 812 } });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const panels = host.locator('.table-panels');
	await expect(panels).toBeVisible();
	const roll = host.getByRole('button', { name: 'Roll dice', exact: true });
	await roll.click();
	await expect(host.getByRole('button', { name: '1d20', exact: true })).toBeVisible();
	await expect(panels).toBeHidden();
	await host.keyboard.press('Escape');
	await expect(host.getByRole('button', { name: '1d20', exact: true })).toBeHidden();
	await expect(panels).toBeVisible();
});

const HOST_SESSION = ['Players', 'Invite', 'Manage table', 'Save scene', 'Load scene', 'End session'];
const HOST_MORE = ['Fit to window', ...HOST_SESSION];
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
		await expect(host.getByRole('button', { name: 'Roll dice', exact: true })).toBeVisible();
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
