import fs from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import {
	createIn,
	createSession,
	drawStroke,
	elements,
	expectSameCanvas,
	inApp,
	joinSession,
	state,
	toasts, invited } from '../helpers/portal.js';

test('create and join: names, no password, address bar', { tag: '@smoke' }, async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const h = await state(host);
	expect(h.isHost).toBe(true);
	expect(h.host.name).toBe('Dana');
	expect(h.sessionName).toBe('Friday Game');
	expect(h.url).toBe(`/?mode=join&session=${id}`);

	const form = await participant('form');
	await form.goto(app.url);
	await expect(form.getByLabel('Table name')).toBeVisible();
	await expect(form.locator('input[type=password]')).toHaveCount(0);

	// No password in join mode either.
	await form.goto(`${app.url}/?mode=join&session=${id}`);
	await expect.poll(() => invited(form)).toBe(id);
	await expect(form.locator('input[type=password]')).toHaveCount(0);
});

test('the roster is the same on every client and the player is the hub’s seat', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const bo = await participant('bo');
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');

	for (const page of [host, ari, bo]) {
		await expect
			.poll(async () => {
				const s = await state(page);
				return [s.host, ...s.players].map((p) => p.name).sort();
			})
			.toEqual(['Ari', 'Bo', 'Dana']);
	}
	const mine = (await state(ari)).player;
	expect(mine.name).toBe('Ari');
	expect(mine.id).toBeTruthy();
});

test('the host reloads and keeps the seat and the canvas', { tag: '@smoke' }, async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await drawStroke(host, [
		[450, 250],
		[550, 300]
	]);
	const before = await elements(host);

	await host.reload();
	await expect.poll(async () => (await state(host)).isHost).toBe(true);
	expect((await state(host)).sessionId).toBe(id);
	await expect.poll(async () => await elements(host)).toEqual(before);
	await expect(host.getByRole('button', { name: 'End session' })).toBeVisible();
});

test('save a scene, end the session, load it into a new one', async ({ participant, app }, testInfo) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await drawStroke(host, [
		[450, 250],
		[550, 300]
	]);
	await drawStroke(host, [
		[600, 400],
		[700, 450]
	]);
	const strokes = (await elements(host)).filter((e) => e.kind.includes('Stroke'));
	expect(strokes).toHaveLength(2);

	const [download] = await Promise.all([
		host.waitForEvent('download'),
		host.getByRole('button', { name: 'Save scene' }).click()
	]);
	const scenePath = testInfo.outputPath('scene.json');
	await download.saveAs(scenePath);

	await host.getByRole('button', { name: 'End session' }).click();
	await expect(host.getByLabel('Table name')).toBeVisible();
	await expect(ari.getByLabel('Your name')).toBeVisible();
	expect((await state(ari)).credentials).toEqual([]);
	expect((await state(ari)).url).toBe('/');

	await createIn(host, 'Dana', 'Second Game');
	const second = (await state(host)).sessionId;
	expect(second).not.toBe(id);
	expect(await elements(host)).toEqual([]);

	const [chooser] = await Promise.all([
		host.waitForEvent('filechooser'),
		host.getByRole('button', { name: 'Load scene' }).click()
	]);
	await chooser.setFiles(scenePath);
	await expect.poll(async () => (await elements(host)).filter((e) => e.kind.includes('Stroke')).length).toBe(2);

	const bo = await participant('bo');
	await joinSession(bo, app.url, second, 'Bo');
	// The two strokes and Bo's token, placed on the loaded scene (M16)
	await expectSameCanvas([host, bo], 3);
	// A loaded scene gets new element ids, so compare positions.
	const places = (list) =>
		list
			.filter((e) => e.kind.includes('Stroke'))
			.map(({ x, y, w, h }) => [x, y, w, h])
			.sort((a, b) => a[0] - b[0]);
	expect(places(await elements(bo))).toEqual(places(strokes));
});

test('a loaded scene is shown whole on the host\'s window, wherever the view was (M27)', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Old scene');
	await inApp(host, ({ ed }) => {
		const Mat33 = ed.viewport.transform.constructor;
		ed.viewport.resetTransform(new Mat33(1, 0, -5000, 0, 1, -5000, 0, 0, 1));
		ed.queueRerender();
	});
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), host.getByRole('button', { name: 'Load scene' }).click()]);
	await chooser.setFiles(path.join(import.meta.dirname, '..', 'assets', 'scene-js-draw-1.23.1.dcscene.json'));
	await expect.poll(async () => (await elements(host)).length).toBe(3);
	await expect
		.poll(() =>
			inApp(host, ({ ed }) => {
				const { width, height } = ed.getRootElement().getBoundingClientRect();
				return ed.image.getAllElements().filter((c) => !c.isBackground()).every((c) => {
					const box = c.getBBox();
					const [a, b] = [ed.viewport.canvasToScreen(box.topLeft), ed.viewport.canvasToScreen(box.bottomRight)];
					return a.x >= 0 && a.y >= 0 && b.x <= width && b.y <= height;
				});
			})
		)
		.toBe(true);
});

test('a scene file saved by js-draw 1.23.1 still loads: stroke, text and image reach everyone', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Old scene');
	const [chooser] = await Promise.all([
		host.waitForEvent('filechooser'),
		host.getByRole('button', { name: 'Load scene' }).click()
	]);
	await chooser.setFiles(path.join(import.meta.dirname, '..', 'assets', 'scene-js-draw-1.23.1.dcscene.json'));
	await expect.poll(async () => (await elements(host)).length).toBe(3);
	expect((await toasts(host)).some((t) => /Loaded 3 items/.test(t))).toBe(true);

	const bo = await participant('bo');
	await joinSession(bo, app.url, (await state(host)).sessionId, 'Bo');
	// The file's three and Bo's token, placed on the loaded scene (M16), which the rest leaves out
	await expectSameCanvas([host, bo], 4);
	const token = (await state(bo)).player.tokenComponentId;
	const seen = (await elements(bo)).filter((e) => e.id !== token);
	expect(seen.map((e) => e.kind).sort()).toEqual(['ImageComponent', 'Stroke', 'TextComponent']);
	const of = (kind) => seen.find((e) => e.kind === kind);
	expect(of('Stroke')).toMatchObject({ x: 448, y: 199 });
	expect(of('ImageComponent')).toMatchObject({ x: 100, y: 100, w: 40, h: 30 });
	expect(of('TextComponent').w).toBeGreaterThan(0);
	// Everything the file holds, as the others serialize it: the text and its style (size, font, colour),
	// the image's pixels and the stroke's path. Ids and z-indexes are new on load; the order is kept.
	const saved = JSON.parse(await fs.readFile(path.join(import.meta.dirname, '..', 'assets', 'scene-js-draw-1.23.1.dcscene.json'), 'utf8'));
	expect(saved.elements.map((e) => e.name)).toEqual(['stroke', 'text', 'image-component']);
	expect(saved.elements[1].data.style).toEqual({ size: 32, fontFamily: 'sans-serif', renderingStyle: { fill: '#803380' } });
	for (const page of [host, bo]) {
		const arrived = await inApp(
			page,
			({ ed }, tokenId) =>
				ed.image
					.getAllElements()
					.filter((e) => e.getId() !== tokenId)
					.map((e) => e.serialize())
					.sort((a, b) => a.zIndex - b.zIndex),
			token
		);
		expect(arrived.map((e) => e.name)).toEqual(saved.elements.map((e) => e.name));
		// A picture of an old scene file is put as a file of the table when it is loaded, and the board names the file.
		arrived.forEach((e, i) => {
			const wanted = saved.elements[i].data;
			expect(e.data).toEqual(e.name === 'image-component' ? { ...wanted, src: expect.stringMatching(/^file:[A-Za-z0-9_-]+$/) } : wanted);
		});
	}
});
