import fs from 'node:fs/promises';
import { test, expect } from '../helpers/fixtures.js';
import {
	createSession,
	drag,
	drawStroke,
	elements,
	inApp,
	joinSession,
	placeToken,
	state,
	toasts,
	tokenInfo
} from '../helpers/portal.js';
import { fogSelector, selectionBodySelector } from '../helpers/selectors.js';

/** A host and two players in one session. */
async function table(participant, app, viewport) {
	const host = await participant('host', viewport && { viewport });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const bo = await participant('bo');
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');
	return { host, ari, bo, id };
}

/** The fog operations this page holds. */
const fogList = (page) => inApp(page, ({ m, g }) => g(m.fog));

/** Alpha of the fog layer (0 to 255) where this page shows the canvas point (x, y); -1 when that is off the layer. */
const alphaAt = (page, x, y) =>
	inApp(
		page,
		({ ed }, [x, y]) => {
			const layer = document.querySelector('.dc-fog-overlay');
			const at = ed.viewport.canvasToScreen({ x, y });
			const dpr = window.devicePixelRatio;
			const px = Math.round(at.x * dpr);
			const py = Math.round(at.y * dpr);
			if (px < 0 || py < 0 || px >= layer.width || py >= layer.height) return -1;
			return layer.getContext('2d').getImageData(px, py, 1, 1).data[3];
		},
		[x, y]
	);

/** Alpha of js-draw's own canvas, the map, where this page shows the canvas point (x, y). */
const mapAlphaAt = (page, x, y) =>
	inApp(
		page,
		({ ed }, [x, y]) => {
			const map = document.querySelector('canvas.dryInkCanvas');
			const at = ed.viewport.canvasToScreen({ x, y });
			const dpr = map.width / map.clientWidth;
			return map.getContext('2d').getImageData(Math.round(at.x * dpr), Math.round(at.y * dpr), 1, 1).data[3];
		},
		[x, y]
	);

/** Where this page shows the canvas point (x, y), in page coordinates. */
const screenOf = (page, [x, y]) =>
	inApp(
		page,
		({ ed }, [x, y]) => {
			const at = ed.viewport.canvasToScreen({ x, y });
			const box = document.querySelector('.dc-fog-overlay').getBoundingClientRect();
			return [box.x + at.x, box.y + at.y];
		},
		[x, y]
	);

/** Drag through canvas points, as the host's mouse does. */
async function dragOver(page, points) {
	await drag(page, await Promise.all(points.map((p) => screenOf(page, p))));
}

/** Apply a change of view to this page's own viewport: what a pan, a zoom or a turn of the hand tool does. */
const changeView = (page, step) =>
	inApp(
		page,
		({ ed }, step) => {
			const Mat = ed.viewport.transform.constructor;
			const center = ed.viewport.visibleRect.center;
			const matrix =
				step.kind === 'pan'
					? Mat.translation({ x: step.x, y: step.y })
					: step.kind === 'zoom'
						? Mat.scaling2D(step.factor, center)
						: Mat.zRotation(step.angle, center);
			ed.dispatchNoAnnounce(ed.viewport.constructor.transformBy(matrix));
		},
		step
	);

/** The toolbar button: its role is `button` until the tool is chosen and `switch` after, so it is found by its widget. */
const fogButton = (host) => host.locator('.toolbar-internalWidgetId--FogMenu .toolbar-button');

/** The fog menu opens over the map, and the next press anywhere closes it without reaching the map: tests close it before they paint. */
const menu = (host) => host.locator('.fog-menu');
async function openFog(host) {
	if (!(await menu(host).isVisible())) await fogButton(host).click();
	await expect(menu(host)).toBeVisible();
}
async function closeFog(host) {
	// While it is open a layer over the page catches the next press, which closes it.
	if (await menu(host).isVisible()) await host.locator('.toolbar-edgemenu-container').click({ position: { x: 5, y: 5 } });
	await expect(menu(host)).toBeHidden();
}
/** Press one of the menu's buttons; the menu closes by itself. */
async function fogAction(host, name) {
	await openFog(host);
	await host.getByRole('button', { name }).click();
	await expect(menu(host)).toBeHidden();
}
/** Choose the brush: 'Hide' or 'Reveal'. */
async function brush(host, mode) {
	await openFog(host);
	await host.getByLabel(mode, { exact: true }).check();
	await closeFog(host);
}

/** Wait for the fog layer to show alpha `expected` at a canvas point. */
const expectAlpha = (page, [x, y], expected) =>
	expect.poll(() => alphaAt(page, x, y), { message: `fog alpha at ${x},${y}` }).toBe(expected);

const MAP = [
	[300, 300],
	[500, 400]
];
/** A straight reveal: two points. In canvas units; with the default brush of 60 it clears 30 either side. */
const REVEAL = [
	[250, 150],
	[450, 150]
];
const INSIDE = [350, 150];
const BESIDE = [350, 230];
const FAR = [700, 500];

test('cover all: players see it opaque over the map, the host through it at half strength', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, MAP);
	await fogAction(host, 'Cover all');

	for (const page of [host, ari, bo]) {
		await expect.poll(() => fogList(page)).toEqual([{ op: 'cover' }]);
		await expectAlpha(page, [400, 350], 255);
		await expectAlpha(page, FAR, 255);
	}
	const opacity = (page) => page.locator(fogSelector).evaluate((e) => getComputedStyle(e).opacity);
	expect(await opacity(ari)).toBe('1');
	expect(await opacity(bo)).toBe('1');
	expect(await opacity(host)).toBe('0.5');
	// It takes no pointer events and is not canvas content: nothing was added to the image.
	expect(await host.locator(fogSelector).evaluate((e) => getComputedStyle(e).pointerEvents)).toBe('none');
	expect((await elements(ari)).map((e) => e.kind)).toEqual(['Stroke']);
});

test('a straight reveal stroke, and a tap, clear the same places for everyone', { tag: '@smoke' }, async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await fogAction(host, 'Cover all');
	await brush(host, 'Reveal');
	await dragOver(host, REVEAL);

	for (const page of [host, ari, bo]) {
		await expect.poll(async () => (await fogList(page)).map((op) => op.op)).toEqual(['cover', 'erase']);
		await expectAlpha(page, INSIDE, 0);
		await expectAlpha(page, REVEAL[0], 0);
		await expectAlpha(page, REVEAL[1], 0);
		await expectAlpha(page, BESIDE, 255);
		await expectAlpha(page, FAR, 255);
	}
	// A tap is one point and still clears a disc of the brush's width.
	await host.mouse.click(...(await screenOf(host, FAR)));
	for (const page of [host, ari, bo]) {
		await expectAlpha(page, FAR, 0);
		await expectAlpha(page, [FAR[0] + 80, FAR[1]], 255);
	}
	// The brush width reaches the hub: a wider stroke clears further out.
	await openFog(host);
	await host.locator('.fog-menu input[type=range]').fill('200');
	await closeFog(host);
	await dragOver(host, [
		[250, 500],
		[450, 500]
	]);
	await expectAlpha(ari, [350, 500 + 90], 0);
	expect((await fogList(ari)).at(-1).width).toBe(200);
});

test('after the view is panned, zoomed and turned the cleared place is still over the same map', async ({
	participant,
	app
}) => {
	const { host, ari } = await table(participant, app);
	// Near the middle of the view, so it stays on screen through the changes below.
	const middle = [550, 350];
	const beside = [550, 430];
	// The map: a stroke through `middle`.
	await drawStroke(host, await Promise.all([[500, 350], [600, 350]].map((p) => screenOf(host, p))));
	await fogAction(host, 'Cover all');
	await brush(host, 'Reveal');
	await dragOver(host, [
		[450, 350],
		[650, 350]
	]);
	await expectAlpha(ari, middle, 0);

	for (const step of [
		{ kind: 'pan', x: 120, y: 40 },
		{ kind: 'zoom', factor: 1.6 },
		{ kind: 'rotate', angle: 0.6 },
		{ kind: 'pan', x: -60, y: -30 },
		{ kind: 'zoom', factor: 0.7 }
	]) {
		for (const page of [host, ari]) await changeView(page, step);
		for (const page of [host, ari]) {
			await expectAlpha(page, middle, 0);
			await expectAlpha(page, beside, 255);
			// The map's own pixel at that place is the stroke, so the clear place is over the same map.
			await expect.poll(() => mapAlphaAt(page, ...middle)).toBeGreaterThan(0);
		}
	}
	const view = await inApp(ari, ({ ed }) => ed.viewport.transform.toArray());
	expect(view).not.toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
});

test('a late joiner and a reloading player see the same fog', async ({ participant, app }) => {
	const { host, ari, id } = await table(participant, app);
	await fogAction(host, 'Cover all');
	await brush(host, 'Reveal');
	await dragOver(host, REVEAL);
	await expect.poll(async () => (await fogList(ari)).length).toBe(2);
	const list = await fogList(host);

	const late = await participant('late');
	await joinSession(late, app.url, id, 'Late');
	await ari.reload();
	await expect.poll(() => inApp(ari, ({ ed }) => !!ed)).toBe(true);
	await host.reload();
	await expect.poll(() => inApp(host, ({ ed }) => !!ed)).toBe(true);
	for (const page of [late, ari, host]) {
		await expect.poll(() => fogList(page)).toEqual(list);
		await expectAlpha(page, INSIDE, 0);
		await expectAlpha(page, BESIDE, 255);
	}
	// The host who came back still controls the fog.
	await fogAction(host, 'Undo fog');
	await expect.poll(() => fogList(late)).toEqual([{ op: 'cover' }]);
});

test('undo and clear reach everyone, and a refusal is shown', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await fogAction(host, 'Undo fog');
	await expect.poll(async () => (await toasts(host)).includes('There is no fog to undo.')).toBe(true);

	await fogAction(host, 'Cover all');
	await brush(host, 'Reveal');
	await dragOver(host, REVEAL);
	for (const page of [host, ari, bo]) await expectAlpha(page, INSIDE, 0);

	await fogAction(host, 'Undo fog');
	for (const page of [host, ari, bo]) {
		await expect.poll(async () => (await fogList(page)).length).toBe(1);
		await expectAlpha(page, INSIDE, 255);
	}
	await fogAction(host, 'Clear fog');
	for (const page of [host, ari, bo]) {
		await expect.poll(() => fogList(page)).toEqual([]);
		await expectAlpha(page, INSIDE, 0);
	}
});

test('Hide fog on the host changes nothing for a player', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await fogAction(host, 'Cover all');
	await expectAlpha(host, FAR, 255);

	await openFog(host);
	await host.getByLabel('Hide fog on my screen').check();
	await expect(host.locator(fogSelector)).toBeHidden();
	await expectAlpha(ari, FAR, 255);
	expect(await fogList(ari)).toEqual([{ op: 'cover' }]);
	await expect(ari.locator(fogSelector)).toBeVisible();

	await host.getByLabel('Hide fog on my screen').uncheck();
	await expect(host.locator(fogSelector)).toBeVisible();
	await expectAlpha(host, FAR, 255);
});

test('a player can select and move their token under fog and beside it, and the host can draw under fog', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await fogAction(host, 'Cover all');
	await expectAlpha(ari, FAR, 255);

	// Under the fog: the player's token is selected and a drag moves it everywhere.
	const { tokenComponentId } = await tokenInfo(ari);
	const place = async () => (await elements(host)).find((e) => e.id === tokenComponentId);
	const before = await place();
	const box = await ari.locator(selectionBodySelector).boundingBox();
	const from = [box.x + box.width / 2, box.y + box.height / 2];
	// The fog is over the token and takes no pointer events: the press goes through to what is under it.
	for (const page of [ari, host]) {
		const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, from);
		expect(hit).not.toContain('dc-fog-overlay');
	}
	await drag(ari, [from, [from[0] + 120, from[1] + 60]]);
	await expect.poll(async () => (await place()).x).toBeGreaterThan(before.x + 60);
	expect((await toasts(ari)).filter((t) => /not accepted/.test(t))).toEqual([]);

	// Beside the fog: reveal around the token, then move it again.
	const at = await inApp(ari, ({ ed, g, m }) => {
		const c = ed.image.lookupElement(g(m.player).tokenComponentId).getBBox().center;
		return [c.x, c.y];
	});
	await brush(host, 'Reveal');
	await dragOver(host, [
		[at[0] - 100, at[1]],
		[at[0] + 100, at[1]]
	]);
	await expectAlpha(ari, at, 0);
	const moved = await place();
	await drag(ari, [from.map((v, i) => v + [120, 60][i]), from.map((v, i) => v + [200, 100][i])]);
	await expect.poll(async () => (await place()).x).toBeGreaterThan(moved.x + 40);

	// The host draws with the pen under the fog and everyone gets the stroke.
	await host.getByRole('button', { name: 'Pen' }).first().click();
	await drawStroke(host, [
		[300, 600],
		[500, 650]
	]);
	await expect.poll(async () => (await elements(bo)).filter((e) => e.kind === 'Stroke').length).toBe(1);
});

test('a stroke longer than the hub takes in one operation goes as several, end to end', async ({
	participant,
	app
}) => {
	const { host, ari } = await table(participant, app);
	await openFog(host);
	// Drive the tool with 5,000 pointer moves, which a mouse drag cannot do in reasonable time.
	await inApp(host, ({ ed }) => {
		const tool = ed.toolController.getPrimaryTools().find((t) => t.description === 'Fog of war brush');
		const at = (x, y) => ({ allPointers: [1], current: { canvasPos: { x, y } } });
		tool.onPointerDown(at(0, 0));
		for (let i = 1; i <= 5000; i++) tool.onPointerMove(at(i * 20, 0));
		tool.onPointerUp(at(100020, 0));
	});
	await expect.poll(async () => (await fogList(ari)).length).toBe(3);
	const ops = await fogList(ari);
	expect(ops.map((op) => op.points.length)).toEqual([2000, 2000, 1004]);
	// Each starts where the last ended: nothing is missing between them.
	expect(ops[1].points[0]).toEqual(ops[0].points.at(-1));
	expect(ops[2].points[0]).toEqual(ops[1].points.at(-1));
});

test('a scene saved with fog brings it back in a new session, and one without fog leaves the fog alone', async ({
	participant,
	app
}, testInfo) => {
	const host = await participant('host');
	const first = await createSession(host, app.url, 'Dana', 'First');
	await fogAction(host, 'Cover all');
	await brush(host, 'Reveal');
	await dragOver(host, REVEAL);
	await expect.poll(async () => (await fogList(host)).length).toBe(2);
	const list = await fogList(host);

	const [download] = await Promise.all([
		host.waitForEvent('download'),
		host.getByRole('button', { name: 'Save scene' }).click()
	]);
	const scenePath = testInfo.outputPath('scene.json');
	await download.saveAs(scenePath);
	expect(JSON.parse(await fs.readFile(scenePath, 'utf8')).fog).toEqual(list);

	await host.getByRole('button', { name: 'End Session' }).click();
	await expect(host.getByLabel('Portal Name')).toBeVisible();
	// The question fades out for a moment, and the page is inert until it is gone
	await expect(host.locator('dialog[open]')).toHaveCount(0);
	await host.getByLabel('Portal Name').fill('Second');
	await host.getByRole('button', { name: 'Create', exact: true }).click();
	await expect.poll(async () => (await state(host)).sessionId).not.toBe(first);
	await expect.poll(() => inApp(host, ({ ed }) => !!ed)).toBe(true);
	expect(await fogList(host)).toEqual([]);

	const load = async (file) => {
		const [chooser] = await Promise.all([
			host.waitForEvent('filechooser'),
			host.getByRole('button', { name: 'Load scene' }).click()
		]);
		await chooser.setFiles(file);
	};
	await load(scenePath);
	await expect.poll(() => fogList(host)).toEqual(list);
	expect((await toasts(host)).some((t) => /Loaded 2 of 2 fog operations/.test(t))).toBe(true);
	const ari = await participant('ari');
	await joinSession(ari, app.url, (await state(host)).sessionId, 'Ari');
	await expectAlpha(ari, FAR, 255);
	await expectAlpha(ari, INSIDE, 0);

	// Loading replaces the session's fog with the file's.
	await fogAction(host, 'Clear fog');
	await fogAction(host, 'Cover all');
	await load(scenePath);
	await expect.poll(() => fogList(ari)).toEqual(list);

	// A file with no fog (the older kind) leaves what is there.
	const old = JSON.parse(await fs.readFile(scenePath, 'utf8'));
	delete old.fog;
	const oldPath = testInfo.outputPath('old.json');
	await fs.writeFile(oldPath, JSON.stringify(old));
	await load(oldPath);
	await expect.poll(async () => (await toasts(host)).filter((t) => /^Loaded 0 items\.$/.test(t)).length).toBe(1);
	expect(await fogList(ari)).toEqual(list);
});

test('at 375 px wide the host reaches every fog control', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app, { width: 375, height: 700 });
	const button = fogButton(host);
	await expect(button).toBeVisible();
	await button.click();
	const inView = async (locator) => {
		await expect(locator).toBeVisible();
		// The menu scrolls where its controls are taller than the room under the toolbar: reach the control
		await locator.scrollIntoViewIfNeeded();
		// The menu slides up into place: wait for it to stop.
		await expect
			.poll(async () => {
				const box = await locator.boundingBox();
				return box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 700;
			})
			.toBe(true);
	};
	for (const name of ['Cover all', 'Undo fog', 'Clear fog']) await inView(host.getByRole('button', { name }));
	// The tiles of the brush choice and the switch: their inputs are the library's hidden controls, so the labels are looked at
	await inView(host.locator('.fog-menu label', { hasText: /^\s*Hide\s*$/ }));
	await inView(host.locator('.fog-menu label', { hasText: /^\s*Reveal\s*$/ }));
	await inView(host.locator('.fog-menu label', { hasText: 'Hide fog on my screen' }));
	await fogAction(host, 'Cover all');
	await expect.poll(async () => (await fogList(ari)).length).toBe(1);
	// The limit is stated where the controls are.
	await expect(host.locator('.fog-menu .help')).toContainText('developer tools can see under the fog');
});

test('a player has no fog tool and the hub refuses their fog events', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await expect(fogButton(ari)).toHaveCount(0);
	expect(await inApp(ari, ({ ed }) => ed.toolController.getPrimaryTools().some((t) => t.description === 'Fog of war brush'))).toBe(false);
	const answers = await inApp(ari, async ({ m }) => [
		await m.socket.emitWithAck('fogAdd', { op: 'cover' }),
		await m.socket.emitWithAck('fogUndo'),
		await m.socket.emitWithAck('fogClear')
	]);
	expect(answers.map((a) => a.ok)).toEqual([false, false, false]);
	expect(await fogList(host)).toEqual([]);
});

test('a scene load gives a connected player the fog of the file before the first map element', async ({
	participant,
	app
}, testInfo) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Prep');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(() => inApp(ari, ({ ed }) => !!ed)).toBe(true);
	// Enough map, padded, that it goes to the hub in several commands.
	const pad = 'x'.repeat(60000);
	const strokes = Array.from({ length: 12 }, (_, i) => ({
		name: 'stroke',
		zIndex: 1,
		id: `s${i}`,
		loadSaveData: { pad: [pad] },
		data: [{ style: { fill: '#000000ff', stroke: { color: '#000000ff', width: 40 } }, path: `M${300 + i},300l120,40` }]
	}));
	const fog = [{ op: 'cover' }, { op: 'erase', width: 60, points: [[100, 100], [300, 100]] }];
	const file = testInfo.outputPath('prep.json');
	await fs.writeFile(file, JSON.stringify({ format: 'dimm-city-scene', version: 1, name: 'Prep', elements: strokes, fog }));
	await inApp(ari, ({ m }) => {
		window.__order = [];
		m.socket.onAny((event, arg) => {
			if (event === 'newCommand') window.__order.push('map');
			if (event === 'fogChanged') window.__order.push('fog ' + arg.type);
		});
	});
	const [chooser] = await Promise.all([
		host.waitForEvent('filechooser'),
		host.getByRole('button', { name: 'Load scene' }).click()
	]);
	await chooser.setFiles(file);
	await expect.poll(async () => (await elements(ari)).length, { timeout: 60_000 }).toBe(12);
	const order = await ari.evaluate(() => window.__order);
	expect(order.filter((e) => e === 'map').length).toBeGreaterThan(0);
	expect(order.slice(0, 2)).toEqual(['fog clear', 'fog add']);
	expect(order.indexOf('map')).toBeGreaterThan(order.lastIndexOf('fog add'));
	expect(await fogList(ari)).toEqual(fog);
});

test('a fog change whose answer is lost to a dropped connection is reported as lost, not refused', async ({ participant, app }, testInfo) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Drop');
	const fog = [{ op: 'cover' }, { op: 'erase', width: 60, points: [[100, 100], [300, 100]] }];
	const file = testInfo.outputPath('drop.json');
	await fs.writeFile(file, JSON.stringify({ format: 'dimm-city-scene', version: 1, name: 'x', elements: [], fog }));
	// Close the transport right after the first fog operation has been handed to it.
	await inApp(host, ({ m }) => {
		const s = m.socket;
		const send = s.emitWithAck.bind(s);
		let armed = true;
		s.emitWithAck = (event, ...args) => {
			const answer = send(event, ...args);
			if (event === 'fogAdd' && armed) {
				armed = false;
				setTimeout(() => s.io.engine.close(), 0);
			}
			return answer;
		};
	});
	const before = (await toasts(host)).length;
	const [chooser] = await Promise.all([
		host.waitForEvent('filechooser'),
		host.getByRole('button', { name: 'Load scene' }).click()
	]);
	await chooser.setFiles(file);
	await expect.poll(async () => (await toasts(host)).slice(before).some((t) => /fog operation/.test(t)), { timeout: 30_000 }).toBe(true);
	const toast = (await toasts(host)).slice(before).find((t) => /fog operation/.test(t));
	expect(toast).toMatch(/may not have reached the hub/);
	expect(toast).not.toMatch(/hub said|refused|socket has been disconnected/i);
});

test('with the fog covering everything no corner of the view is ever left clear, through jumps of pan, zoom and rotation', async ({
	participant,
	app
}) => {
	const { host, ari } = await table(participant, app);
	await fogAction(host, 'Cover all');
	await expectAlpha(ari, [10, 10], 255);
	// Each step is followed by two animation frames, then the four corners and the middle are read, all in one go.
	const exposed = await inApp(ari, async ({ ed }) => {
		const Mat = ed.viewport.transform.constructor;
		const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const layer = document.querySelector('.dc-fog-overlay');
		const clear = [];
		const read = (label) => {
			const { width: w, height: h } = layer;
			for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [w >> 1, h >> 1]]) {
				if (layer.getContext('2d').getImageData(x, y, 1, 1).data[3] !== 255) clear.push(`${label} at ${x},${y}`);
			}
		};
		const center = ed.viewport.visibleRect.center;
		const steps = [
			['pan 300', Mat.translation({ x: 300, y: 0 })],
			['pan 2000', Mat.translation({ x: 2000, y: -900 })],
			['zoom 3', Mat.scaling2D(3, center)],
			['zoom .2', Mat.scaling2D(0.2, center)],
			['turn', Mat.zRotation(0.8, center)],
			['pan back', Mat.translation({ x: -5000, y: 3000 })]
		];
		for (const [label, matrix] of steps) {
			ed.dispatchNoAnnounce(ed.viewport.constructor.transformBy(matrix));
			await frame();
			read(label);
		}
		return clear;
	});
	expect(exposed).toEqual([]);
});

test('on a screen with twice the pixels a revealed point is clear and the one beside it fogged', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Dense');
	const ari = await participant('ari', { deviceScaleFactor: 2 });
	await joinSession(ari, app.url, id, 'Ari');
	expect(await ari.evaluate(() => devicePixelRatio)).toBe(2);
	await fogAction(host, 'Cover all');
	await brush(host, 'Reveal');
	await dragOver(host, REVEAL);
	await expectAlpha(ari, INSIDE, 0);
	await expectAlpha(ari, REVEAL[1], 0);
	await expectAlpha(ari, BESIDE, 255);
	await expectAlpha(ari, [REVEAL[1][0] + 60, REVEAL[1][1]], 255);
});

test('when the window grows the fog layer has the new size in the same frame as the canvas', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await fogAction(host, 'Cover all');
	await expectAlpha(ari, [10, 10], 255);
	// An observer made after the layer's own is told after it, in the same frame: the layer must be sized by then.
	await ari.evaluate(() => {
		window.__sizes = [];
		const canvas = document.querySelector('canvas.dryInkCanvas');
		const layer = document.querySelector('.dc-fog-overlay');
		new ResizeObserver(() => {
			window.__sizes.push([canvas.clientWidth, canvas.clientHeight, parseFloat(layer.style.width), parseFloat(layer.style.height)]);
		}).observe(canvas);
	});
	for (const [width, height] of [[1250, 820], [1400, 900]]) {
		await ari.setViewportSize({ width, height });
		await expect.poll(() => ari.evaluate(() => window.__sizes.length)).toBeGreaterThan(0);
		const sizes = await ari.evaluate(() => window.__sizes.splice(0));
		for (const [w, h, layerW, layerH] of sizes) expect([layerW, layerH]).toEqual([w, h]);
	}
});

test('a player who reconnects after missing two fog changes shows both', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await fogAction(host, 'Cover all');
	await expect.poll(() => fogList(ari)).toEqual([{ op: 'cover' }]);
	await expectAlpha(ari, [200, 200], 255);

	await ari.context().setOffline(true);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await brush(host, 'Reveal');
	await dragOver(host, [[200, 200], [201, 200]]);
	await dragOver(host, [[400, 200], [401, 200]]);
	await expect.poll(async () => (await fogList(host)).length).toBe(3);
	await ari.context().setOffline(false);

	await expect.poll(async () => (await fogList(ari)).length, { timeout: 30_000 }).toBe(3);
	await expectAlpha(ari, [200, 200], 0);
	await expectAlpha(ari, [400, 200], 0);
	await expectAlpha(ari, [300, 300], 255);
});
