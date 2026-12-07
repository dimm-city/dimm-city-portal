import { test, expect } from './helpers/fixtures.js';
import {
	createIn,
	createSession,
	drawStroke,
	elements,
	expectSameCanvas,
	joinSession,
	state
} from './helpers/portal.js';

test('create and join: names, no password, address bar', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const h = await state(host);
	expect(h.isHost).toBe(true);
	expect(h.host.name).toBe('Dana');
	expect(h.sessionName).toBe('Friday Game');
	expect(h.url).toBe(`/?mode=join&session=${id}`);

	const form = await participant('form');
	await form.goto(app.url);
	await expect(form.getByLabel('Portal Name')).toBeVisible();
	await expect(form.locator('input[type=password]')).toHaveCount(0);

	// No password in join mode either.
	await form.goto(`${app.url}/?mode=join&session=${id}`);
	await expect(form.getByLabel('Portal ID')).toHaveValue(id);
	await expect(form.locator('input[type=password]')).toHaveCount(0);
});

test('the roster is the same on every client and local profile fields survive joining', async ({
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
	expect(mine.token).toBeTruthy();
	expect(mine.characters).toBeTruthy();
	expect(mine.diceThemeConfig).toBeTruthy();
	expect(mine.name).toBe('Ari');
	expect(mine.id).toBeTruthy();
});

test('the host reloads and keeps the seat and the canvas', async ({ participant, app }) => {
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
	await expectSameCanvas([host]);
	await expect.poll(async () => await elements(host)).toEqual(before);
	await expect(host.getByRole('button', { name: 'End Session' })).toBeVisible();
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

	await host.getByRole('button', { name: 'End Session' }).click();
	await expect(host.getByLabel('Portal Name')).toBeVisible();
	await expect(ari.getByLabel('Your Name')).toBeVisible();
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
	await expectSameCanvas([host, bo], 2);
	// A loaded scene gets new element ids, so compare positions.
	const places = (list) =>
		list
			.filter((e) => e.kind.includes('Stroke'))
			.map(({ x, y, w, h }) => [x, y, w, h])
			.sort((a, b) => a[0] - b[0]);
	expect(places(await elements(bo))).toEqual(places(strokes));
});
