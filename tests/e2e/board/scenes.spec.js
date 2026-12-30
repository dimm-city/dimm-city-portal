import fs from 'node:fs/promises';
import { test, expect } from '../helpers/fixtures.js';
import {
	barButton,
	chooseTool,
	createSession,
	drawStroke,
	elements,
	elementsOfKind,
	inApp,
	inScenes,
	joinSession,
	state,
	toasts
} from '../helpers/portal.js';
import { fogSelector } from '../helpers/selectors.js';

// A table's scenes: the host makes them, names them and puts one on the table, for everyone.

const opener = (page) => page.locator('.bar').getByRole('button', { name: /^Scenes: / });
const list = (page) => page.getByRole('region', { name: 'Scenes' });
const names = (page) => list(page).locator('li .go span');
const strokes = async (page) => (await elementsOfKind(page, 'Stroke')).length;
const fogOf = (page) => inApp(page, ({ m, g }) => g(m.fog).length);
const tokenOf = async (page) => (await state(page)).player.tokenComponentId;
/** The colour the board of this page stands on, as it is painted; none when nothing is. */
const paper = (page) =>
	page.evaluate(() => {
		const canvas = document.querySelector('.imageEditorContainer canvas.dryInkCanvas');
		const [r, g, b, a] = canvas.getContext('2d').getImageData(canvas.width - 5, canvas.height - 5, 1, 1).data;
		return a ? `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}` : null;
	});

async function openScenes(host) {
	if ((await opener(host).getAttribute('aria-expanded')) !== 'true') await opener(host).click();
	await expect(list(host)).toBeVisible();
}
/** Make a scene and name it, as the list offers. */
async function newScene(host, name) {
	await inScenes(host, 'New scene');
	await expect(host.getByLabel('Scene name')).toBeFocused();
	await host.getByLabel('Scene name').fill(name);
	await host.keyboard.press('Enter');
	await expect(opener(host)).toHaveAccessibleName(`Scenes: ${name}`);
	await expect(list(host)).toHaveCount(0);
}
/** Put a scene on the table. */
async function show(host, name) {
	await openScenes(host);
	await list(host).locator('li', { hasText: name }).locator('.go').click();
	await expect(opener(host)).toHaveAccessibleName(`Scenes: ${name}`);
}
async function table(participant, app, options = {}) {
	const host = await participant('host', options);
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	return { host, ari, id };
}

test('the host makes a scene and puts either on the table: each keeps its own drawings, fog and tokens, and the player follows', { tag: '@smoke' }, async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await expect(opener(host)).toHaveAccessibleName('Scenes: Scene 1');
	await drawStroke(host, [[450, 350], [550, 400]]);
	await chooseTool(host, 'Fog of war');
	await host.getByRole('button', { name: 'Cover all' }).click();
	await expect.poll(() => strokes(ari)).toBe(1);
	await expect.poll(() => fogOf(ari)).toBe(1);
	await expect.poll(() => tokenOf(ari)).toBeTruthy();
	const first = await tokenOf(ari);

	// A new scene is an empty board, for both
	await newScene(host, 'The market');
	for (const page of [host, ari]) {
		await expect.poll(() => elements(page)).toEqual([]);
		await expect.poll(() => fogOf(page)).toBe(0);
	}
	await expect(host.getByText('Nothing is on this scene yet.')).toBeVisible();
	await drawStroke(host, [[300, 300], [350, 380]]);
	await drawStroke(host, [[600, 300], [650, 380]]);
	await expect.poll(() => strokes(ari)).toBe(2);
	// The player has a token on it, another than on the first
	await expect.poll(() => tokenOf(ari)).toBeTruthy();
	expect(await tokenOf(ari)).not.toBe(first);

	// Back on the first: as it was left
	await show(host, 'Scene 1');
	for (const page of [host, ari]) {
		await expect.poll(() => strokes(page)).toBe(1);
		await expect.poll(() => fogOf(page)).toBe(1);
		await expect.poll(async () => (await elements(page)).some((e) => e.id === first)).toBe(true);
	}
	expect(await tokenOf(ari)).toBe(first);
	await show(host, 'The market');
	for (const page of [host, ari]) await expect.poll(() => strokes(page)).toBe(2);
	// The player is told why the board changed, once however often it did, and nothing else
	expect([...new Set(await toasts(ari))]).toEqual(['The host moved the table to another scene.']);
	// The one before fades out as the next comes, long before it would have gone by itself
	await expect.poll(() => ari.getByText('The host moved the table to another scene.').count(), { timeout: 1_000 }).toBeLessThanOrEqual(1);

	// A player has the table's name in the scenes' place, and is not sent what the host has prepared
	await expect(opener(ari)).toHaveCount(0);
	await expect(ari.locator('.bar').getByText('Friday Game')).toBeVisible();
	expect(await inApp(ari, ({ m, g }) => g(m.scenes))).toEqual([]);
	expect(await ari.content()).not.toContain('The market');
});

test('a scene is renamed and deleted in the list; deleting asks first, and the one on the table cannot go', async ({ participant, app }) => {
	const { host } = await table(participant, app, { manualConfirm: true });
	await newScene(host, 'The market');
	await openScenes(host);
	await expect(names(host)).toHaveText(['Scene 1', 'The market']);
	// The buttons stand in columns, though the scene on the table has no Delete
	const left = async (name) => (await host.getByRole('button', { name, exact: true }).boundingBox()).x;
	expect(await left('Rename The market')).toBe(await left('Rename Scene 1'));
	await expect(list(host).locator('li', { hasText: 'The market' })).toContainText('On the table');
	await expect(list(host).getByRole('button', { name: 'Delete The market' })).toHaveCount(0);

	await list(host).getByRole('button', { name: 'Rename Scene 1' }).click();
	await host.getByLabel('Scene name').fill('The docks');
	await host.keyboard.press('Enter');
	await expect(names(host)).toHaveText(['The docks', 'The market']);
	// Escape leaves the name as it was
	await list(host).getByRole('button', { name: 'Rename The docks' }).click();
	await host.getByLabel('Scene name').fill('Something else');
	await host.keyboard.press('Escape');
	await expect(names(host)).toHaveText(['The docks', 'The market']);

	const ask = host.getByRole('dialog', { name: 'Delete The docks?' });
	await list(host).getByRole('button', { name: 'Delete The docks' }).click();
	await expect(ask).toContainText('This can’t be undone.');
	await ask.getByRole('button', { name: 'Cancel' }).click();
	await expect(names(host)).toHaveText(['The docks', 'The market']);
	await list(host).getByRole('button', { name: 'Delete The docks' }).click();
	await ask.getByRole('button', { name: 'Delete scene' }).click();
	await expect(names(host)).toHaveText(['The market']);
	expect(await toasts(host)).toEqual(['Ari joined.']);
});

test('the keyboard alone makes a scene, names it and goes back to the first', async ({ participant, app }) => {
	const { host } = await table(participant, app);
	await opener(host).focus();
	await host.keyboard.press('Enter');
	await list(host).getByRole('button', { name: 'New scene' }).focus();
	await host.keyboard.press('Enter');
	await expect(host.getByLabel('Scene name')).toBeFocused();
	await host.keyboard.type('The market');
	await host.keyboard.press('Enter');
	await expect(opener(host)).toBeFocused();
	await expect(opener(host)).toHaveAccessibleName('Scenes: The market');
	await host.keyboard.press('Enter');
	await list(host).locator('li', { hasText: 'Scene 1' }).locator('.go').focus();
	await host.keyboard.press('Enter');
	await expect(opener(host)).toHaveAccessibleName('Scenes: Scene 1');
	await expect(opener(host)).toBeFocused();
	await host.keyboard.press('Enter');
	await expect(list(host)).toBeVisible();
	await host.keyboard.press('Escape');
	await expect(list(host)).toHaveCount(0);
	await expect(opener(host)).toBeFocused();
});

test('a scene’s background colour is its own, everybody sees it, and a player who joins later too', async ({ participant, app }) => {
	const { host, ari, id } = await table(participant, app);
	const none = await paper(ari);
	await openScenes(host);
	await list(host).getByLabel('Background colour').fill('#204060');
	await host.keyboard.press('Escape');
	for (const page of [host, ari]) await expect.poll(() => paper(page)).toBe('#204060');
	await newScene(host, 'The market');
	for (const page of [host, ari]) await expect.poll(() => paper(page)).toBe(none);
	await show(host, 'Scene 1');
	for (const page of [host, ari]) await expect.poll(() => paper(page)).toBe('#204060');
	const cy = await participant('cy');
	await joinSession(cy, app.url, id, 'Cy');
	await expect.poll(() => paper(cy)).toBe('#204060');
});

test('a scene file opened on an empty scene fills it and names it; on one in use it is a scene of its own', async ({ participant, app }, testInfo) => {
	const { host, ari } = await table(participant, app);
	const file = testInfo.outputPath('docks.dcscene.json');
	const stroke = { name: 'stroke', zIndex: 1, id: 's', loadSaveData: {}, data: [{ style: { fill: '#00000000', stroke: { color: '#ff0000', width: 4 } }, path: 'M100,100l80,60' }] };
	await fs.writeFile(file, JSON.stringify({ format: 'dimm-city-scene', version: 1, name: 'The docks', elements: [stroke], fog: [{ op: 'cover' }], background: '#204060' }));
	const open = async () => {
		const [chooser] = await Promise.all([host.waitForEvent('filechooser'), inScenes(host, 'Open a scene file')]);
		await chooser.setFiles(file);
	};
	await open();
	await expect(opener(host)).toHaveAccessibleName('Scenes: The docks');
	for (const page of [host, ari]) {
		await expect.poll(() => strokes(page)).toBe(1);
		await expect.poll(() => fogOf(page)).toBe(1);
		await expect.poll(() => paper(page)).toBeTruthy();
	}
	await drawStroke(host, [[600, 300], [650, 380]]);
	await open();
	await expect.poll(async () => (await inApp(host, ({ m, g }) => g(m.scenes))).length).toBe(2);
	for (const page of [host, ari]) await expect.poll(() => strokes(page)).toBe(1);
	// The first is untouched
	await openScenes(host);
	await names(host).first().click();
	for (const page of [host, ari]) await expect.poll(() => strokes(page)).toBe(2);

	// A file that is no scene is refused in words, and nothing is made of it
	await fs.writeFile(file, '{"some":"thing"}');
	await open();
	await expect.poll(() => toasts(host)).toContain('That file is not a saved scene.');
	expect((await inApp(host, ({ m, g }) => g(m.scenes))).length).toBe(2);
});

test('a token given to a player on a covered scene stands where the host has revealed the board', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await drawStroke(host, [[200, 250], [900, 600]]);
	await chooseTool(host, 'Fog of war');
	const fog = host.getByRole('group', { name: 'Fog of war' });
	await fog.getByRole('button', { name: 'Cover all' }).click();
	await fog.getByRole('button', { name: 'Reveal', exact: true }).click();
	await host.mouse.move(700, 500);
	await host.mouse.down();
	await host.mouse.move(780, 500, { steps: 5 });
	await host.mouse.up();
	await expect.poll(() => fogOf(host)).toBe(2);

	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(() => tokenOf(ari)).toBeTruthy();
	const seen = await inApp(
		ari,
		({ ed, m, g }, overlay) => {
			const { center } = ed.image.lookupElement(g(m.player).tokenComponentId).getBBox();
			const at = ed.viewport.canvasToScreen(center);
			const canvas = document.querySelector(overlay);
			const dpr = canvas.width / canvas.getBoundingClientRect().width;
			return canvas.getContext('2d').getImageData(Math.round(at.x * dpr), Math.round(at.y * dpr), 1, 1).data[3];
		},
		fogSelector
	);
	expect(seen).toBe(0);
});

test('the host’s second tab follows a switch made in the first, and both can go on', async ({ participant, app }) => {
	const { host, id } = await table(participant, app);
	const tab = await host.context().newPage();
	await tab.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(tab)).isHost).toBe(true);
	await newScene(host, 'The market');
	await expect(opener(tab)).toHaveAccessibleName('Scenes: The market');
	await expect(barButton(tab, 'Pen')).toBeEnabled();
	await drawStroke(tab, [[300, 300], [350, 380]]);
	await expect.poll(() => strokes(host)).toBe(1);
	await show(tab, 'Scene 1');
	await expect(opener(host)).toHaveAccessibleName('Scenes: Scene 1');
	await expect.poll(() => strokes(host)).toBe(0);
});
