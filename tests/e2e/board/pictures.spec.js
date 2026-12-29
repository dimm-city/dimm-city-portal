import { readFile } from 'node:fs/promises';
import { test, expect } from '../helpers/fixtures.js';
import {
	PNG_1PX,
	createSession,
	hubLog,
	inApp,
	inScenes,
	joinWithoutToken,
	placeImage,
	putTestPicture,
	rawPost,
	toasts
} from '../helpers/portal.js';

// Pictures are files of the table (docs/spec.md, "Pictures"): what the host puts on the board as a picture of its own (js-draw's
// Insert image, a paste) is put as a file first and made to fit; a picture a seat could not read is asked for again when the seat
// comes back; a saved scene says which pictures it could not write into the file.

/** The `src` and the address of the picture an image element of this page draws. @param {import('@playwright/test').Page} page @param {string} id */
const picture = (page, id) =>
	inApp(
		page,
		({ ed }, elementId) => {
			const c = ed?.image.lookupElement(elementId);
			return c ? { src: c.image.base64Url, drawn: c.image.image.src.startsWith('blob:') } : null;
		},
		id
	);

/** Make this page's reads of files fail (as when the hub does not answer) until `readsWork`. @param {import('@playwright/test').Page} page */
const failReads = (page) =>
	inApp(page, ({ m }) => {
		window.__failReads = true;
		const own = m.socket.emitWithAck.bind(m.socket);
		m.socket.emitWithAck = (event, ...args) =>
			event === 'fileGet' && window.__failReads
				? Promise.resolve({ ok: false, error: 'No such file.' })
				: own(event, ...args);
	});
const readsWork = (page) => page.evaluate(() => (window.__failReads = false));

test('a picture the host puts on the board as its own (Insert image, a paste) is made to fit, put as a file and named by it', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Pictures');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');

	// What js-draw's Insert image does: an image component of the picture as a data URL, added to the canvas. This one is a
	// photograph-like noise of 1600 pixels a side, several megabytes as a PNG.
	const added = await inApp(host, async ({ ed }) => {
		const { SafeImageComponent } = await import('/src/lib/components/editor/SafeImageComponent.js');
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 1600;
		const context = canvas.getContext('2d');
		const pixels = context.createImageData(1600, 1600);
		for (let i = 0; i < pixels.data.length; i++)
			pixels.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
		context.putImageData(pixels, 0, 0);
		const image = new Image();
		image.src = canvas.toDataURL('image/png');
		await image.decode();
		const identity = ed.viewport.canvasToScreenTransform.constructor.identity;
		const component = await SafeImageComponent.fromImage(image, identity);
		await ed.dispatch(ed.image.addElement(component));
		return { id: component.getId(), size: image.src.length };
	});
	expect(added.size).toBeGreaterThan(4_000_000);
	await expect.poll(async () => (await hubLog(host)).length).toBe(1);
	const [command] = await hubLog(host);
	expect(command.data.data.elemData.data.src).toMatch(/^file:/);
	expect((await picture(host, added.id)).src, 'what a compaction saves names the file too').toBe(
		command.data.data.elemData.data.src
	);
	await expect.poll(async () => (await picture(ari, added.id))?.drawn).toBe(true);
	const size = await inApp(
		ari,
		async ({ ed }, elementId) =>
			(await (await fetch(ed.image.lookupElement(elementId).image.image.src)).blob()).size,
		added.id
	);
	expect(size).toBeLessThanOrEqual(5_000_000);
});

test('a request sent while a picture is being read keeps its own answer, and the picture its time limit', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Pictures');
	const seen = await inApp(
		host,
		async ({ m }, png) => {
			const blob = new Blob([new Uint8Array(png)], { type: 'image/png' });
			let other;
			blob.arrayBuffer = async () => {
				other = new Promise((resolve) => m.socket.emit('commandsSince', 0, (...answer) => resolve(answer)));
				await other;
				return Blob.prototype.arrayBuffer.call(blob);
			};
			const own = m.socket.emitWithAck.bind(m.socket);
			let limit;
			m.socket.emitWithAck = (...args) => {
				limit = m.socket.flags.timeout;
				return own(...args);
			};
			const put = await m.putPicture(blob);
			return { put: put.ok, limited: limit > 0, other: await other };
		},
		PNG_1PX
	);
	expect(seen).toEqual({ put: true, limited: true, other: [{ commands: [], hasMore: false }] });
});

test('a picture this seat could not read is asked for again when it comes back', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Pictures');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await failReads(ari);
	expect(
		(await rawPost(host, placeImage('map', await putTestPicture(host, PNG_1PX), 100, 100))).ok
	).toBe(true);
	await expect.poll(async () => (await picture(ari, 'map'))?.src).toMatch(/^file:/);
	expect((await picture(ari, 'map')).drawn).toBe(false);

	await readsWork(ari);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(async () => (await picture(ari, 'map'))?.drawn).toBe(true);
});

test('a saved scene says how many pictures it could not write into the file', async ({
	participant,
	app
}, testInfo) => {
	const first = await participant('host');
	const id = await createSession(first, app.url, 'Dana', 'Pictures');
	// The host's second tab is shown the picture the first puts on the board (a page is not sent its own commands back).
	const host = await first.context().newPage();
	await host.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => await inApp(host, ({ m, g }) => g(m.isHost))).toBe(true);
	expect(
		(await rawPost(first, placeImage('map', await putTestPicture(first, PNG_1PX), 100, 100))).ok
	).toBe(true);
	await expect.poll(async () => (await picture(host, 'map'))?.drawn).toBe(true);
	await failReads(host);
	await inApp(host, () => {
		// The picture's address is kept for the session: a saved scene reads it again from there, so take that away too.
		const own = window.fetch;
		window.fetch = (url, ...rest) =>
			String(url).startsWith('blob:') ? Promise.reject(new TypeError('gone')) : own(url, ...rest);
	});
	const [download] = await Promise.all([
		host.waitForEvent('download'),
		inScenes(host, 'Save this scene to a file')
	]);
	const path = testInfo.outputPath('scene.json');
	await download.saveAs(path);
	expect(JSON.parse(await readFile(path, 'utf8')).elements).toEqual([]);
	await expect
		.poll(async () => (await toasts(host)).map((t) => t.text ?? t).join('\n'))
		.toMatch(/^Scene saved, but 1 picture is missing from the file\.$/m);
});
