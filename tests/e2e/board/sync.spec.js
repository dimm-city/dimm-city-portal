import { test, expect } from '../helpers/fixtures.js';
import {
	PNG_1PX,
	UNDECODABLE_PNG,
	chooseEntry,
	createSession,
	drag,
	drawStroke,
	drawnPixels,
	elements,
	elementsOfKind,
	expectSameCanvas,
	hubLog,
	inApp,
	joinWithoutToken,
	placeImage,
	placeToken,
	putTestPicture,
	rawPost,
	state,
	toasts,
	tokenInfo
} from '../helpers/portal.js';
import { gridSelector, selectionBodySelector } from '../helpers/selectors.js';

const STROKE = [
	[450, 250],
	[550, 300]
];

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

test('a host stroke and a player token appear everywhere with the same ids and positions', { tag: '@smoke' }, async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, STROKE);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 2);

	const onHost = await elements(host);
	expect(onHost.map((e) => e.kind).sort()).toEqual(['ImageComponent', 'Stroke']);
	const { tokenComponentId } = await tokenInfo(ari);
	expect(onHost.some((e) => e.id === tokenComponentId)).toBe(true);
	expect((await tokenInfo(host)).images.map((i) => i.id)).toContain(tokenComponentId);
});

test('a player drags their token and it moves on every canvas', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 1);
	const [before] = await elements(host);

	// A new token is selected: its selection box is what a drag grabs.
	const box = await ari.locator(selectionBodySelector).boundingBox();
	const from = [box.x + box.width / 2, box.y + box.height / 2];
	await drag(ari, [from, [from[0] + 120, from[1] + 60]]);

	// The drag moves it by about 120 and 60: the mouse path is not exact, so only "well away" is asserted.
	await expect.poll(async () => (await elements(host))[0].x).toBeGreaterThan(before.x + 60);
	await expectSameCanvas([host, ari, bo], 1);
	const [after] = await elements(bo);
	expect(after.id).toBe(before.id);
	expect(after.y).toBeGreaterThan(before.y + 30);
	expect((await hubLog(host)).at(-1).data.commandType).toBe('selection-tool-transform');
	expect((await toasts(ari)).filter((t) => / undone\.$/.test(t))).toEqual([]);
});

test('a player has one token: the key that duplicates a selection does nothing for them', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, STROKE);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 2);
	const before = await elements(host);
	const logged = (await hubLog(host)).length;

	await ari.keyboard.press('Control+d');
	// A move that reaches everyone shows that nothing was sent before it
	await ari.keyboard.press('ArrowRight');
	await expect.poll(async () => (await hubLog(host)).length).toBe(logged + 1);
	await expectSameCanvas([host, ari, bo], 2);
	expect((await elements(host)).map((e) => e.id)).toEqual(before.map((e) => e.id));
	expect((await toasts(ari)).filter((t) => / undone\.$/.test(t))).toEqual([]);
});

test('a player cannot draw: the pen shortcut and a drag add nothing anywhere', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, STROKE);
	await expectSameCanvas([host, ari, bo], 1);
	const logged = (await hubLog(host)).length;

	await bo.mouse.click(300, 500);
	await bo.keyboard.press('1');
	await drag(bo, [
		[250, 450],
		[350, 520]
	]);
	// The hub keeps commands in order: once a later stroke of the host's has arrived at the
	// player, anything the player had posted before it would be there too.
	await drawStroke(host, [
		[600, 400],
		[700, 450]
	]);
	await expectSameCanvas([host, ari, bo], 2);
	expect(await elementsOfKind(bo, 'Stroke')).toHaveLength(2);
	expect((await hubLog(host)).length).toBe(logged + 1);
	// The hub would refuse a stroke too, but the player must not get as far as posting one:
	// a refusal would be shown as a toast.
	expect((await toasts(bo)).filter((t) => / undone\.$/.test(t))).toEqual([]);
});

test('the host duplicates a selection; undo and redo take the copies away and bring them back with the same ids everywhere', async ({
	participant,
	app
}) => {
	const { host, ari, bo, id } = await table(participant, app);
	await drawStroke(host, STROKE);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 2);
	const originals = (await elements(host)).map((e) => e.id);

	await host.keyboard.press('Control+a');
	await host.keyboard.press('Control+d');
	await expectSameCanvas([host, ari, bo], 4);
	const withCopies = (await elements(bo)).map((e) => e.id);
	expect(new Set(withCopies).size).toBe(4);

	// The hub got the copies themselves, not js-draw's `duplicate`, which carries no content.
	const log = await hubLog(host);
	expect(JSON.stringify(log)).not.toContain('"duplicate"');
	const copies = withCopies.filter((copy) => !originals.includes(copy));
	for (const copy of copies) expect(JSON.stringify(log.at(-1).data)).toContain(copy);

	// A player cannot take a copy for a token (bo has none yet).
	const claim = await rawPost(bo, placeImage(copies[0], await putTestPicture(bo, UNDECODABLE_PNG), 10, 10));
	expect(claim.ok).toBe(false);

	await host.keyboard.press('Control+z');
	await expectSameCanvas([host, ari, bo], 2);
	expect((await elements(bo)).map((e) => e.id)).toEqual(originals);

	await host.keyboard.press('Control+Shift+z');
	await expectSameCanvas([host, ari, bo], 4);
	expect((await elements(bo)).map((e) => e.id)).toEqual(withCopies);

	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	await expectSameCanvas([host, late], 4);
	expect((await elements(late)).map((e) => e.id)).toEqual(withCopies);
});

test('the host redoes a duplicate of a token that has gone meanwhile: everyone has the copy', async ({
	participant,
	app
}) => {
	const { host, ari, bo, id } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 1);
	const token = (await elements(host))[0];

	await inApp(host, ({ ed }) => ed.focus());
	await host.keyboard.press('Control+a');
	await host.keyboard.press('Control+d');
	await expectSameCanvas([host, ari, bo], 2);
	const copy = (await elements(host)).find((e) => e.id !== token.id);
	await host.keyboard.press('Control+z');
	await expectSameCanvas([host, ari, bo], 1);

	// The host takes the token away in another tab, whose command this one is sent
	const tab = await host.context().newPage();
	await tab.goto(host.url());
	await expectSameCanvas([tab], 1);
	await inApp(tab, ({ ed }) => ed.focus());
	await tab.keyboard.press('Control+a');
	await tab.keyboard.press('Delete');
	await expectSameCanvas([host, ari, bo], 0);

	await inApp(host, ({ ed }) => ed.focus());
	await host.keyboard.press('Control+Shift+z');
	await expectSameCanvas([host, ari, bo], 1);
	expect(await elements(bo)).toEqual([copy]);

	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	await expectSameCanvas([host, ari, bo, late], 1);
	expect(await elements(late)).toEqual([copy]);
});

/** Hold back what the hub pushes to this page, as latency would, until `releaseIncoming`. */
function holdIncoming(page) {
	return inApp(page, ({ m }) => {
		const handlers = m.socket.listeners('newCommand');
		const held = [];
		m.socket.off('newCommand');
		m.socket.on('newCommand', (command) => held.push(command));
		window.__releaseIncoming = () => {
			m.socket.off('newCommand');
			for (const handler of handlers) m.socket.on('newCommand', handler);
			for (const command of held) for (const handler of handlers) handler(command);
		};
	});
}
const releaseIncoming = (page) => page.evaluate(() => window.__releaseIncoming());

test('a player moves their token while the host duplicates it: the copy is where the host made it, everywhere', async ({
	participant,
	app
}) => {
	const { host, ari, bo, id } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 1);
	const [before] = await elements(host);
	await holdIncoming(host);

	const box = await ari.locator(selectionBodySelector).boundingBox();
	const from = [box.x + box.width / 2, box.y + box.height / 2];
	await drag(ari, [from, [from[0] + 120, from[1] + 60]]);
	// The hub has the move (2 commands: the placing and the move); the host has not heard of it.
	await expect.poll(async () => (await hubLog(bo)).length).toBe(2);
	expect((await elements(host))[0].x).toBe(before.x);

	await inApp(host, ({ ed }) => ed.focus());
	await host.keyboard.press('Control+a');
	await host.keyboard.press('Control+d');
	await expect.poll(async () => (await hubLog(bo)).length).toBeGreaterThan(2);
	await releaseIncoming(host);

	await expectSameCanvas([host, ari, bo], 2);
	const all = await elements(host);
	const copy = all.find((e) => e.id !== before.id);
	// The drag moved it by about 120 (the mouse path is not exact); the point is that it is well away from the copy.
	expect(all.find((e) => e.id === before.id).x).toBeGreaterThan(before.x + 60);
	// Beside where the host saw the token, not where it had gone
	expect(Math.abs(copy.x - before.x)).toBeLessThan(2 * before.w);

	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	await expectSameCanvas([host, ari, bo, late], 2);
	expect(await elements(late)).toEqual(all);
});

test('an image that cannot be decoded blanks nobody and a late joiner draws normally', async ({
	participant,
	app
}) => {
	const { host, ari, bo, id } = await table(participant, app);
	await drawStroke(host, STROKE);
	await expectSameCanvas([host, ari, bo], 1);
	await expect.poll(() => drawnPixels(host)).toBeGreaterThan(0);
	const drawn = await drawnPixels(host);

	const ack = await rawPost(ari, placeImage('bad-image', await putTestPicture(ari, UNDECODABLE_PNG), 100, 100));
	expect(ack.ok).toBe(true);
	// The raw post bypasses the sender's own editor, so the sender is not compared.
	await expectSameCanvas([host, bo], 2);
	await expect.poll(() => drawnPixels(host)).toBeGreaterThanOrEqual(drawn * 0.9);
	await expect.poll(() => drawnPixels(bo)).toBeGreaterThanOrEqual(drawn * 0.9);

	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	await expectSameCanvas([host, late], 2);
	await expect.poll(() => drawnPixels(late)).toBeGreaterThanOrEqual(drawn * 0.9);
	expect((await state(late)).players.length).toBe(3);
});

test("the grid is on a player's canvas and takes no pointer events", async ({ participant, app }) => {
	const { ari } = await table(participant, app);
	const grid = ari.locator(gridSelector);
	await expect(grid).toHaveCount(1);
	await expect(grid).toHaveCSS('pointer-events', 'none');
	const covered = await ari.evaluate((sel) => {
		const box = document.querySelector(sel).getBoundingClientRect();
		const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
		return !!hit?.closest(sel);
	}, gridSelector);
	expect(covered).toBe(false);
});

test('two tabs of one player share a seat, and leaving in one leaves the other at the table', async ({ participant, app }) => {
	const { host, ari, id } = await table(participant, app);
	const second = await ari.context().newPage();
	await second.goto(`${app.url}/?mode=join&session=${id}`);
	await expect.poll(async () => (await state(second)).inSession).toBe(true);
	expect((await state(second)).player.id).toBe((await state(ari)).player.id);

	await chooseEntry(second, 'Leave table');
	await expect(second.getByLabel('Your name')).toBeVisible();
	expect((await state(ari)).inSession).toBe(true);
	expect((await state(host)).players.map((p) => [p.name, p.connected])).toEqual([['Ari', true], ['Bo', true]]);
	await drawStroke(host, [[450, 350], [550, 400]]);
	await expect.poll(async () => (await elements(ari)).length).toBe(1);
});

/** Whether the element `id` is inside this page's board, on screen. */
const onScreen = (page, id) =>
	inApp(
		page,
		({ ed }, elementId) => {
			const box = ed.image.lookupElement(elementId)?.getBBox();
			if (!box) return false;
			const [a, b] = [ed.viewport.canvasToScreen(box.topLeft), ed.viewport.canvasToScreen(box.bottomRight)];
			const { width, height } = ed.getRootElement().getBoundingClientRect();
			return a.x >= 0 && a.y >= 0 && b.x <= width && b.y <= height;
		},
		id
	);

test('a seat opens with the board fitted to its window, and Fit to window brings it back after a pan (M27)', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	// A map far to the right of where a phone looks
	const src = await putTestPicture(host, PNG_1PX);
	expect((await rawPost(host, placeImage('far-map', src, 2400, 1200, 5, 600, 400))).ok).toBe(true);
	const ari = await participant('ari', { viewport: { width: 375, height: 812 } });
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await expect.poll(() => onScreen(ari, 'far-map')).toBe(true);
	// Panned away, one press shows it whole again
	await inApp(ari, ({ ed }) => {
		const Mat33 = ed.viewport.transform.constructor;
		ed.viewport.resetTransform(new Mat33(1, 0, -5000, 0, 1, -5000, 0, 0, 1));
		ed.queueRerender();
	});
	expect(await onScreen(ari, 'far-map')).toBe(false);
	await ari.getByRole('button', { name: 'Fit to window' }).click();
	await expect.poll(() => onScreen(ari, 'far-map')).toBe(true);
});
