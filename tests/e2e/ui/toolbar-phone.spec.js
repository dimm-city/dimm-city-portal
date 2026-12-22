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

const HOST_MORE = ['End session', 'Save scene', 'Load scene', 'Players', 'Invite', 'Manage table', 'Fit to window'];
const PLAYER_MORE = ['Leave table', 'Players', 'Fit to window'];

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

test('on a wide window the entries stand in the toolbar and there is no More', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 1280, height: 800 } });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	for (const name of HOST_MORE) await expect(host.getByRole('button', { name, exact: true })).toBeVisible();
	await expect(host.getByRole('button', { name: 'More', exact: true })).toBeHidden();
});
