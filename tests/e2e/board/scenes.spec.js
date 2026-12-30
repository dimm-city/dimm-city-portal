import fs from 'node:fs/promises';
import { test, expect } from '../helpers/fixtures.js';
import {
	barButton,
	chooseTool,
	createSession,
	drawStroke,
	editorReady,
	elements,
	elementsOfKind,
	inApp,
	inScenes,
	joinSession,
	joinWithoutToken,
	state,
	toasts
} from '../helpers/portal.js';
import { fogSelector } from '../helpers/selectors.js';

// A table's scenes: the host makes them, names them, prepares them alone and puts one on the table, for everyone.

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
const prepared = (page) => page.getByRole('group', { name: 'This scene' });
/** Open a scene from the list: this page of the host's shows it. */
async function openScene(host, name) {
	await openScenes(host);
	await list(host).locator('li', { hasText: name }).locator('.go').click();
	await expect(opener(host)).toHaveAccessibleName(`Scenes: ${name}`);
}
/** Put the scene the host has open on the table. */
async function show(host) {
	await prepared(host).getByRole('button', { name: 'Show to players' }).click();
	await expect(prepared(host)).toHaveCount(0);
}
const goOffline = async (page) => {
	await page.context().setOffline(true);
	await inApp(page, ({ m }) => m.socket.io.engine.close());
	await expect(page.getByText('You are offline. Reconnecting…')).toBeVisible();
};
async function table(participant, app, options = {}) {
	const host = await participant('host', options);
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	return { host, ari, id };
}

test('the host prepares a scene alone, then shows it: each scene keeps its own drawings, fog and tokens, and the player follows', { tag: '@smoke' }, async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await expect(opener(host)).toHaveAccessibleName('Scenes: Scene 1');
	await drawStroke(host, [[450, 350], [550, 400]]);
	await chooseTool(host, 'Fog of war');
	await host.getByRole('button', { name: 'Cover all' }).click();
	await expect.poll(() => strokes(ari)).toBe(1);
	await expect.poll(() => fogOf(ari)).toBe(1);
	await expect.poll(() => tokenOf(ari)).toBeTruthy();
	const first = await tokenOf(ari);

	// A new scene is an empty board, for the host alone
	await newScene(host, 'The market');
	await expect.poll(() => elements(host)).toEqual([]);
	await expect.poll(() => fogOf(host)).toBe(0);
	await expect(host.getByText('Nothing is on this scene yet.')).toBeVisible();
	await expect(prepared(host)).toContainText('Only you see this scene.');
	await drawStroke(host, [[300, 300], [350, 380]]);
	await drawStroke(host, [[600, 300], [650, 380]]);
	await chooseTool(host, 'Fog of war');
	await host.getByRole('button', { name: 'Cover all' }).click();
	await expect.poll(() => fogOf(host)).toBe(1);
	await host.getByRole('group', { name: 'Fog of war' }).getByRole('button', { name: 'Undo' }).click();
	await expect.poll(() => fogOf(host)).toBe(0);
	expect(await strokes(ari)).toBe(1);
	expect(await tokenOf(ari)).toBe(first);
	expect(await toasts(ari)).toEqual([]);
	// Not even after a reload: the page opens on the table
	await host.reload();
	await expect.poll(() => strokes(host)).toBe(1);
	await expect(prepared(host)).toHaveCount(0);
	await openScene(host, 'The market');
	await expect.poll(() => strokes(host)).toBe(2);
	await show(host);
	for (const page of [ari, host]) await expect.poll(() => strokes(page)).toBe(2);
	// The player has a token on it, another than on the first
	await expect.poll(() => tokenOf(ari)).toBeTruthy();
	expect(await tokenOf(ari)).not.toBe(first);

	// Back on the first: as it was left
	await openScene(host, 'Scene 1');
	await show(host);
	for (const page of [host, ari]) {
		await expect.poll(() => strokes(page)).toBe(1);
		await expect.poll(() => fogOf(page)).toBe(1);
		await expect.poll(async () => (await elements(page)).some((e) => e.id === first)).toBe(true);
	}
	expect(await tokenOf(ari)).toBe(first);
	await openScene(host, 'The market');
	await show(host);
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

for (const [how, away] of /** @type {[string, (host: import('@playwright/test').Page) => Promise<unknown>][]} */ ([
	['reloading the page', (host) => host.reload()],
	['opening another scene and coming back', async (host) => {
		await newScene(host, 'Elsewhere');
		await drawStroke(host, [[300, 300], [340, 360]]);
		await expect(barButton(host, 'Undo')).toBeEnabled();
		await openScene(host, 'Scene 1');
	}]
])) {
	test(`${how} leaves the host what they did on the scene to undo, step by step, for everyone`, async ({ participant, app }) => {
		const host = await participant('host');
		const id = await createSession(host, app.url, 'Dana', 'Friday Game');
		const ari = await participant('ari');
		await joinWithoutToken(ari, app.url, id, 'Ari');
		/** The board after each step, as everyone has it. */
		const boards = [await elements(ari)];
		const step = async (/** @type {() => Promise<unknown>} */ act) => {
			await act();
			await expect.poll(async () => JSON.stringify(await elements(host)) !== JSON.stringify(boards.at(-1))).toBe(true);
			boards.push(await elements(host));
			await expect.poll(() => elements(ari)).toEqual(boards.at(-1));
		};
		await chooseTool(host, 'Pen');
		await step(() => drawStroke(host, [[300, 200], [360, 260]]));
		await step(() => drawStroke(host, [[400, 200], [460, 260]]));
		await chooseTool(host, 'Select');
		await host.keyboard.press('Control+a');
		await step(async () => {
			await host.keyboard.press('ArrowRight');
			await host.keyboard.press('Escape');
		});
		await host.keyboard.press('Control+a');
		await step(() => host.keyboard.press('Control+d'));
		await host.keyboard.press('Control+a');
		await step(() => host.keyboard.press('Delete'));

		await away(host);
		await editorReady(host);
		await expect.poll(() => elements(host)).toEqual(boards.pop());
		while (boards.length) {
			await expect(barButton(host, 'Undo')).toBeEnabled();
			await barButton(host, 'Undo').click();
			const board = boards.pop();
			for (const page of [host, ari]) await expect.poll(() => elements(page), `with ${boards.length} steps left`).toEqual(board);
		}
		await expect(barButton(host, 'Undo')).toBeDisabled();
		// And one of them done again
		await barButton(host, 'Redo').click();
		for (const page of [host, ari]) await expect.poll(() => strokes(page)).toBe(1);
		expect((await toasts(host)).filter((t) => /undone|could not/i.test(t))).toEqual([]);
	});
}

test('a scene is renamed and deleted in the list; deleting asks first, and the one on the table cannot go', async ({ participant, app }) => {
	const { host } = await table(participant, app, { manualConfirm: true });
	await newScene(host, 'The market');
	await show(host);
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
	await expect.poll(() => paper(host)).toBe(none);
	expect(await paper(ari)).toBe('#204060');
	await show(host);
	await expect.poll(() => paper(ari)).toBe(none);
	await openScene(host, 'Scene 1');
	await show(host);
	for (const page of [host, ari]) await expect.poll(() => paper(page)).toBe('#204060');
	const cy = await participant('cy');
	await joinSession(cy, app.url, id, 'Cy');
	await expect.poll(() => paper(cy)).toBe('#204060');
});

test('a scene file opened on an empty scene fills it and names it; on one in use it is a scene of its own, for the host to see first', async ({ participant, app }, testInfo) => {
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
	// With a name of its own
	await expect(opener(host)).toHaveAccessibleName('Scenes: The docks 2');
	await expect.poll(() => strokes(host)).toBe(1);
	await expect(prepared(host)).toBeVisible();
	expect(await strokes(ari)).toBe(2);
	// The first is untouched
	await prepared(host).getByRole('button', { name: 'Back to the table' }).click();
	await expect(opener(host)).toHaveAccessibleName('Scenes: The docks');
	for (const page of [host, ari]) await expect.poll(() => strokes(page)).toBe(2);

	// A file that is no scene is refused in words, and nothing is made of it
	await fs.writeFile(file, '{"some":"thing"}');
	await open();
	await expect.poll(() => toasts(host)).toContain('That file is not a saved scene.');
	expect((await inApp(host, ({ m, g }) => g(m.scenes))).length).toBe(2);
});

test('a scene saved to a file while it is off the table leaves the players\u2019 tokens out, as one on it does', async ({ participant, app }, testInfo) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, [[300, 300], [400, 380]]);
	await expect.poll(() => tokenOf(ari)).toBeTruthy();
	await newScene(host, 'The docks');
	await show(host);
	await openScene(host, 'Scene 1');
	await expect(prepared(host)).toBeVisible();
	await expect.poll(async () => (await elementsOfKind(host, 'Image')).length).toBe(1);
	const [download] = await Promise.all([host.waitForEvent('download'), inScenes(host, 'Save this scene to a file')]);
	const file = testInfo.outputPath('scene.json');
	await download.saveAs(file);
	const { elements: saved } = JSON.parse(await fs.readFile(file, 'utf8'));
	expect(saved.map((one) => one.name)).toEqual(['stroke']);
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

test('the host’s second tab follows a switch made in the first, stays with a scene it prepares, and both can go on', async ({ participant, app }) => {
	const { host, id } = await table(participant, app);
	const tab = await host.context().newPage();
	await tab.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(tab)).isHost).toBe(true);
	await newScene(host, 'The market');
	expect(await opener(tab).getAttribute('aria-label')).toBe('Scenes: Scene 1');
	await show(host);
	await expect(opener(tab)).toHaveAccessibleName('Scenes: The market');
	await expect(barButton(tab, 'Pen')).toBeEnabled();
	await drawStroke(tab, [[300, 300], [350, 380]]);
	await expect.poll(() => strokes(host)).toBe(1);
	// Both prepare the same scene: each has what the other draws
	await openScene(host, 'Scene 1');
	await openScene(tab, 'Scene 1');
	await drawStroke(tab, [[300, 300], [350, 380]]);
	await expect.poll(() => strokes(host)).toBe(1);
	await newScene(tab, 'The docks');
	await show(host);
	expect(await opener(tab).getAttribute('aria-label')).toBe('Scenes: The docks');
	await expect(prepared(tab)).toBeVisible();
	// Its scene is deleted under it: back to what is on the table
	await openScenes(host);
	await list(host).getByRole('button', { name: 'Delete The docks' }).click();
	await expect(opener(tab)).toHaveAccessibleName('Scenes: Scene 1');
	await expect(prepared(tab)).toHaveCount(0);
	await expect.poll(() => strokes(tab)).toBe(1);
});

test('a lost connection leaves the host at the scene they prepare, and what they drew meanwhile is kept there', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, [[450, 350], [550, 400]]);
	await expect.poll(() => tokenOf(ari)).toBeTruthy();
	await newScene(host, 'The market');
	await drawStroke(host, [[300, 300], [350, 380]]);
	await goOffline(host);
	await drawStroke(host, [[600, 300], [650, 380]]);
	// The table goes on without the host
	const token = await tokenOf(ari);
	await ari.getByRole('button', { name: 'Player token' }).click();
	await ari.getByRole('button', { name: 'Select my token' }).click();
	await ari.keyboard.press('ArrowRight');
	await host.context().setOffline(false);
	await expect(host.getByText('You are offline. Reconnecting…')).toHaveCount(0);
	await expect(opener(host)).toHaveAccessibleName('Scenes: The market');
	await expect(prepared(host)).toBeVisible();
	await drawStroke(host, [[700, 300], [750, 380]]);
	expect(await strokes(host)).toBe(3);
	expect(await strokes(ari)).toBe(1);
	await show(host);
	for (const page of [host, ari]) await expect.poll(() => strokes(page)).toBe(3);
	await openScene(host, 'Scene 1');
	await expect.poll(() => strokes(host)).toBe(1);
	expect((await elements(host)).some((e) => e.id === token)).toBe(true);
	expect((await toasts(host)).filter((text) => /could not|lost|undone/.test(text))).toEqual([]);
});

test('the token of a player removed while the host prepares a scene goes once the host is back at the table', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, [[450, 350], [550, 400]]);
	await expect.poll(() => tokenOf(ari)).toBeTruthy();
	const token = await tokenOf(ari);
	await newScene(host, 'The market');
	await barButton(host, 'Players').click();
	await host.getByRole('region', { name: 'Players' }).getByRole('button', { name: 'Ari', exact: true }).click();
	await host.getByRole('menuitem', { name: 'Remove' }).click();
	await expect(ari.getByLabel('Your name')).toBeVisible();
	await prepared(host).getByRole('button', { name: 'Back to the table' }).click();
	await expect.poll(() => strokes(host)).toBe(1);
	await expect.poll(async () => (await elements(host)).some((e) => e.id === token)).toBe(false);
});
