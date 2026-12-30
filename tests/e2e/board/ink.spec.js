import { test, expect } from '../helpers/fixtures.js';
import { PNG_1PX, chooseTool, createSession, drawStroke, expectSameCanvas, inApp, joinWithoutToken, placeImage, putTestPicture, rawPost } from '../helpers/portal.js';
import { canvasSelector } from '../helpers/selectors.js';

// A board is light or dark as each person's device asks, and ink keeps the colour it was made in: each screen draws it in a shade
// that can be read there, and nobody's drawing changes for it.

const from = [450, 300];
const to = [550, 300];
/** The strongest contrast with the board along the middle of the stroke, and the ink that is stored. */
const seen = (page) =>
	page.evaluate(
		([selector, x, y]) => {
			const canvas = document.querySelector(selector);
			const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
			const box = canvas.getBoundingClientRect();
			const scale = canvas.width / box.width;
			const strip = canvas.getContext('2d').getImageData((x - box.x) * scale, (y - box.y - 20) * scale, 1, 40 * scale).data;
			const board = getComputedStyle(document.querySelector('.imageEditorContainer')).backgroundColor.match(/[\d.]+/g).map(Number);
			let best = 1;
			for (let i = 0; i < strip.length; i += 4) {
				if (strip[i + 3] < 250) continue;
				const [a, b] = [lum(strip.slice(i, i + 3)), lum(board)];
				best = Math.max(best, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
			}
			return best;
		},
		[canvasSelector, 500, 300]
	);
/** The lightest colour drawn along the middle of the stroke. */
const lightest = (page) =>
	page.evaluate(
		([selector, x, y]) => {
			const canvas = document.querySelector(selector);
			const box = canvas.getBoundingClientRect();
			const scale = canvas.width / box.width;
			const strip = canvas.getContext('2d').getImageData((x - box.x) * scale, (y - box.y - 20) * scale, 1, 40 * scale).data;
			return Math.max(...Array.from({ length: strip.length / 4 }, (_, i) => Math.min(...strip.slice(4 * i, 4 * i + 3))));
		},
		[canvasSelector, 500, 300]
	);
const stored = (page) => inApp(page, ({ ed }) => ed.image.getAllElements().filter((e) => e.constructor.name.includes('Stroke')).map((e) => e.getStyle().color.toHexString()));
/** The first pen draws in this colour from now on. */
const inkOf = (page, hex) =>
	inApp(page, ({ ed }, colour) => {
		const pen = ed.toolController.getPrimaryTools().find((t) => t.constructor.name.includes('Pen') && t.getStrokeFactory);
		const Color = pen.getColor().constructor;
		pen.setColor(Color.fromHex(colour));
	}, hex);

test('black and white ink can be read on a light and on a dark board, and stay black and white', async ({ participant, app }) => {
	const dark = await participant('dark', { colorScheme: 'dark' });
	const id = await createSession(dark, app.url, 'Dana', 'Two boards');
	const light = await participant('light', { colorScheme: 'light' });
	await joinWithoutToken(light, app.url, id, 'Ari');

	for (const ink of ['#000000', '#ffffff']) {
		await inkOf(dark, ink);
		await drawStroke(dark, [from, to]);
		await expectSameCanvas([dark, light], 1);
		for (const page of [dark, light]) {
			await expect.poll(() => seen(page)).toBeGreaterThan(2.9);
			expect(await stored(page)).toEqual([ink]);
		}
		await inApp(dark, ({ ed }) => ed.history.undo());
		await expectSameCanvas([dark, light], 0);
	}
});

test('a device that turns dark draws the ink again', async ({ participant, app }) => {
	const page = await participant('host', { colorScheme: 'light' });
	await createSession(page, app.url, 'Dana', 'Evening');
	await inkOf(page, '#000000');
	await drawStroke(page, [from, to]);
	await expect.poll(() => seen(page)).toBeGreaterThan(10);
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect.poll(() => seen(page)).toBeGreaterThan(2.9);
	expect(await stored(page)).toEqual(['#000000']);
});

test('a crowded board, drawn through js-draw’s cache, is as readable', async ({ participant, app }) => {
	const page = await participant('host', { colorScheme: 'dark' });
	await createSession(page, app.url, 'Dana', 'Crowded');
	// js-draw goes through its cache above a drawing time: here always
	await inApp(page, ({ ed }) => void (ed.display.getCache().sharedState.props.minProportionalRenderTimeToUseCache = 0));
	await inkOf(page, '#000000');
	await drawStroke(page, [from, to]);
	await expect.poll(() => seen(page)).toBeGreaterThan(2.9);
	await inApp(page, ({ ed }) => ed.queueRerender());
	expect(await seen(page)).toBeGreaterThan(2.9);
});

test('text can be read while it is typed and once it is placed', async ({ participant, app }) => {
	const page = await participant('host', { colorScheme: 'dark' });
	await createSession(page, app.url, 'Dana', 'Words');
	await inApp(page, ({ ed }) => {
		const tool = ed.toolController.getPrimaryTools().find((t) => t.getTextStyle);
		tool.setColor(tool.getTextStyle().renderingStyle.fill.constructor.black);
		tool.setEnabled(true);
	});
	await page.mouse.click(490, 300);
	const typed = page.locator('.textEditorOverlay textarea');
	await typed.fill('MMMMMMMM');
	const [r, g, b] = await typed.evaluate((t) => getComputedStyle(t).color.match(/[\d.]+/g).map(Number));
	expect(Math.min(r, g, b)).toBeGreaterThan(90);
	await page.keyboard.press('Enter');
	await expect.poll(() => seen(page)).toBeGreaterThan(2);
});

test('ink on a picture is the same on a light and on a dark board: the picture under it is', async ({ participant, app }) => {
	const dark = await participant('dark', { colorScheme: 'dark' });
	const id = await createSession(dark, app.url, 'Dana', 'A map');
	const light = await participant('light', { colorScheme: 'light' });
	await joinWithoutToken(light, app.url, id, 'Ari');
	const src = await putTestPicture(dark, PNG_1PX);
	expect((await rawPost(dark, placeImage('map', src, 400, 200, 0, 200, 200))).ok).toBe(true);
	// A page is not sent its own commands: the host's has the picture after a reload
	await dark.reload();
	await expectSameCanvas([dark, light], 1);
	for (const page of [dark, light]) await page.getByRole('button', { name: 'Fit to window' }).click();
	await inkOf(dark, '#ffffff');
	await drawStroke(dark, [from, to]);
	await expectSameCanvas([dark, light], 2);
	for (const page of [dark, light]) await expect.poll(() => lightest(page)).toBe(255);
	// Text too, which js-draw places line by line
	await inApp(dark, ({ ed }) => ed.history.undo());
	await expectSameCanvas([dark, light], 1);
	await chooseTool(dark, 'Text');
	await dark.mouse.click(490, 300);
	await dark.locator('.textEditorOverlay textarea').fill('MMMMMMMM');
	await dark.keyboard.press('Enter');
	await expectSameCanvas([dark, light], 2);
	for (const page of [dark, light]) await expect.poll(() => lightest(page)).toBe(255);
	// Without the picture it stands on the bare board, and the light one shows it darker
	const map = await inApp(light, ({ ed }) => ed.image.lookupElement('map').serialize());
	expect((await rawPost(dark, { commandType: 'erase', data: [map] }, { clientId: 'gone' })).ok).toBe(true);
	await expect.poll(() => lightest(light)).toBeLessThan(255);
	expect(await seen(light)).toBeGreaterThan(2.9);
});
