import { test, expect } from '../helpers/fixtures.js';
import {
	barButton,
	chooseTool,
	createSession,
	drag,
	drawStroke,
	elementsOfKind,
	expectSameCanvas,
	joinSession,
	joinWithoutToken,
	layoutProblems
} from '../helpers/portal.js';
import { canvasSelector } from '../helpers/selectors.js';

// The table's bar and its panels, on a wide window and on a phone.

const TOOLS = ['Select', 'Pan', 'Pen', 'Eraser', 'Text', 'Fog of war', 'Point and measure', 'Add a token', 'Add a picture', 'Undo', 'Redo'];
/** A tab of the phone's bar. */
const tab = (page, name) => page.getByRole('group', { name: 'Panels' }).getByRole('button', { name, exact: true });
const panel = (page, name) => page.getByRole('region', { name, exact: true });
/** On how many lines these stand: how many heights their middles are at. */
const lines = (buttons) => Promise.all(buttons.map(async (b) => b.boundingBox())).then((boxes) => new Set(boxes.map((b) => Math.round((b.y + b.height / 2) / 4))).size);

test('on a wide window the bar is one line: the scene, the tools, the panels and the Table menu; a player has one tool, pointing', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 1280, height: 800 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ends = ['Dice', 'Handouts', 'Chat', 'Players', 'Table'];
	const all = [host.getByRole('button', { name: 'Scenes: Scene 1' }), ...[...TOOLS, ...ends].map((name) => barButton(host, name))];
	for (const button of all) await expect(button).toBeVisible();
	expect(await lines(all)).toBe(1);
	expect((await layoutProblems(host)).problems).toEqual([]);
	await barButton(host, 'Table').click();
	await expect(host.getByRole('menuitem')).toHaveText(['Manage table', 'Pause session', 'Leave table', 'Delete table']);
	await host.keyboard.press('Escape');
	await expect(barButton(host, 'Table')).toBeFocused();

	const ari = await participant('ari', { viewport: { width: 1280, height: 800 } });
	await joinSession(ari, app.url, id, 'Ari');
	await expect(ari.locator('.bar')).toContainText('Friday Game');
	await expect(ari.getByRole('toolbar')).toHaveCount(0);
	await expect(ari.locator('.bar').getByRole('button')).toHaveCount(6);
	for (const name of ['Point and measure', 'Player token', 'Dice', 'Chat', 'Players', 'Table']) await expect(barButton(ari, name)).toBeVisible();
	await barButton(ari, 'Table').click();
	await expect(ari.getByRole('menuitem')).toHaveText(['Leave table']);
});

test('a button shows its name under itself on hover and on keyboard focus, and one tool is in hand at a time', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(barButton(host, 'Select')).toHaveAttribute('aria-pressed', 'true');
	const eraser = barButton(host, 'Eraser');
	const name = eraser.getByText('Eraser', { exact: true });
	await expect(name).toBeHidden();
	await eraser.hover();
	await expect(name).toBeVisible();
	expect((await name.boundingBox()).y).toBeGreaterThanOrEqual((await eraser.boundingBox()).y + (await eraser.boundingBox()).height);
	await host.mouse.move(300, 500);
	await expect(name).toBeHidden();
	await barButton(host, 'Pen').focus();
	await host.keyboard.press('Tab');
	await expect(eraser).toBeFocused();
	await expect(name).toBeVisible();
	// The keyboard stays on the bar
	await host.keyboard.press('Enter');
	await expect(eraser).toHaveAttribute('aria-pressed', 'true');
	await expect(eraser).toBeFocused();
	await expect(host.getByRole('toolbar').locator('[aria-pressed="true"]')).toHaveCount(1);
	// Once pressed it goes, so that it does not cover what the press brought, until the pointer comes back
	const token = barButton(host, 'Add a token');
	const label = token.getByText('Add a token', { exact: true });
	await token.click();
	await host.getByRole('form', { name: 'New token' }).getByLabel('Name').fill('Goblin');
	await host.keyboard.press('Enter');
	await expect(host.getByRole('group', { name: 'Selection', exact: true })).toBeVisible();
	await expect(label).toBeHidden();
	await host.mouse.move(300, 500);
	await token.hover();
	await expect(label).toBeVisible();
});

test('a panel opens beside the board, one at a time, and takes the keyboard; Escape and its button close it', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const board = async () => (await host.locator(canvasSelector).boundingBox()).width;
	const wide = await board();
	for (const name of ['Handouts', 'Chat', 'Players']) {
		await barButton(host, name).click();
		await expect(panel(host, name)).toBeVisible();
		await expect(host.locator('.side-panel:visible')).toHaveCount(1);
		await expect(barButton(host, name)).toHaveAttribute('aria-expanded', 'true');
		expect(await panel(host, name).evaluate((p) => p.contains(document.activeElement)), name).toBe(true);
		// Beside the board, not over it
		await expect.poll(board).toBeLessThan(wide - 200);
	}
	await host.keyboard.press('Escape');
	await expect(host.locator('.side-panel:visible')).toHaveCount(0);
	await expect(barButton(host, 'Players')).toBeFocused();
	await expect.poll(board).toBe(wide);
	await barButton(host, 'Handouts').click();
	await barButton(host, 'Handouts').click();
	await expect(panel(host, 'Handouts')).toBeHidden();
});

test('the dice are a tray on the board, out beside an open panel until they are put away', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await barButton(host, 'Chat').click();
	const board = await host.locator(canvasSelector).boundingBox();
	await barButton(host, 'Dice').click();
	const tray = panel(host, 'Dice');
	await expect(tray).toBeVisible();
	await expect(tray).toBeFocused();
	await expect(panel(host, 'Chat')).toBeVisible();
	expect(await host.locator(canvasSelector).boundingBox()).toEqual(board);
	// It stays for the next throw, whose result is in the chat
	await tray.getByRole('button', { name: '1d20', exact: true }).click();
	await expect(panel(host, 'Chat')).toContainText(/rolled 1d20: \d+/, { timeout: 45_000 });
	await expect(tray).toBeVisible();
	await tray.getByRole('button', { name: '1d6', exact: true }).focus();
	await host.keyboard.press('Escape');
	await expect(tray).toBeHidden();
	await expect(barButton(host, 'Dice')).toBeFocused();
	await expect(panel(host, 'Chat')).toBeVisible();
});

test('at 375 px the host erases a stroke with Eraser and adds a text with Text, and a player sees both', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 375, height: 700 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');

	await drawStroke(host, [
		[60, 300],
		[200, 340],
		[300, 300]
	]);
	await expectSameCanvas([host, ari], 1);

	await chooseTool(host, 'Eraser');
	await drag(host, [
		[130, 280],
		[130, 360]
	]);
	await expect.poll(async () => (await elementsOfKind(host, 'Stroke')).length).toBe(0);
	await expectSameCanvas([host, ari], 0);

	await chooseTool(host, 'Text');
	expect((await layoutProblems(host)).problems).toEqual([]);
	const box = await host.locator(canvasSelector).boundingBox();
	await host.mouse.click(box.x + 100, box.y + 300);
	const input = host.getByPlaceholder('Text to insert');
	await input.fill('Hello');
	await host.mouse.click(box.x + 300, box.y + 200); // clicking elsewhere puts the text on the canvas
	await expect.poll(async () => (await elementsOfKind(host, 'Text')).length).toBe(1);
	await expectSameCanvas([host, ari], 1);
	expect(await elementsOfKind(ari, 'Text')).toHaveLength(1);
});

for (const [width, doubled] of [[320, false], [375, false], [375, true]]) {
	test(`on a ${width} px phone${doubled ? ' with the text doubled' : ''} the tools stand in one line under the scene, each a finger wide`, async ({ participant, app }) => {
		const host = await participant('host', { viewport: { width, height: 812 } });
		await createSession(host, app.url, 'Dana', 'Friday Game');
		if (doubled) await host.addStyleTag({ content: 'html { font-size: 200%; }' });
		const tools = TOOLS.map((name) => barButton(host, name));
		for (const tool of tools) await expect(tool).toBeVisible();
		if (!doubled) expect(await lines(tools)).toBe(1);
		expect((await layoutProblems(host)).problems).toEqual([]);
		for (const tool of tools) expect((await tool.boundingBox()).height).toBeGreaterThanOrEqual(40);
		// Its options stand under it, inside the window
		for (const name of ['Pen', 'Eraser', 'Text', 'Fog of war']) {
			await barButton(host, name).click();
			const options = await host.getByRole('group', { name, exact: true }).boundingBox();
			expect(options.x, name).toBeGreaterThanOrEqual(0);
			expect(options.x + options.width, name).toBeLessThanOrEqual(width);
			expect(options.y, name).toBeGreaterThanOrEqual((await host.locator('.bar').boundingBox()).height - 1);
		}
	});
}

test('on a phone the panels are tabs under the board: one open at a time, over its lower half, or the dice', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 430, height: 932 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari', { viewport: { width: 375, height: 812 } });
	await joinSession(ari, app.url, id, 'Ari');
	await expect(host.getByRole('group', { name: 'Panels' }).getByRole('button')).toHaveText(['Dice', 'Handouts', 'Chat', 'Players']);
	// A player with nothing shown to them has no Handouts
	await expect(ari.getByRole('group', { name: 'Panels' }).getByRole('button')).toHaveText(['Dice', 'Chat', 'Players']);
	for (const page of [host, ari]) expect((await layoutProblems(page)).problems).toEqual([]);

	const shown = {
		Handouts: host.getByRole('button', { name: 'New handout' }),
		Chat: host.getByRole('textbox', { name: 'Message', exact: true }),
		Players: panel(host, 'Players').getByText('Dana (host)')
	};
	const [bar, tabs] = [await host.locator('.bar').boundingBox(), await host.locator('.tab-bar').boundingBox()];
	const middle = (bar.y + bar.height + tabs.y) / 2;
	for (const name of ['Handouts', 'Chat', 'Players', 'Handouts']) {
		await tab(host, name).click();
		for (const [other, content] of Object.entries(shown)) {
			await expect(tab(host, other)).toHaveAttribute('aria-expanded', String(other === name));
			if (other === name) await expect(content).toBeVisible();
			else await expect(content).toBeHidden();
		}
		const open = await host.locator('.side-panel:visible').boundingBox();
		expect(open.y, name).toBeGreaterThanOrEqual(middle - 40);
		expect(Math.abs(open.y + open.height - tabs.y), name).toBeLessThanOrEqual(1);
		// What is drawn goes from edge to edge
		expect([open.x, open.width], name).toEqual([0, 430]);
	}
	// The message and its button fill the panel's line
	await tab(host, 'Chat').click();
	const send = await host.getByRole('button', { name: 'Send', exact: true }).boundingBox();
	expect(430 - (send.x + send.width)).toBeCloseTo((await shown.Chat.boundingBox()).x, 0);
	await tab(host, 'Handouts').click();
	// The same tab closes it
	await tab(host, 'Handouts').click();
	await expect(shown.Handouts).toBeHidden();

	// Closing the chat, and a roll, which makes way for the dice, give the keyboard back to the tab
	await tab(host, 'Chat').click();
	await host.keyboard.press('Escape');
	await expect(tab(host, 'Chat')).toBeFocused();
	const d20 = panel(host, 'Dice').getByRole('button', { name: '1d20', exact: true });
	await tab(host, 'Players').click();
	const invite = await panel(host, 'Players').getByRole('button', { name: 'Invite players' }).boundingBox();
	await tab(host, 'Dice').click();
	await expect(shown.Players).toBeHidden();
	await tab(host, 'Players').click();
	await expect(d20).toBeHidden();
	await tab(host, 'Dice').click();
	await expect(shown.Players).toBeHidden();
	const tray = await panel(host, 'Dice').boundingBox();
	expect(Math.abs(tray.y + tray.height - tabs.y)).toBeLessThanOrEqual(1);
	expect([tray.x, tray.width]).toEqual([0, 430]);
	expect((await panel(host, 'Dice').getByRole('button').first().boundingBox()).x, 'as far from the edge as in a panel').toBe(invite.x);
	await d20.click();
	await expect(d20).toBeHidden();
	await expect(tab(host, 'Dice')).toBeFocused();

	// What the host shows a player opens for them, and what came in the chat is counted on the tab
	await tab(host, 'Handouts').click();
	await shown.Handouts.click();
	await host.getByLabel('Title', { exact: true }).fill('A letter');
	await host.getByRole('button', { name: 'Save', exact: true }).click();
	// The buttons under it stand equally far apart
	const [who, edit, remove] = await Promise.all(['Who sees it: A letter', 'Edit A letter', 'Delete A letter'].map((name) => host.getByRole('button', { name }).boundingBox()));
	expect(edit.x - (who.x + who.width)).toBeGreaterThanOrEqual(8);
	expect(remove.x - (edit.x + edit.width)).toBeCloseTo(edit.x - (who.x + who.width), 0);
	await host.getByRole('button', { name: 'Who sees it: A letter' }).click();
	await host.getByRole('menuitem', { name: 'Show to everyone' }).click();
	await expect(panel(ari, 'Handouts').getByText('A letter', { exact: true })).toBeVisible();
	await expect(tab(ari, 'Handouts')).toHaveAttribute('aria-expanded', 'true');
	await tab(host, 'Chat').click();
	await shown.Chat.fill('hello');
	await shown.Chat.press('Enter');
	// The host's roll and their message
	await expect(ari.getByRole('button', { name: 'Chat, 2 unread' })).toBeVisible();

	// Wider, there are no tabs: the panel stands beside the board, as it was left
	await ari.setViewportSize({ width: 1024, height: 768 });
	await expect(ari.getByRole('group', { name: 'Panels' })).toHaveCount(0);
	await expect(panel(ari, 'Handouts').getByText('A letter', { exact: true })).toBeVisible();
	await expect(barButton(ari, 'Dice')).toBeVisible();
});
