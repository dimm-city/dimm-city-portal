import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { test, expect } from '../helpers/fixtures.js';
import {
	barButton,
	chooseEntry,
	createSession,
	drag,
	drawStroke,
	elements,
	elementsOfKind,
	expectSameCanvas,
	inApp,
	inScenes,
	joinSession,
	joinWithoutToken,
	placeImage,
	placeToken,
	putTestPicture,
	rawPost,
	state,
	toasts,
	tokenInfo
} from '../helpers/portal.js';
import { selectionBodySelector } from '../helpers/selectors.js';

// A real, decodable one-pixel image.
const PNG =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const ARI_LEFT = 'Ari left the table.';

/** A host and two players in one session. */
async function table(participant, app) {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const bo = await participant('bo');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await joinWithoutToken(bo, app.url, id, 'Bo');
	return { host, ari, bo, id };
}

/** The toasts on the page that say a player left. @param {import('@playwright/test').Page} page */
const offers = async (page) => (await toasts(page)).filter((t) => t.endsWith(' left the table.'));
/** The toast that says `name` left. @param {import('@playwright/test').Page} page @param {string} name */
const offer = (page, name) => page.locator('.dcg-toast', { hasText: `${name} left the table.` });

test('a saved scene leaves out tokens by id: a host image labelled like a token stays', async ({
	participant,
	app
}, testInfo) => {
	const { host, ari, bo, id } = await table(participant, app);
	await placeToken(ari);

	// The host's second tab receives an image with a token-like label that is not anyone's token.
	const tab = await host.context().newPage();
	await tab.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(tab)).isHost).toBe(true);
	const image = placeImage('host-image', await putTestPicture(host, [...Buffer.from(PNG.split(',')[1], 'base64')]), 200, 200);
	image.data.data[0].data.elemData.data.label = 'Token: Dana';
	expect((await rawPost(host, image)).ok).toBe(true);
	await expectSameCanvas([tab, bo], 2);
	expect((await tokenInfo(tab)).images.map((i) => i.label)).toContain('Token: Dana');

	const [download] = await Promise.all([
		tab.waitForEvent('download'),
		inScenes(tab, 'Save this scene to a file')
	]);
	const scenePath = testInfo.outputPath('scene.json');
	await download.saveAs(scenePath);
	const saved = JSON.parse(await readFile(scenePath, 'utf8'));
	expect(saved.elements.map((e) => e.id)).toEqual(['host-image']);
});

test('a player leaves and the host presses Remove token in the toast: the token goes from every client', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	await expectSameCanvas([host, ari, bo], 2);
	const { tokenComponentId } = await tokenInfo(ari);
	// The roster tells every client whose token is whose.
	await expect
		.poll(async () => (await state(bo)).players.find((p) => p.name === 'Ari')?.tokenComponentId)
		.toBe(tokenComponentId);

	await chooseEntry(ari, 'Leave table');
	// A toast with its action, not a dialog: the table goes on
	await offer(host, 'Ari').getByRole('button', { name: 'Remove token' }).click();
	await expect(offer(host, 'Ari')).toHaveCount(0);
	await expect(host.locator('dialog[open]')).toHaveCount(0);
	await expect.poll(async () => (await elements(host)).length).toBe(1);
	await expectSameCanvas([host, bo], 1);
	expect((await elements(bo)).map((e) => e.id)).not.toContain(tokenComponentId);

	// The erase went through the normal path, so the host can undo it, and it comes back everywhere.
	await host.getByRole('button', { name: 'Undo' }).click();
	await expectSameCanvas([host, bo], 2);
	expect((await elements(bo)).map((e) => e.id)).toContain(tokenComponentId);
});

test('a player leaves and the host dismisses the toast: the token stays on every client', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	await expectSameCanvas([host, ari, bo], 2);
	const { tokenComponentId } = await tokenInfo(ari);

	await chooseEntry(ari, 'Leave table');
	await offer(host, 'Ari').getByRole('button', { name: 'Dismiss' }).click();
	await expect(offer(host, 'Ari')).toHaveCount(0);
	await expect
		.poll(async () => (await state(host)).players.map((p) => p.name))
		.toEqual(['Bo']);
	await expectSameCanvas([host, bo], 2);
	expect((await elements(host)).map((e) => e.id)).toContain(tokenComponentId);
	// Only the host is offered it.
	expect(await offers(bo)).toEqual([]);
	expect(await inApp(host, ({ ed }) => ed.image.getAllElements().length)).toBe(2);
});

test('every leaver is named in one toast, offered once, and the table\'s other toasts still show', async ({ participant, app }) => {
	const { host, ari, bo, id } = await table(participant, app);
	const cy = await participant('cy');
	await joinWithoutToken(cy, app.url, id, 'Cy');
	for (const page of [ari, bo, cy]) await placeToken(page);
	await expectSameCanvas([host, ari, bo, cy], 3);
	const ariToken = (await tokenInfo(ari)).tokenComponentId;

	await chooseEntry(ari, 'Leave table');
	await expect.poll(() => offers(host)).toEqual([ARI_LEFT]);
	await expect(host.getByRole('button', { name: 'Remove token', exact: true })).toHaveCount(1);
	await chooseEntry(bo, 'Leave table');
	await chooseEntry(cy, 'Leave table');
	await expect.poll(async () => (await state(host)).players).toEqual([]);

	// A further leaver replaces the toast with one that names them too: one toast, one action, for all three.
	await expect(host.locator('.dcg-toast__text', { hasText: 'left the table.' })).toHaveText(['Ari, Bo and Cy left the table.']);
	await expect(host.getByRole('button', { name: 'Remove tokens' })).toHaveCount(1);
	await expect(host.getByRole('button', { name: 'Remove token', exact: true })).toHaveCount(0);
	// Left unanswered, it removes nothing, and a roll's toast is still shown beside it.
	expect((await elements(host)).map((e) => e.id)).toContain(ariToken);
	await host.getByRole('button', { name: 'Dice', exact: true }).click();
	await host.locator('.dice-tray').getByRole('button', { name: '1d20', exact: true }).click();
	await expect(host.locator('.dcg-toast', { hasText: 'Dana rolled 1d20' })).toBeVisible({ timeout: 45_000 });

	await host.getByRole('button', { name: 'Remove tokens' }).click();
	await expectSameCanvas([host], 0);
});

test('a leaver after the toast was dismissed gets a toast of their own', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	await expectSameCanvas([host, ari, bo], 2);
	await chooseEntry(ari, 'Leave table');
	await offer(host, 'Ari').getByRole('button', { name: 'Dismiss' }).click();
	await chooseEntry(bo, 'Leave table');
	await expect(host.locator('.dcg-toast__text', { hasText: 'left the table.' })).toHaveText(['Bo left the table.']);
	await offer(host, 'Bo').getByRole('button', { name: 'Remove token', exact: true }).click();
	await expectSameCanvas([host], 1);
});

test('a host who was offline while the player left is offered it once they are back', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 1);

	await host.context().setOffline(true);
	await expect.poll(async () => (await state(bo)).host.connected, { timeout: 30_000 }).toBe(false);
	await chooseEntry(ari, 'Leave table');
	await expect.poll(async () => (await state(bo)).players.map((p) => p.name)).toEqual(['Bo']);
	expect(await offers(host)).toEqual([]);

	await host.context().setOffline(false);
	await expect.poll(() => offers(host), { timeout: 30_000 }).toEqual([ARI_LEFT]);
	await offer(host, 'Ari').getByRole('button', { name: 'Remove token' }).click();
	await expectSameCanvas([host, bo], 0);
});

test('a departure that arrives while the host canvas is catching up is offered once the catch-up is done', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 1);

	// Hold the host's next catch-up (the one after the reconnect) until the test lets it go.
	await inApp(host, ({ m }) => {
		const send = m.socket.emitWithAck.bind(m.socket);
		window.__held = [];
		m.socket.emitWithAck = (event, ...rest) =>
			event === 'commandsSince'
				? new Promise((resolve) => window.__held.push(() => resolve(send(event, ...rest))))
				: send(event, ...rest);
	});
	await host.context().setOffline(true);
	await expect.poll(async () => (await state(bo)).host.connected, { timeout: 30_000 }).toBe(false);
	await host.context().setOffline(false);
	await expect.poll(() => host.evaluate(() => window.__held.length), { timeout: 30_000 }).toBe(1);

	await chooseEntry(ari, 'Leave table');
	await expect.poll(async () => (await state(host)).players.map((p) => p.name)).toEqual(['Bo']);
	expect(await offers(host), 'nothing is offered while the canvas is catching up').toEqual([]);

	await host.evaluate(() => window.__held.forEach((release) => release()));
	await expect.poll(() => offers(host)).toEqual([ARI_LEFT]);
	await offer(host, 'Ari').getByRole('button', { name: 'Remove token' }).click();
	await expectSameCanvas([host, bo], 0);
});

test('the token is already gone when Remove token is pressed: nothing happens and no page error is raised', async ({
	participant,
	app
}) => {
	const { host, ari, id } = await table(participant, app);
	await placeToken(ari);
	const { tokenComponentId } = await tokenInfo(ari);
	const tab = await host.context().newPage();
	await tab.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(tab)).isHost).toBe(true);
	const has = (page) => inApp(page, ({ ed }, tid) => !!ed?.image.lookupElement(tid), tokenComponentId);
	await expect.poll(() => has(tab)).toBe(true);

	await chooseEntry(ari, 'Leave table');
	// The second tab removes the token, then the first presses Remove token.
	await offer(tab, 'Ari').getByRole('button', { name: 'Remove token' }).click();
	await expect.poll(() => has(host)).toBe(false);
	const before = await inApp(host, ({ ed }) => ed.history.undoStackSize);
	await offer(host, 'Ari').getByRole('button', { name: 'Remove token' }).click();
	await expect(offer(host, 'Ari')).toHaveCount(0);
	expect(await inApp(host, ({ ed }) => ed.history.undoStackSize)).toBe(before);
});

test('a leaver\'s name with markup is shown as text in the toast, and the toast goes when the host ends the session', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const name = '<b>Ari</b>';
	await joinWithoutToken(ari, app.url, id, name);
	await placeToken(ari);
	await chooseEntry(ari, 'Leave table');
	await expect(offer(host, name)).toBeVisible();
	await expect(offer(host, name).locator('b')).toHaveCount(0);
	await chooseEntry(host, 'End session');
	await expect(host.getByLabel('Table name')).toBeVisible();
	await expect(host.getByRole('button', { name: 'Remove token' })).toHaveCount(0);
});

test('a player with no token image of their own gets a plain one with their initial, and one they choose can be taken off again (M3)', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await barButton(ari, 'Player token').click();
	const shown = ari.getByRole('img', { name: 'Your token' });
	const plain = await shown.getAttribute('src');
	expect(plain).toMatch(/^data:image\/png/);
	await expect(ari.getByRole('button', { name: 'Remove the picture' })).toHaveCount(0);
	const [chooser] = await Promise.all([ari.waitForEvent('filechooser'), ari.getByRole('button', { name: 'Choose a picture' }).click()]);
	await chooser.setFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(PNG.split(',')[1], 'base64') });
	await expect.poll(async () => (await tokenInfo(ari)).tokenComponentId).toBeTruthy();
	await expectSameCanvas([host, ari], 1);
	const first = (await tokenInfo(ari)).tokenComponentId;

	await barButton(ari, 'Player token').click();
	await expect(shown).not.toHaveAttribute('src', plain);
	await ari.getByRole('button', { name: 'Remove the picture' }).click();
	await expect.poll(async () => (await tokenInfo(ari)).tokenComponentId).not.toBe(first);
	await expectSameCanvas([host, ari], 1);
	await barButton(ari, 'Player token').click();
	await expect(shown).toHaveAttribute('src', plain);
});

test('two players who place their tokens get a free spot each, and the menu then finds the token already there', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 1);
	await placeToken(bo);
	await expectSameCanvas([host, ari, bo], 2);
	const overlap = await inApp(host, ({ ed }) => {
		const [a, b] = ed.image.getAllElements().map((e) => e.getBBox());
		return !!a.intersection(b);
	});
	expect(overlap).toBe(false);

	await bo.getByRole('button', { name: 'Player token' }).first().click();
	await expect(bo.getByRole('button', { name: 'Place my token' })).toHaveCount(0);
	await bo.getByRole('button', { name: 'Select my token' }).click();
	await expect(bo.locator(selectionBodySelector)).toBeVisible();
	await expectSameCanvas([host, ari, bo], 2);
});

/** The host loads a scene of one stroke from a file. */
async function loadAScene(host, testInfo) {
	const file = testInfo.outputPath('scene.json');
	const stroke = { name: 'stroke', zIndex: 1, id: 'scene-1', loadSaveData: {}, data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: 'M0,0l200,100' }] };
	writeFileSync(file, JSON.stringify({ format: 'dimm-city-scene', version: 1, name: 'x', elements: [stroke] }));
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), inScenes(host, 'Open a scene file')]);
	await chooser.setFiles(file);
	await expect.poll(async () => (await elementsOfKind(host, 'Stroke')).length).toBe(1);
}

/** Whether the player's token is on its canvas. */
const hasToken = async (page) => {
	const t = await tokenInfo(page);
	return !!t.tokenComponentId && t.images.some((i) => i.id === t.tokenComponentId);
};

test('a player seated when a scene loads, and one who joins it, each get a token without asking; one the host removes is not put back on reload (M16)', async ({ participant, app }, testInfo) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	// Nothing on the board yet: no token
	await expect.poll(() => inApp(ari, ({ g, m }) => g(m.canvasCurrent))).toBe(true);
	expect(await hasToken(ari)).toBe(false);
	await loadAScene(host, testInfo);
	await expect.poll(() => hasToken(ari)).toBe(true);
	const bo = await participant('bo');
	await joinSession(bo, app.url, id, 'Bo');
	await expect.poll(() => hasToken(bo)).toBe(true);
	// Two tokens, not on one spot
	const [a, b] = await Promise.all([ari, bo].map((p) => inApp(p, ({ ed, g, m }) => ed.image.lookupElement(g(m.player).tokenComponentId).getBBox().center.xy)));
	expect(a).not.toEqual(b);
	// The host takes Bo's token away; Bo's reload does not put it back
	const boToken = (await tokenInfo(bo)).tokenComponentId;
	await expect.poll(() => inApp(host, ({ ed }, tokenId) => !!ed.image.lookupElement(tokenId), boToken)).toBe(true);
	const elem = await inApp(host, ({ ed }, tokenId) => ed.image.lookupElement(tokenId).serialize(), boToken);
	expect((await rawPost(host, { commandType: 'erase', data: [elem] }, { clientId: 'host-erase' })).ok).toBe(true);
	await expect.poll(async () => (await state(host)).players.find((p) => p.name === 'Bo')?.tokenComponentId).toBe(null);
	await bo.reload();
	await expect.poll(() => inApp(bo, ({ g, m }) => g(m.canvasCurrent))).toBe(true);
	await expect.poll(() => inApp(bo, ({ g, m }) => g(m.tokenWanted))).toBe(false);
	expect(await hasToken(bo)).toBe(false);
});

/** The names drawn on the board in its next render, each with where it stands. @param {import('@playwright/test').Page} page */
const drawnNames = (page) =>
	inApp(page, async ({ ed }) => {
		const renderer = ed.display.getDryInkRenderer();
		const names = [];
		const draw = renderer.drawText;
		renderer.drawText = function (text, transform, style) {
			// Where the start of its baseline stands on the board: the translation of its transform
			const m = transform.toArray();
			names.push({ text, at: { x: m[2], y: m[5] } });
			return draw.call(this, text, transform, style);
		};
		ed.rerender();
		renderer.drawText = draw;
		return names;
	});

test('each seat\'s token has its seat\'s name under it, part of the token, cut with an ellipsis when long (M16)', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const long = 'Bartholomew the Exceedingly Long-Named';
	const bo = await participant('bo');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await joinWithoutToken(bo, app.url, id, long);
	await placeToken(ari);
	await placeToken(bo);
	await expectSameCanvas([host, ari, bo], 2);
	const ariToken = (await tokenInfo(ari)).tokenComponentId;
	const boToken = (await tokenInfo(bo)).tokenComponentId;
	// The name is drawn in the token's own box, under its picture: the box takes it in, so it moves and is selected with the token
	const box = (page, tokenId) => inApp(page, ({ ed }, t) => { const b = ed.image.lookupElement(t).getBBox(); return { x: b.x, y: b.y, w: b.w, h: b.h }; }, tokenId);
	await expect.poll(async () => (await drawnNames(host)).map((n) => n.text).sort()).toEqual(['Ari', expect.stringMatching(/^Barth.*…$/)]);
	for (const page of [host, ari, bo]) {
		const names = await drawnNames(page);
		for (const [tokenId, start] of [[ariToken, 'Ari'], [boToken, 'Barth']]) {
			const { x, y, w, h } = await box(page, tokenId);
			const name = names.find((n) => n.text.startsWith(start));
			expect(name.at.x).toBeGreaterThanOrEqual(x);
			expect(name.at.x).toBeLessThan(x + w);
			// Under the picture: in the lower part of the box
			expect(name.at.y).toBeGreaterThan(y + h * 0.75);
			expect(name.at.y).toBeLessThanOrEqual(y + h);
		}
		expect(names.find((n) => n.text.startsWith('Barth')).text.length).toBeLessThan(long.length);
	}
});

/**
 * Where on this page's screen a point of the player's own token's picture is, `on` in parts of the picture's width and height;
 * also the token's box on the board, and its box's and its picture's size on the screen.
 * @param {import('@playwright/test').Page} page @param {[number, number]} on
 */
const ownToken = (page, on) =>
	inApp(
		page,
		({ ed, g, m }, on) => {
			const token = ed.image.lookupElement(g(m.player).tokenComponentId);
			const apply = (matrix, [x, y]) => {
				const a = matrix.toArray();
				return [a[0] * x + a[1] * y + a[2], a[3] * x + a[4] * y + a[5]];
			};
			const { width, height } = token.image.image;
			const toScreen = (p) => apply(ed.viewport.canvasToScreenTransform, p);
			const picture = [[0, 0], [width, height]].map((p) => toScreen(apply(token.image.transform, p)));
			const box = token.getBBox();
			const [left, top] = toScreen([box.x, box.y]);
			const [right, bottom] = toScreen([box.x + box.w, box.y + box.h]);
			const at = toScreen(apply(token.image.transform, [width * on[0], height * on[1]]));
			const board = document.querySelector('.imageEditorContainer canvas.dryInkCanvas').getBoundingClientRect();
			return {
				at: [Math.round(board.x + at[0]), Math.round(board.y + at[1])],
				box: { x: box.x, y: box.y, w: box.w, h: box.h },
				screen: { w: right - left, h: bottom - top },
				picture: { w: Math.abs(picture[1][0] - picture[0][0]), h: Math.abs(picture[1][1] - picture[0][1]) }
			};
		},
		on
	);

test('names whose font cannot be loaded are drawn all the same, and no error is raised', async ({ participant, app }) => {
	const host = await participant('host');
	await host.route(/\.(woff2?|ttf)(\?|$)/, (route) => route.abort());
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await placeToken(ari);
	await expect.poll(async () => (await drawnNames(host)).map((n) => n.text)).toEqual(['Ari']);
});

test('a player moves their own token by a press anywhere on its picture and by the keyboard; on a phone at the board\'s default zoom its picture is no smaller than a finger (M16)', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	// A phone: a token is sized by the view, so a narrow view is where it is smallest
	await ari.setViewportSize({ width: 375, height: 812 });
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await placeToken(ari);
	await expectSameCanvas([host, ari], 1);
	const first = await ownToken(ari, [0.5, 0.5]);
	expect(first.picture.w).toBeGreaterThanOrEqual(44);
	expect(first.picture.h).toBeGreaterThanOrEqual(44);
	expect(first.screen.w).toBeGreaterThanOrEqual(44);
	expect(first.screen.h).toBeGreaterThanOrEqual(44);
	for (const on of /** @type {const} */ ([[0.5, 0.5], [0.2, 0.7], [0.8, 0.8]])) {
		const before = await ownToken(ari, on);
		await drag(ari, [before.at, [before.at[0] + 30, before.at[1] + 15]]);
		const after = await ownToken(ari, on);
		// Moved, not scaled or turned (the board's default zoom: a screen pixel is a unit of the board)
		const { x, y, w, h } = after.box;
		expect({ w: Math.round(w), h: Math.round(h), dx: Math.round(x - before.box.x), dy: Math.round(y - before.box.y) }, String(on)).toEqual({
			w: Math.round(before.box.w),
			h: Math.round(before.box.h),
			dx: 30,
			dy: 15
		});
	}
	const before = await ownToken(ari, [0.5, 0.5]);
	await ari.keyboard.press('ArrowRight');
	await expect.poll(async () => (await ownToken(ari, [0.5, 0.5])).box.x).toBeGreaterThan(before.box.x);
	await expectSameCanvas([host, ari], 1);
});

/** Every element in stacking order, with its z. */
const stack = (page) =>
	inApp(page, ({ ed }) => ed.image.getAllElements().filter((e) => !e.isBackground()).map((e) => ({ id: e.getId(), z: e.getZIndex() })));

/** Hold the hub's newCommand events on this page until `release` hands them on, in the order they came. */
const holdCommands = (page) =>
	inApp(page, ({ m }) => {
		const s = m.socket;
		const listeners = s.listeners('newCommand');
		const held = [];
		s.off('newCommand');
		s.on('newCommand', (c) => held.push(c));
		window.__release = () => {
			s.off('newCommand');
			for (const l of listeners) s.on('newCommand', l);
			for (const c of held) for (const l of listeners) l(c);
		};
	});

test('two players who add a token at the same moment, each before seeing the other\'s, end with one stacking order on every page', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, [
		[200, 200],
		[260, 260]
	]);
	await expect.poll(async () => (await stack(ari)).length + (await stack(bo)).length).toBe(2);
	// Neither sees the other's token until both have placed theirs: both are made from the same board.
	await holdCommands(ari);
	await holdCommands(bo);
	await Promise.all([ari, bo].map((p) => inApp(p, ({ m }) => m.tokenWanted.ask())));
	await expect.poll(async () => (await stack(ari)).length + (await stack(bo)).length).toBe(4);
	const [[, a], [, b]] = [await stack(ari), await stack(bo)];
	// Made from the same board, each the next whole number of its own page's class: the counter alone would have tied them.
	expect(Number.isInteger(a.z) && Number.isInteger(b.z)).toBe(true);
	expect(Math.abs(a.z - b.z)).toBeLessThan(2048);
	expect(a.z).not.toBe(b.z);
	await Promise.all([ari, bo].map((p) => p.evaluate(() => window.__release())));
	await expect.poll(async () => (await stack(host)).length).toBe(3);
	await expect
		.poll(async () => {
			const all = await Promise.all([host, ari, bo].map(stack));
			return all.every((s) => JSON.stringify(s) === JSON.stringify(all[0])) && all[0].length === 3;
		})
		.toBe(true);
	// A late joiner reads the same order.
	const cy = await participant('cy');
	await joinWithoutToken(cy, app.url, (await state(host)).sessionId, 'Cy');
	const order = (await stack(host)).map((e) => e.id);
	await expect.poll(async () => (await stack(cy)).map((e) => e.id).filter((id) => order.includes(id))).toEqual(order);
});
