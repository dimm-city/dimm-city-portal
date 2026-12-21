import { test, expect } from '../helpers/fixtures.js';
import {
	createSession,
	drawStroke,
	drag,
	elementsOfKind,
	expectSameCanvas,
	joinSession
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
	const roll = host.getByRole('button', { name: 'Roll Dice', exact: true });
	await roll.click();
	await expect(host.getByRole('button', { name: '1d20', exact: true })).toBeVisible();
	await expect(panels).toBeHidden();
	await host.keyboard.press('Escape');
	await expect(host.getByRole('button', { name: '1d20', exact: true })).toBeHidden();
	await expect(panels).toBeVisible();
});
