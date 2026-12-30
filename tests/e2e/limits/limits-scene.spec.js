import fs from 'node:fs/promises';
import { test, expect } from '../helpers/fixtures.js';
import { createSession, elementsOfKind, inApp, joinSession, toasts, inScenes } from '../helpers/portal.js';

// The scene's strokes: each player's own token is placed on the scene too (M16).
const strokesOf = async (page) => (await elementsOfKind(page, 'Stroke')).length;

// The default limits, as the real servers have them: normal use never meets one.
test('a scene of 500 elements and 1,000 fog operations loads in full, for the host and a player', async ({
	participant,
	app
}, testInfo) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Big map');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const strokes = Array.from({ length: 500 }, (_, i) => ({
		name: 'stroke',
		zIndex: 1,
		id: `s${i}`,
		loadSaveData: {},
		data: [{ style: { fill: '#000000ff', stroke: { color: '#000000ff', width: 4 } }, path: `M${(i % 25) * 40},${Math.floor(i / 25) * 40}l20,10` }]
	}));
	const fog = [{ op: 'cover' }, ...Array.from({ length: 999 }, (_, i) => ({ op: i % 2 ? 'erase' : 'paint', width: 30, points: [[i, 5], [i + 20, 25]] }))];
	const file = testInfo.outputPath('big.json');
	await fs.writeFile(file, JSON.stringify({ format: 'dimm-city-scene', version: 1, name: 'Big map', elements: strokes, fog }));
	const load = async () => {
		const [chooser] = await Promise.all([
			host.waitForEvent('filechooser'),
			inScenes(host, 'Open a scene file')
		]);
		await chooser.setFiles(file);
	};
	const fogList = (page) => inApp(page, ({ m, g }) => g(m.fog));
	const scenes = () => inApp(host, ({ m, g }) => g(m.scenes).map((s) => s.name));
	await load();
	await expect.poll(async () => await strokesOf(ari), { timeout: 60_000 }).toBe(500);
	await expect.poll(async () => (await fogList(ari)).length).toBe(1000);
	expect(await fogList(ari)).toEqual(fog);
	expect(await scenes()).toEqual(['Big map']);
	// The host picked the wrong scene, or opens it again at once: two in a row are normal use. The second is a scene of its own.
	await load();
	await expect.poll(scenes).toEqual(['Big map', 'Big map 2']);
	await expect.poll(async () => await strokesOf(host), { timeout: 60_000 }).toBe(500);
	await host.getByRole('button', { name: 'Show to players' }).click();
	await expect(ari.getByText('The host moved the table to another scene.')).toBeVisible();
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.canvasCurrent))).toBe(true);
	await expect.poll(async () => await strokesOf(ari), { timeout: 60_000 }).toBe(500);
	await expect.poll(() => fogList(ari)).toEqual(fog);
	expect((await toasts(host)).filter((t) => /too many/i.test(t))).toEqual([]);
	const late = await participant('late');
	await joinSession(late, app.url, id, 'Cy');
	await expect.poll(async () => await strokesOf(late), { timeout: 30_000 }).toBe(500);
	expect(await toasts(late)).toEqual([]);
});
