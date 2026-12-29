import { test, expect } from '../helpers/fixtures.js';
import {
	barButton,
	chooseTool,
	createSession,
	drag,
	drawStroke,
	elements,
	elementsOfKind,
	expectSameCanvas,
	inApp,
	joinSession,
	joinWithoutToken,
	state,
	toasts,
	tokenScreenPoint
} from '../helpers/portal.js';

// The host's tools and their options, and picking things up on the board.

const options = (page, name) => page.getByRole('group', { name, exact: true });
/** The middle of what stands on the board, on the screen of this page. */
const middleOf = (page, id) =>
	inApp(
		page,
		({ ed }, a) => {
			const at = ed.viewport.canvasToScreen(ed.image.lookupElement(a).getBBox().center);
			const box = document.querySelector('.imageEditorContainer canvas.dryInkCanvas').getBoundingClientRect();
			return [Math.round(box.x + at.x), Math.round(box.y + at.y)];
		},
		id
	);
const styleOf = (page, id) => inApp(page, ({ ed }, a) => ed.image.lookupElement(a).getStyle().color.toHexString().slice(0, 7), id);
const newest = (page) => inApp(page, ({ ed }) => ed.image.getAllElements().at(-1).getId());
const at = async (page, id) => (await elements(page)).find((e) => e.id === id);
/** Where a point of the board is on this page's screen: it moves with the view. */
const view = (page) => inApp(page, ({ ed }) => ed.viewport.canvasToScreen({ x: 0, y: 0, z: 0, xy: [0, 0] }).x);

/** A picture of 200 by 150 with a colour, put on the board with Add a picture. */
async function addPicture(page, colour) {
	const png = await page.evaluate(async (c) => {
		const canvas = Object.assign(document.createElement('canvas'), { width: 200, height: 150 });
		const context = canvas.getContext('2d');
		context.fillStyle = c;
		context.fillRect(0, 0, 200, 150);
		return canvas.toDataURL('image/png').split(',')[1];
	}, colour);
	const before = (await elementsOfKind(page, 'Image')).length;
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), barButton(page, 'Add a picture').click()]);
	await chooser.setFiles({ name: 'crate.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
	await expect.poll(async () => (await elementsOfKind(page, 'Image')).length).toBe(before + 1);
	return newest(page);
}

test('the pen draws in the colour, width and shape its options say, and every control there has a name', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(options(host, 'Pen')).toHaveCount(0);
	await chooseTool(host, 'Pen');
	const pen = options(host, 'Pen');
	await pen.getByRole('button', { name: 'Blue', exact: true }).click();
	await expect(pen.getByRole('button', { name: 'Blue', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await drawStroke(host, [[300, 400], [450, 450]]);
	expect(await styleOf(host, await newest(host))).toBe('#2f9bff');

	// A colour of one's own, from the device's picker
	await pen.getByLabel('Another colour').fill('#12ab34');
	await pen.getByRole('button', { name: 'Rectangle' }).click();
	await pen.getByRole('button', { name: 'Large' }).click();
	await drawStroke(host, [[500, 400], [650, 500]]);
	const drawn = await newest(host);
	expect(await styleOf(host, drawn)).toBe('#12ab34');
	const { w, h } = await at(host, drawn);
	const scale = await inApp(host, ({ ed }) => ed.viewport.getScaleFactor());
	// As wide as it was dragged, and the line's own width
	expect(w * scale).toBeGreaterThan(150);
	expect(h * scale).toBeGreaterThan(100);
	expect(w * scale).toBeLessThan(150 + 40);

	for (const name of ['Pen', 'Eraser', 'Text', 'Fog of war']) {
		await barButton(host, name).click();
		const controls = await options(host, name).locator('button, input').all();
		expect(controls.length, name).toBeGreaterThan(2);
		for (const control of controls) await expect(control, name).toHaveAccessibleName(/\p{L}/u);
	}
});

test('the host picks up a picture and a text by pressing anywhere on them, and drags them; the map under them stays', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	const map = await addPicture(host, '#446688');
	const crate = await addPicture(host, '#aa6633');
	const [mapWas, was] = [await at(host, map), await at(host, crate)];
	// Nothing in hand: a press on the bare board lets go of what is selected
	await chooseTool(host, 'Pan');
	await chooseTool(host, 'Select');
	const [x, y] = await middleOf(host, crate);
	await drag(host, [[x, y], [x + 160, y + 130]]);
	await expect.poll(async () => (await at(host, crate)).x).toBeGreaterThan(was.x + 20);
	expect(await at(host, map)).toEqual(mapWas);
	await expect.poll(async () => await at(ari, crate)).toEqual(await at(host, crate));

	await chooseTool(host, 'Text');
	await host.mouse.click(250, 600);
	await host.getByPlaceholder('Text to insert').fill('Beware');
	await host.keyboard.press('Enter');
	await expect.poll(async () => (await elementsOfKind(host, 'Text')).length).toBe(1);
	const text = (await elementsOfKind(host, 'Text'))[0];
	await chooseTool(host, 'Select');
	const [tx, ty] = await middleOf(host, text.id);
	await drag(host, [[tx, ty], [tx + 90, ty - 60]]);
	await expect.poll(async () => (await at(host, text.id)).x).toBeGreaterThan(text.x + 10);

	// The map is not picked up by a press on it: a drag there draws a frame round what it goes over
	const [mx, my] = await middleOf(host, map);
	await host.mouse.click(60, 700);
	await drag(host, [[mx - 40, my - 30], [mx + 30, my + 20]]);
	expect(await at(host, map)).toEqual(mapWas);
	await expectSameCanvas([host, ari], 3);
});

test('what is selected is duplicated, sent to the back, given another colour and deleted from the row under the bar', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(barButton(host, 'Undo')).toBeDisabled();
	await drawStroke(host, [[300, 300], [400, 300]]);
	const line = await newest(host);
	await expect(barButton(host, 'Undo')).toBeEnabled();
	await chooseTool(host, 'Select');
	await expect(options(host, 'Selection')).toHaveCount(0);
	await host.mouse.click(350, 300);
	const selection = options(host, 'Selection');
	await selection.getByRole('button', { name: 'Green', exact: true }).click();
	await expect.poll(() => styleOf(host, line)).toBe('#2fb457');
	await selection.getByRole('button', { name: 'Duplicate' }).click();
	await expect.poll(async () => (await elements(host)).length).toBe(2);
	await selection.getByRole('button', { name: 'Send to back' }).click();
	await selection.getByRole('button', { name: 'Delete' }).click();
	await expect.poll(async () => (await elements(host)).length).toBe(1);
	await expect(selection).toHaveCount(0);
	await barButton(host, 'Undo').click();
	await expect.poll(async () => (await elements(host)).length).toBe(2);
});

test('the view is zoomed and fitted by three buttons on the board, for a player too', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await drawStroke(host, [[150, 250], [950, 600]]);
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	const scale = () => inApp(ari, ({ ed }) => ed.viewport.getScaleFactor());
	const buttons = ari.getByRole('group', { name: 'View' });
	const opened = await scale();
	await buttons.getByRole('button', { name: 'Zoom in' }).click();
	await expect.poll(scale).toBeGreaterThan(opened);
	await buttons.getByRole('button', { name: 'Zoom out' }).click();
	await expect.poll(scale).toBeCloseTo(opened, 3);
	// Fitted, from wherever the view was: the line fills the board's width or its height, in the middle of it
	await buttons.getByRole('button', { name: 'Zoom out' }).click();
	await buttons.getByRole('button', { name: 'Fit to window' }).click();
	const fit = () =>
		inApp(ari, ({ ed }) => {
			const box = ed.image.getAllElements()[0].getBBox().transformedBoundingBox(ed.viewport.canvasToScreenTransform);
			const { x, y } = ed.viewport.getScreenRectSize();
			return { fills: Math.max(box.w / x, box.h / y), off: Math.hypot(box.center.x - x / 2, box.center.y - y / 2) };
		});
	await expect.poll(async () => (await fit()).fills).toBeCloseTo(0.9, 2);
	expect((await fit()).off).toBeLessThan(1);
});

test('a player drags their own token from anywhere on it, and a drag anywhere else moves their view and nothing on the board', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const crate = await addPicture(host, '#aa6633');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const token = () => inApp(ari, ({ g, m }) => g(m.player).tokenComponentId);
	await expect.poll(token).toBeTruthy();
	const mine = await token();
	await expect.poll(async () => !!(await at(ari, mine))).toBe(true);
	const was = await at(ari, mine);
	const still = await view(ari);
	const [x, y] = await tokenScreenPoint(ari);
	await drag(ari, [[x + 4, y + 4], [x + 150, y + 140]]);
	await expect.poll(async () => (await at(ari, mine)).x).toBeGreaterThan(was.x + 20);
	// The token came along; the view did not move
	expect(await view(ari)).toBeCloseTo(still, 1);
	await expect.poll(async () => await at(host, mine)).toEqual(await at(ari, mine));

	const before = await elements(ari);
	const [cx, cy] = await middleOf(ari, crate);
	await drag(ari, [[cx, cy], [cx - 120, cy + 40]]);
	await expect.poll(() => view(ari)).toBeLessThan(still - 80);
	expect(await elements(ari)).toEqual(before);
	expect((await toasts(ari)).filter((t) => /undone|only/i.test(t))).toEqual([]);
});

test('a map added to an empty board comes into view for players already there, and places their tokens apart', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const players = [await participant('ari', { viewport: { width: 375, height: 700 } }), await participant('bo')];
	await joinSession(players[0], app.url, id, 'Ari');
	await joinSession(players[1], app.url, id, 'Bo');
	const map = await addPicture(host, '#446688');
	for (const page of players) {
		await expect
			.poll(() =>
				inApp(
					page,
					({ ed }, a) => {
						const thing = ed.image.lookupElement(a);
						return !!thing && ed.viewport.visibleRect.containsRect(thing.getBBox());
					},
					map
				)
			)
			.toBe(true);
		await expect.poll(() => inApp(page, ({ g, m }) => !!g(m.player).tokenComponentId)).toBe(true);
	}
	const ids = await Promise.all(players.map(async (page) => (await state(page)).player.tokenComponentId));
	await expect.poll(async () => (await elements(host)).filter((e) => ids.includes(e.id)).length).toBe(2);
	const [a, b] = (await elements(host)).filter((e) => ids.includes(e.id));
	expect(Math.abs(a.x - b.x)).toBeGreaterThan(Math.min(a.w, b.w) / 2);
});
