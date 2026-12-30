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
	inScenes,
	joinSession,
	rawPost,
	tokenInfo,
	tokenScreenPoint
} from '../helpers/portal.js';

// The scene's map, its squares, and the tokens the host puts on it.

const options = (page, name) => page.getByRole('group', { name, exact: true });
const at = async (page, id) => (await elements(page)).find((e) => e.id === id);
/** The ids on the board from the lowest to the highest. */
const order = (page) => inApp(page, ({ ed }) => ed.image.getAllComponents().filter((c) => !c.isBackground()).map((c) => c.getId()));
/** What the scene's map says of itself. */
const mapOn = (page) =>
	inApp(page, ({ ed }) => {
		const map = ed.image.getAllComponents().find((c) => c.map);
		const box = map?.getBBox();
		return map ? { id: map.getId(), ...map.map, x: box.x, y: box.y, w: box.w, h: box.h } : null;
	});
/** The token of that name: its picture's box without the name under it. */
const token = (page, name) =>
	inApp(
		page,
		({ ed }, label) => {
			const comp = ed.image.getAllComponents().find((c) => c.image?.label === label);
			if (!comp) return null;
			const { x, y, w, h } = comp.getPictureBBox();
			return { id: comp.getId(), x, y, w, h, z: comp.getZIndex() };
		},
		`Token: ${name}`
	);
/** Where a point of the board is on the screen of this page. */
const onScreen = (page, point) =>
	inApp(
		page,
		({ ed }, [x, y]) => {
			const to = ed.viewport.canvasToScreenTransform.toArray();
			const box = document.querySelector('.imageEditorContainer canvas.dryInkCanvas').getBoundingClientRect();
			return [box.x + to[0] * x + to[1] * y + to[2], box.y + to[3] * x + to[4] * y + to[5]];
		},
		point
	);
const middle = ({ x, y, w, h }) => [x + w / 2, y + h / 2];

/** A picture file of one colour. */
async function picture(page, colour, width, height) {
	const png = await page.evaluate(
		([c, w, h]) => {
			const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
			const context = canvas.getContext('2d');
			context.fillStyle = c;
			context.fillRect(0, 0, w, h);
			return canvas.toDataURL('image/png').split(',')[1];
		},
		[colour, width, height]
	);
	return { name: `${colour.slice(1)}.png`, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
}
async function choose(page, button, file) {
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
	await chooser.setFiles(file);
}
async function addMap(host, colour = '#446688', width = 1000, height = 600) {
	await choose(host, host.getByRole('button', { name: 'Add a map' }), await picture(host, colour, width, height));
	await expect.poll(() => mapOn(host)).not.toBeNull();
}
async function squares(host, count) {
	await options(host, 'Map').getByLabel('Squares across').fill(String(count));
	await host.keyboard.press('Enter');
	await expect.poll(async () => (await mapOn(host)).across).toBe(count);
}
async function addToken(host, name) {
	await barButton(host, 'Add a token').click();
	await host.getByRole('form', { name: 'New token' }).getByLabel('Name').fill(name);
	await host.keyboard.press('Enter');
	await expect.poll(() => token(host, name)).not.toBeNull();
	return token(host, name);
}

/** A host with a map of so many squares on the board, and a player. */
async function table(participant, app, across = 0) {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await addMap(host);
	if (across) await squares(host, across);
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => !!(await token(host, 'Ari'))).toBe(true);
	return { host, ari, id };
}
/** A square's side, and how far a token's corner is from the nearest corner of a square. */
async function offSquares(page, name) {
	const map = await mapOn(page);
	const side = map.w / map.across;
	const { x, y, w } = await token(page, name);
	const off = (v) => Math.abs(v / side - Math.round(v / side));
	return { size: w / side, off: Math.max(off(x - map.x), off(y - map.y)) };
}
const fits = async (page, name, size = 1) => {
	const is = await offSquares(page, name);
	return Math.abs(is.size - size) < 0.01 && is.off < 0.01;
};

test('the first map fills the view and lies fast: no press, frame, eraser or key takes it, until the host takes it up', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	const map = await mapOn(host);
	const spot = await onScreen(host, middle(map));
	const nudge = async () => {
		await drag(host, [spot, [spot[0] + 80, spot[1] + 60]]);
		await host.keyboard.press('Control+a');
		await host.keyboard.press('Delete');
	};
	await nudge();
	await chooseTool(host, 'Eraser');
	await drag(host, [spot, [spot[0] + 80, spot[1] + 60]]);
	await chooseTool(host, 'Select');
	expect(await mapOn(host)).toEqual(map);

	await inScenes(host, 'Map and squares');
	await options(host, 'Map').getByRole('button', { name: 'Move or resize' }).click();
	await drag(host, [spot, [spot[0] + 80, spot[1] + 60]]);
	await expect.poll(async () => (await mapOn(host)).x).toBeGreaterThan(map.x + 20);
	await expect.poll(async () => (await mapOn(ari)).x).toBeGreaterThan(map.x + 20);
	const moved = await mapOn(host);
	await options(host, 'Selection').getByRole('button', { name: 'Done' }).click();
	await drag(host, [spot, [spot[0] - 80, spot[1] - 60]]);
	expect(await mapOn(host)).toEqual(moved);
});

test('a map has squares: tokens are as large as one, fall into them as they are put down, and take the arrows a square at a time', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app, 20);
	await addToken(host, 'Goblin');
	expect(await fits(host, 'Goblin')).toBe(true);
	await expect.poll(() => fits(ari, 'Ari')).toBe(true);

	// The host's token and the player's own, each dropped anywhere in a square
	for (const [page, name] of [[host, 'Goblin'], [ari, 'Ari']]) {
		const was = await token(page, name);
		const [x, y] = await onScreen(page, middle(was));
		await drag(page, [[x, y], [x + 143, y + 97]]);
		await expect.poll(async () => (await token(page, name)).x).toBeGreaterThan(was.x + 40);
		expect(await fits(page, name), name).toBe(true);
	}
	const side = (await mapOn(ari)).w / 20;
	const was = await token(ari, 'Ari');
	await ari.keyboard.press('ArrowRight');
	await expect.poll(async () => (await token(ari, 'Ari')).x).toBeCloseTo(was.x + side, 1);
	await expect.poll(async () => (await token(host, 'Ari')).x).toBeCloseTo(was.x + side, 1);

	// Another number of squares: the tokens go with them
	await inScenes(host, 'Map and squares');
	await squares(host, 10);
	for (const name of ['Goblin', 'Ari']) await expect.poll(() => fits(ari, name), name).toBe(true);
	await expectSameCanvas([host, ari], 3);
});

test('the squares are drawn over the map for everyone, and only when the host says so', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app, 20);
	const grid = ari.locator('.dc-grid-overlay > div');
	await expect(grid).toBeHidden();
	const draw = options(host, 'Map').getByRole('button', { name: 'Draw the squares' });
	await draw.click();
	await expect(draw).toHaveAttribute('aria-pressed', 'true');
	await expect(grid).toBeVisible();
	// As large as the map on this seat's screen
	const map = await mapOn(ari);
	const [[left, top], [right, bottom], box] = await Promise.all([onScreen(ari, [map.x, map.y]), onScreen(ari, [map.x + map.w, map.y + map.h]), grid.boundingBox()]);
	for (const [is, wanted] of [[box.x, left], [box.y, top], [box.width, right - left], [box.height, bottom - top]]) expect(Math.abs(is - wanted)).toBeLessThan(2);
});

test('a map takes the place of another with its squares, and a picture on the board becomes the map', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app, 20);
	const was = await mapOn(host);
	await choose(host, options(host, 'Map').getByRole('button', { name: 'Replace' }), await picture(host, '#884466', 500, 400));
	await expect.poll(async () => (await mapOn(host)).id).not.toBe(was.id);
	const now = await mapOn(host);
	expect(now).toMatchObject({ across: 20 });
	expect([now.x, now.y, now.w].map(Math.round)).toEqual([was.x, was.y, was.w].map(Math.round));
	expect((await elementsOfKind(host, 'Image')).length).toBe(2);

	await options(host, 'Map').getByRole('button', { name: 'Remove' }).click();
	await expect.poll(() => mapOn(ari)).toBeNull();
	await choose(host, barButton(host, 'Add a picture'), await picture(host, '#333333', 800, 600));
	await options(host, 'Selection').getByRole('button', { name: 'Use as the map' }).click();
	await expect.poll(() => mapOn(ari)).toMatchObject({ across: null, lines: false });
	// Under everything
	expect((await order(host))[0]).toBe((await mapOn(host)).id);
	await expectSameCanvas([host, ari], 2);
});

test('the host puts tokens on the board: named, numbered as they are copied, renamed, moved, and gone with Delete', { tag: '@smoke' }, async ({ participant, app }) => {
	const { host, ari } = await table(participant, app, 20);
	const goblin = await addToken(host, 'Goblin');
	const selection = options(host, 'Selection');
	await expect(selection.getByLabel('Name')).toHaveValue('Goblin');
	await selection.getByRole('button', { name: 'Duplicate' }).click();
	await expect.poll(() => token(ari, 'Goblin 2')).not.toBeNull();
	await host.keyboard.press('Control+d');
	await expect.poll(() => token(ari, 'Goblin 3')).not.toBeNull();
	// No two in one square
	const places = await Promise.all(['Goblin', 'Goblin 2', 'Goblin 3', 'Ari'].map(async (name) => middle(await token(host, name)).map(Math.round).join()));
	expect(new Set(places).size).toBe(4);

	await selection.getByLabel('Name').fill('Goblin chief');
	await host.keyboard.press('Enter');
	await expect.poll(() => token(ari, 'Goblin chief')).not.toBeNull();
	expect(await token(ari, 'Goblin 3')).toBeNull();
	await host.keyboard.press('Escape');
	const [x, y] = await onScreen(host, middle(goblin));
	await host.mouse.click(x, y);
	await expect(selection.getByLabel('Name')).toHaveValue('Goblin');
	await selection.getByRole('button', { name: 'Delete' }).click();
	await expect.poll(() => token(ari, 'Goblin')).toBeNull();
	await barButton(host, 'Undo').click();
	await expect.poll(() => token(ari, 'Goblin')).not.toBeNull();
	await barButton(host, 'Redo').click();
	await expect.poll(() => token(ari, 'Goblin')).toBeNull();
	await expectSameCanvas([host, ari], 4);
});

test('a token has a picture of the host’s choosing; one that is no picture is refused in words', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await barButton(host, 'Add a token').click();
	const form = host.getByRole('form', { name: 'New token' });
	await choose(host, form.getByRole('button', { name: 'Choose a picture' }), { name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
	await expect(host.locator('.dcg-toast', { hasText: 'Choose a PNG, JPEG, WebP or GIF' })).toBeVisible();
	await choose(host, form.getByRole('button', { name: 'Choose a picture' }), await picture(host, '#22aa66', 90, 60));
	await expect(form.getByRole('img', { name: 'The new token' })).toBeVisible();
	await form.getByLabel('Name').fill('Cart');
	await form.getByRole('button', { name: 'Add token' }).click();
	await expect.poll(async () => { const cart = await token(ari, 'Cart'); return cart && Math.round((cart.w / cart.h) * 10); }).toBe(15);
});

test('tokens lie over pictures, drawings and what is put on the board later, on every page', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app, 20);
	await addToken(host, 'Goblin');
	await choose(host, barButton(host, 'Add a picture'), await picture(host, '#aa6633', 300, 300));
	await expect.poll(async () => (await elementsOfKind(ari, 'Image')).length).toBe(4);
	const goblin = await token(host, 'Goblin');
	const [x, y] = await onScreen(host, middle(goblin));
	await drawStroke(host, [[x - 60, y], [x + 60, y]]);
	await expectSameCanvas([host, ari], 5);
	const highest = async (page) => (await order(page)).at(-1);
	for (const page of [host, ari]) {
		expect((await order(page))[0]).toBe((await mapOn(page)).id);
		expect(await highest(page)).toBe(goblin.id);
	}
	// A token that is moved onto the line drawn since
	const mine = await token(ari, 'Ari');
	const [from, to] = [await onScreen(ari, middle(mine)), await onScreen(ari, [goblin.x - goblin.w, goblin.y + goblin.h / 2])];
	await drag(ari, [from, to]);
	for (const page of [host, ari]) await expect.poll(() => highest(page)).toBe(mine.id);
});

test('what is moved stays where it lies among the others, and is brought to the front or sent to the back on purpose', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	const add = async (colour) => {
		await choose(host, barButton(host, 'Add a picture'), await picture(host, colour, 300, 300));
		await expect(options(host, 'Selection')).toBeVisible();
		return inApp(host, ({ ed }) => ed.toolController.getMatchingTools(ed.toolController.getPrimaryTools().find((t) => t.getSelectedObjects)?.constructor).at(0).getSelectedObjects()[0].getId());
	};
	const lower = await add('#aa6633');
	await host.keyboard.press('Escape');
	// The first one is let go before the next comes, whose options are waited for
	await expect(options(host, 'Selection')).toBeHidden();
	const upper = await add('#33aa66');
	const between = async (page) => (await order(page)).filter((id) => id === lower || id === upper);
	const drop = await onScreen(host, middle(await at(host, upper)));
	await drag(host, [drop, [drop[0] + 60, drop[1] + 60]]);
	await options(host, 'Selection').getByRole('button', { name: 'Send to back' }).click();
	await expect.poll(() => between(ari)).toEqual([upper, lower]);
	expect((await order(ari))[0]).toBe((await mapOn(ari)).id);
	await host.keyboard.press('ArrowRight');
	await expect.poll(() => between(ari)).toEqual([upper, lower]);
	await options(host, 'Selection').getByRole('button', { name: 'Bring to front' }).click();
	await expect.poll(() => between(ari)).toEqual([lower, upper]);
});

test('a player moves their token and does nothing else to it: no key removes, turns or copies it, and the hub takes no change of its size', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await barButton(ari, 'Player token').click();
	await ari.getByRole('button', { name: 'Select my token' }).click();
	const was = await token(ari, 'Ari');
	await expect(ari.locator('.selection-tool-handle')).toHaveCount(0);
	for (const key of ['Delete', 'Backspace', 'Control+z', 'Control+d', 'r', 'Shift+R', 'i', 'o', 'End']) await ari.keyboard.press(key);
	expect(await token(ari, 'Ari')).toEqual(was);
	let seq = 0;
	const post = (transform) => rawPost(ari, { commandType: 'selection-tool-transform', data: { elems: [was.id], selectionCenter: [0, 0, 0], transform, deltaZIndex: 0 } }, { seq: ++seq });
	expect(await post([4, 0, 0, 0, 4, 0, 0, 0, 1])).toMatchObject({ ok: false, error: 'Players can only move their own token.' });
	expect((await post([1, 0, 30, 0, 1, 20, 0, 0, 1])).ok).toBe(true);
	await expect.poll(async () => (await token(host, 'Ari')).x).toBeCloseTo(was.x + 30, 1);
	expect((await token(host, 'Ari')).w).toBeCloseTo(was.w, 3);
});

test('selecting a token leaves the view as it is, and brings one that is out of it back', async ({ participant, app }) => {
	const { ari } = await table(participant, app);
	const view = () => inApp(ari, ({ ed }) => ed.viewport.canvasToScreenTransform.toArray().map((v) => Math.round(v * 100) / 100));
	const mine = async () => {
		await barButton(ari, 'Player token').click();
		await ari.getByRole('button', { name: 'Select my token' }).click();
	};
	const opened = await view();
	await mine();
	expect(await view()).toEqual(opened);
	await ari.mouse.click(5, 700);
	for (let i = 0; i < 6; i++) {
		await drag(ari, [[900, 400], [200, 400]]);
	}
	expect((await tokenScreenPoint(ari))[0]).toBeLessThan(0);
	await mine();
	const [x, y] = await tokenScreenPoint(ari);
	expect(x > 0 && y > 0).toBe(true);
	expect((await view())[0]).toBe(opened[0]);
});

test('a scene file keeps the map with its squares, and the tokens', async ({ participant, app }, testInfo) => {
	const { host } = await table(participant, app, 20);
	await addToken(host, 'Goblin');
	const [download] = await Promise.all([host.waitForEvent('download'), inScenes(host, 'Save this scene to a file')]);
	const file = testInfo.outputPath('scene.json');
	await download.saveAs(file);
	await host.getByRole('button', { name: /^Scenes: / }).click();
	await host.getByRole('button', { name: 'New scene' }).click();
	await expect.poll(() => mapOn(host)).toBeNull();
	await choose(host, host.getByRole('button', { name: 'Open a scene file' }).last(), file);
	await expect.poll(async () => (await mapOn(host))?.across).toBe(20);
	await expect.poll(() => token(host, 'Goblin')).not.toBeNull();
	expect((await tokenInfo(host)).images.filter((i) => i.label === 'Token: Ari').length).toBeLessThan(2);
});

test('a press points and a drag measures in squares of the map, for everyone at the table, and neither stays', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app, 10);
	const before = await order(host);
	const marks = (page) => page.locator('.portal-points span');
	const map = await mapOn(host);
	const side = map.w / 10;
	/** The middle of a square of the map, on a page's screen, and a little off it. */
	const square = (page, x, y, off = 0) => onScreen(page, [map.x + (x + 0.5 + off) * side, map.y + (y + 0.5 + off) * side]);

	// The player's: from anywhere in a square to anywhere in another
	await barButton(ari, 'Point and measure').click();
	await expect(ari.getByText('Press to point, or drag to measure.')).toBeVisible();
	const [from, to] = [await square(ari, 1, 1, 0.3), await square(ari, 4, 5, -0.3)];
	await ari.mouse.move(...from);
	await ari.mouse.down();
	await ari.mouse.move(...to, { steps: 5 });
	await expect(marks(ari)).toHaveText('5 squares');
	await expect(marks(host)).toHaveCount(0);
	await ari.mouse.up();
	await expect(marks(host)).toHaveText('Ari, 5 squares');
	// The line is on the same squares there, whatever each page looks at
	const line = await host.locator('.portal-points line').last().evaluate((l) => {
		const { x, y } = l.ownerSVGElement.getBoundingClientRect();
		return [x + +l.getAttribute('x1'), y + +l.getAttribute('y1'), x + +l.getAttribute('x2'), y + +l.getAttribute('y2')];
	});
	const expected = [...(await square(host, 1, 1)), ...(await square(host, 4, 5))];
	line.forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThan(1.5));

	// The host points at a square: no distance. Both go by themselves
	await chooseTool(host, 'Point and measure');
	await host.mouse.click(...(await square(host, 2, 2)));
	await expect(marks(ari).last()).toHaveText('Dana');
	await expect(marks(ari)).toHaveCount(0, { timeout: 10_000 });
	expect(await order(host)).toEqual(before);
	expect(await order(ari)).toEqual(before);

	// The tool put down, the player's drag moves their view again
	await barButton(ari, 'Point and measure').click();
	await expect(barButton(ari, 'Point and measure')).toHaveAttribute('aria-pressed', 'false');
	const view = await onScreen(ari, [0, 0]);
	await drag(ari, [await square(ari, 6, 2), await square(ari, 7, 3)]);
	await expect.poll(() => onScreen(ari, [0, 0])).not.toEqual(view);
	await expect(marks(host)).toHaveCount(0);
});

test('a place outside the view is marked at its edge, with the way to it', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app, 10);
	const map = await mapOn(host);
	for (let i = 0; i < 6; i++) await ari.getByRole('button', { name: 'Zoom in' }).click();
	await chooseTool(host, 'Point and measure');
	await host.mouse.click(...(await onScreen(host, [map.x + map.w - 20, map.y + map.h / 2])));
	await expect(ari.locator('.portal-points span')).toHaveText('Dana \u2192');
	const { box, edge } = await ari.locator('.portal-points i').evaluate((i) => ({ box: i.getBoundingClientRect().right, edge: i.closest('.portal-points').getBoundingClientRect().right }));
	expect(edge - box).toBeGreaterThan(0);
	expect(edge - box).toBeLessThan(40);
});
