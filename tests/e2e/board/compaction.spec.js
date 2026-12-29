import { writeFileSync } from 'node:fs';
import { io as connectClient } from 'socket.io-client';
import { test, expect } from '../helpers/fixtures.js';
import {
	PNG_1PX,
	createSession,
	drag,
	drawStroke,
	expectSameCanvas,
	inApp,
	inScenes,
	joinWithoutToken,
	placeToken,
	putTestPicture,
	state,
	toasts,
	tokenScreenPoint
} from '../helpers/portal.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';
import { selectionBodySelector } from '../helpers/selectors.js';

// The hub wants a snapshot once it holds more than 20 commands.
test.use({ hubOptions: { ruleSets: [dimmCity], compactAfterCommands: 20 } });

/** Every element in stacking order, with what a late joiner has to get exactly: id, z-index and content. */
const stack = (page) =>
	inApp(page, ({ ed }) =>
		!ed
			? []
			: ed.image
					.getAllElements()
					.filter((e) => !e.isBackground())
					.map((e) => ({ id: e.getId(), z: e.getZIndex(), data: JSON.stringify(e.serialize()) }))
	);

/** What the hub holds: the snapshot it keeps (0 for none) and the commands after it. */
const hubState = (page) =>
	inApp(page, async ({ m }) => {
		const ask = (since) => new Promise((resolve) => m.socket.emit('commandsSince', since, resolve));
		const uptoId = (await ask(0)).snapshot?.uptoId ?? 0;
		let retained = 0;
		for (let since = uptoId; ; ) {
			const page = await ask(since);
			retained += page.commands.length;
			if (!page.hasMore || !page.commands.length) break;
			since = page.commands.at(-1).id;
		}
		return { uptoId, retained };
	});

/** Every page shows the same elements in the same order with the same content. */
async function expectSameStack(pages) {
	await expect
		.poll(async () => {
			const all = await Promise.all(pages.map(stack));
			return all.every((s) => JSON.stringify(s) === JSON.stringify(all[0]));
		})
		.toBe(true);
	const all = await Promise.all(pages.map(stack));
	for (const s of all) expect(s).toEqual(all[0]);
	return all[0];
}

const stroke = (n) => [
	[100 + (n % 10) * 70, 120 + Math.floor(n / 10) * 70],
	[140 + (n % 10) * 70, 160 + Math.floor(n / 10) * 70]
];

/** Nudge a player's token with the mouse. */
async function nudge(page, dx, dy) {
	const [x, y] = await tokenScreenPoint(page);
	await drag(page, [[x, y], [x + dx, y + dy]]);
}

async function table(participant, app) {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const bo = await participant('bo');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await joinWithoutToken(bo, app.url, id, 'Bo');
	return { host, ari, bo, id };
}

test('after a compaction a late joiner and a reloading player have exactly the host\'s canvas', async ({
	participant,
	app
}) => {
	const { host, ari, bo, id } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	for (let n = 0; n < 30; n++) {
		await drawStroke(host, stroke(n));
		if (n % 6 === 3) {
			await nudge(ari, 30, 10);
			await nudge(bo, -20, 25);
		}
	}
	await expectSameStack([host, ari, bo]);

	// The hub dropped what the snapshot covers.
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 20_000 }).toBeGreaterThan(20);
	const { uptoId, retained } = await hubState(host);
	const total = uptoId + retained;
	expect(total).toBeGreaterThanOrEqual(30 + 2 + 4);
	expect(retained).toBeLessThan(total - 15);

	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	await bo.reload();
	await expect.poll(async () => (await state(bo)).inSession).toBe(true);
	const same = await expectSameStack([host, ari, bo, late]);
	expect(same).toHaveLength(32);
	expect(await toasts(late)).toEqual([]);
	expect((await toasts(bo)).filter((t) => /undone/.test(t))).toEqual([]);
});


/**
 * A socket on the host's seat that is not an editor: it numbers its own commands and never takes a
 * snapshot, so it can fill the hub's log without a second canvas that would have to agree.
 */
async function bareHost(app, page) {
	const { sessionId, player } = await state(page);
	const credentials = await page.evaluate((id) => JSON.parse(localStorage.getItem('dc-portal:' + id)), sessionId);
	const socket = connectClient(app.url, {
		path: '/portal-hub',
		forceNew: true,
		transports: ['websocket'],
		auth: { sessionId, playerId: player.id, secret: credentials.secret }
	});
	const { sitting, generation, sceneId } = await new Promise((resolve) => socket.once('sessionJoined', resolve));
	let seq = 0;
	return {
		post: (data) => socket.emitWithAck('postCommand', { data, clientId: 'bare', seq: ++seq, sitting, generation, sceneId }),
		/** `n` strokes, each its own command; ids are `${prefix}-${i}`. */
		async strokes(prefix, n) {
			for (let i = 0; i < n; i++) {
				const ack = await this.post({
					commandType: 'add-element',
					data: { elemData: { name: 'stroke', zIndex: 1000 + i, id: `${prefix}-${i}`, loadSaveData: {}, data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: `M${20 + i * 5},700l5,5` }] } }
				});
				if (!ack.ok) throw new Error(ack.error);
			}
		},
		close: () => socket.close()
	};
}

const textElement = (id, text) => ({
	commandType: 'add-element',
	data: {
		elemData: {
			name: 'text',
			zIndex: 900,
			id,
			loadSaveData: {},
			data: {
				textObjects: [{ text }],
				transform: [1, 0, 300, 0, 1, 300, 0, 0, 1],
				style: { size: 24, fontFamily: 'sans-serif', renderingStyle: { fill: '#ff0000' } }
			}
		}
	}
});

/** A tool by what only it has; `ed.toolController.getPrimaryTools()` is in the order of the number keys. */
const useTool = (page, key) => inApp(page, ({ ed }) => ed.focus()).then(() => page.keyboard.press(key));
const SELECT = '3';
const TEXT = '4';

/** The hub has a snapshot (or still has none) for this long, to tell "not yet" from "never". */
async function staysWithout(page, ms = 2500) {
	const until = Date.now() + ms;
	while (Date.now() < until) {
		expect((await hubState(page)).uptoId).toBe(0);
		await page.waitForTimeout(250);
	}
}

/** Open the text `id` for editing the way a user does. */
async function openText(page, id) {
	await useTool(page, TEXT);
	const [x, y] = await inApp(page, ({ ed }, textId) => {
		const at = ed.viewport.canvasToScreen(ed.image.lookupElement(textId).getBBox().center);
		const box = document.querySelector('.imageEditorContainer canvas.dryInkCanvas').getBoundingClientRect();
		return [Math.round(box.x + at.x), Math.round(box.y + at.y)];
	}, id);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await expect(page.locator('.textEditorOverlay textarea')).toBeFocused(); // js-draw focuses the input a tick after the press
	await page.mouse.up();
	await expect(page.locator('.textEditorOverlay textarea')).toHaveValue('hello there');
	expect((await stack(page)).map((e) => e.id)).not.toContain(id); // off the canvas while it is edited
	return [x, y];
}

test('a compaction that falls due while the host has a text open waits; when the edit ends a late joiner has the text', async ({
	participant,
	app
}) => {
	const { host, ari, id } = await table(participant, app);
	await drawStroke(host, stroke(0));
	const bare = await bareHost(app, host);
	await bare.post(textElement('words', 'hello there'));
	await expect.poll(async () => (await stack(host)).length).toBe(2);
	await openText(host, 'words');

	await bare.strokes('b', 20);
	await expect.poll(async () => (await hubState(host)).retained).toBe(22);
	await expect.poll(() => inApp(host, ({ g, m }) => g(m.snapshotWanted))).toBe(true);
	await staysWithout(host);

	// Escape ends the edit. (In Chromium js-draw's own Escape handling commits the text as a new element.)
	await host.keyboard.press('Escape');
	await expect.poll(async () => (await stack(host)).some((e) => e.data.includes('hello there'))).toBe(true);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(20);

	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	const same = await expectSameStack([host, ari, late]);
	expect(same.filter((e) => e.data.includes('hello there'))).toHaveLength(1);
	bare.close();
});

test('a compaction that falls due while a text is open does not take the text from a host who reloads', async ({
	participant,
	app
}) => {
	const { host, ari, id } = await table(participant, app);
	const bare = await bareHost(app, host);
	await bare.post(textElement('words', 'hello there'));
	await expect.poll(async () => (await stack(host)).length).toBe(1);
	await openText(host, 'words');
	await bare.strokes('b', 21);
	await expect.poll(async () => (await hubState(host)).retained).toBe(22);
	await staysWithout(host);

	// The page goes away with the input open: the text was never changed, so it is still everyone's.
	await host.reload();
	await expect.poll(async () => (await state(host)).isHost).toBe(true);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(20);
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	const same = await expectSameStack([host, ari, late]);
	expect(same.map((e) => e.id)).toContain('words');
	bare.close();
});

test('emptying an existing text removes it for everyone, and a compaction after it keeps them agreeing', async ({
	participant,
	app
}) => {
	const { host, ari, id } = await table(participant, app);
	const bare = await bareHost(app, host);
	await bare.post(textElement('words', 'hello there'));
	await expect.poll(async () => (await stack(host)).length).toBe(1);
	await expect.poll(async () => (await stack(ari)).length).toBe(1);
	await openText(host, 'words');
	await host.keyboard.press('Control+a');
	await host.keyboard.press('Delete');
	// Leave the input by clicking the canvas with another tool: js-draw ends the edit with nothing in it.
	await useTool(host, SELECT);
	await expect.poll(async () => (await stack(host)).length).toBe(0);
	// Everybody else has it gone too, and the hub was told.
	await expect.poll(async () => (await stack(ari)).length, { timeout: 10_000 }).toBe(0);
	await bare.strokes('b', 21);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(20);
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	const same = await expectSameStack([host, ari, late]);
	expect(same).toHaveLength(21);
	expect(same.map((e) => e.id)).not.toContain('words');
	bare.close();
});

test('a compaction that falls due while the host drags a selection waits for the pointer to be released', async ({
	participant,
	app
}) => {
	const { host, ari, id } = await table(participant, app);
	await drawStroke(host, stroke(0));
	await drawStroke(host, stroke(1));
	const bare = await bareHost(app, host);

	// Select both strokes with a band, then press on the selection and move it, and keep the pointer down.
	await useTool(host, SELECT);
	await host.mouse.move(60, 90);
	await host.mouse.down();
	await host.mouse.move(400, 300, { steps: 6 });
	await host.mouse.up();
	const body = host.locator(selectionBodySelector);
	await expect(body).toBeVisible();
	const box = await body.boundingBox();
	await host.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await host.mouse.down();
	await host.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 90, { steps: 8 });
	// What is selected is off the canvas for the length of the drag.
	expect((await stack(host)).map((e) => e.id)).toHaveLength(0);

	await bare.strokes('b', 20);
	await expect.poll(async () => (await hubState(host)).retained).toBe(22);
	await staysWithout(host);

	await host.mouse.up();
	await expect.poll(async () => (await stack(host)).length).toBe(22);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(20);
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	const same = await expectSameStack([host, ari, late]);
	expect(same).toHaveLength(22);
	bare.close();
});


test('the host undoes strokes drawn before a compaction, and a second compaction follows: everyone keeps agreeing', async ({
	participant,
	app
}) => {
	const { host, ari, bo, id } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	for (let n = 0; n < 30; n++) await drawStroke(host, stroke(n));
	await expectSameStack([host, ari, bo]);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 20_000 }).toBeGreaterThan(20);
	const first = (await hubState(host)).uptoId;
	// The first strokes are in the snapshot now (the strokes are commands 3 onward).
	const inSnapshot = (await stack(host)).filter((e) => e.data.includes('"stroke"')).slice(0, 10).map((e) => e.id);

	// Undo all of them, newest first, as a user would: the host's undo history is its 30 strokes.
	await inApp(host, ({ ed }) => ed.focus());
	for (let n = 0; n < 30; n++) await host.keyboard.press('Control+z');
	await expect.poll(async () => (await stack(host)).length).toBe(2);
	const same = await expectSameStack([host, ari, bo]);
	expect(same.map((e) => e.id)).not.toEqual(expect.arrayContaining(inSnapshot));
	expect(same).toHaveLength(2); // the two tokens

	// The thirty undos are thirty more commands: a second compaction.
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 20_000 }).toBeGreaterThan(first);
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	expect(await expectSameStack([host, ari, bo, late])).toHaveLength(2);
	// ...and redo brings them back for everyone, ids and all.
	for (let n = 0; n < 30; n++) await host.keyboard.press('Control+Shift+z');
	await expect.poll(async () => (await stack(host)).length).toBe(32);
	expect(await expectSameStack([host, ari, bo, late])).toHaveLength(32);
	expect((await toasts(host)).filter((t) => !/ joined\.$/.test(t))).toEqual([]); // only the joins are told
});

test('a player who was offline across a compaction comes back, is rebuilt and matches', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	for (let n = 0; n < 3; n++) await drawStroke(host, stroke(n));
	await expectSameStack([host, ari, bo]);
	const connectedOf = async (page, name) => (await state(page)).players.find((p) => p.name === name)?.connected;

	for (const page of [ari, bo]) await inApp(page, ({ ed }) => (ed.__marker = 'same editor'));
	await ari.context().setOffline(true);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(() => connectedOf(host, 'Ari')).toBe(false);
	for (let n = 3; n < 28; n++) await drawStroke(host, stroke(n));
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 20_000 }).toBeGreaterThan(20);
	// Bo, who stayed, has just the same.
	await expectSameStack([host, bo]);

	await ari.context().setOffline(false);
	await expect.poll(() => connectedOf(host, 'Ari'), { timeout: 20_000 }).toBe(true);
	await expectSameStack([host, ari, bo]);
	// Ari's board was built again from the snapshot, which is nothing to tell them; Bo's was not
	expect(await inApp(ari, ({ ed }) => ed.__marker ?? null)).toBeNull();
	expect(await inApp(bo, ({ ed }) => ed.__marker ?? null)).toBe('same editor');
	expect(await stack(ari)).toHaveLength(29);
	// The seat still works: Ari moves their token and everyone sees it.
	await nudge(ari, 40, 20);
	await expectSameStack([host, ari, bo]);
});

/** On the hub: hold every `postCommand` of this player back for `ms` before it is handled. Switch it off with `.ms = 0`. */
function delayPosts(app, playerId, ms) {
	const delay = { ms };
	const install = (socket) =>
		socket.use((packet, next) => {
			if (packet[0] !== 'postCommand' || socket.data.playerId !== playerId || !delay.ms) return next();
			setTimeout(next, delay.ms);
		});
	app.hub.io.of('/').sockets.forEach(install);
	app.hub.io.on('connection', install);
	return delay;
}

test('a compaction that falls due while a scene loads in several groups waits for the whole load; a late joiner has every element', async ({
	participant,
	app
}, testInfo) => {
	const { host, ari, id } = await table(participant, app);
	// Drawn and wiped away again: 20 commands, and an empty board, which is what a scene file is opened on
	const bare = await bareHost(app, host);
	await bare.strokes('b', 10);
	for (const elem of await inApp(host, ({ ed }) => ed.image.getAllElements().map((e) => e.serialize())))
		expect((await bare.post({ commandType: 'erase', data: [elem] })).ok).toBe(true);
	await expect.poll(async () => (await stack(host)).length).toBe(0);
	await expect.poll(async () => (await hubState(host)).retained).toBe(20);

	// Three elements of about 160 KB each: every one is its own group on the way to the hub.
	const big = (n) => ({
		name: 'stroke',
		zIndex: n,
		id: `scene-${n}`,
		loadSaveData: {},
		data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: `M${n * 50},0${'l1,1'.repeat(40000)}` }]
	});
	const file = testInfo.outputPath('scene.json');
	writeFileSync(file, JSON.stringify({ format: 'dimm-city-scene', version: 1, name: 'x', elements: [big(1), big(2), big(3)] }));
	// Each answer comes a second and a half late, so the groups are well apart, and the hub passes 20 commands with the first.
	const delay = delayPosts(app, (await state(host)).player.id, 1500);
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), inScenes(host, 'Open a scene file')]);
	await chooser.setFiles(file);
	await expect.poll(async () => (await hubState(host)).retained, { timeout: 10_000 }).toBeGreaterThan(20);
	await expect.poll(() => inApp(host, ({ g, m }) => g(m.snapshotWanted))).toBe(true);
	// Half way: the hub has the first group, this canvas not the last.
	expect((await stack(host)).length).toBeLessThan(3);
	// Until the load has finished no snapshot is taken (the snapshot is read first: if it exists, the load is over by now).
	let looks = 0;
	for (;;) {
		const { uptoId } = await hubState(host);
		const loaded = (await stack(host)).length === 3;
		if (uptoId > 0) expect(loaded).toBe(true);
		if (loaded) break;
		looks++;
		await host.waitForTimeout(200);
	}
	expect(looks).toBeGreaterThan(1); // a negative control: the load was seen unfinished more than once
	delay.ms = 0;
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(20);
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	await expect.poll(async () => (await stack(late)).length, { timeout: 30_000 }).toBe(3);
	await expectSameStack([host, ari, late]);
	bare.close();
});

test('a compaction that falls due while js-draw is still applying a chunked command waits until it has finished', async ({
	participant,
	app
}) => {
	const { host, ari, id } = await table(participant, app);
	await drawStroke(host, stroke(0));
	const bare = await bareHost(app, host);
	await bare.strokes('b', 19);
	await expect.poll(async () => (await stack(host)).length).toBe(20);

	// One command that adds 300 strokes, two at a time: js-draw applies it over about 150 animation frames,
	// but announces it (so it is posted, answered and logged) when the first two are on the canvas.
	await inApp(host, ({ ed }) => {
		const first = ed.image.getAllElements().find((e) => e.constructor.name.includes('Stroke'));
		// Above everything on the board, as js-draw would put them: no z-index another element has.
		const top = Math.max(...ed.image.getAllElements().map((e) => e.getZIndex()));
		const adds = Array.from({ length: 300 }, (_, i) =>
			ed.image.addElement(first.constructor.deserialize({ ...first.serialize(), id: `chunk-${i}`, zIndex: top + 1 + i })).serialize()
		);
		const Command = ed.image.addElement(first).constructor;
		ed.dispatch(Command.deserialize({ commandType: 'union', data: { applyChunkSize: 2, data: adds } }, ed));
	});
	await expect.poll(async () => (await hubState(host)).retained).toBe(21);
	await expect.poll(() => inApp(host, ({ g, m }) => g(m.snapshotWanted))).toBe(true);
	const midway = (await stack(host)).length;
	expect(midway).toBeLessThan(320);
	let looks = 0;
	for (;;) {
		const { uptoId } = await hubState(host);
		const done = (await stack(host)).length === 320;
		if (uptoId > 0) expect(done).toBe(true);
		if (done) break;
		looks++;
		await host.waitForTimeout(150);
	}
	expect(looks).toBeGreaterThan(3);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(20);
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	expect(await expectSameStack([host, ari, late])).toHaveLength(320);
	bare.close();
});

test('a change the hub refused and the editor has not taken back yet is not part of a snapshot', async ({ participant, app }) => {
	const { host, ari, id } = await table(participant, app);
	await drawStroke(host, stroke(0));
	const bare = await bareHost(app, host);
	await bare.strokes('b', 19);
	await expect.poll(async () => (await stack(host)).length).toBe(20);
	// The editor puts a refused change right after a 50 ms timer when it cannot just undo it; make that wait long
	// enough for the polling to see it.
	await host.evaluate(() => {
		const original = window.setTimeout;
		window.setTimeout = (fn, ms, ...rest) => original(fn, ms === 50 ? 3000 : ms, ...rest);
	});

	// Two changes in one tick: a text nested too deeply for the hub when inside a union (the hub refuses it), then a stroke.
	const style = { size: 20, fontFamily: 'sans-serif', renderingStyle: { fill: '#ff0000' } };
	await inApp(host, ({ ed }, textStyle) => {
		let json = { textObjects: [{ text: 'deep' }], transform: [1, 0, 300, 0, 1, 300, 0, 0, 1], style: textStyle };
		for (let i = 0; i < 19; i++) json = { textObjects: [{ json }], transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], style: textStyle };
		const first = ed.image.getAllElements().find((e) => e.constructor.name.includes('Stroke'));
		const Command = ed.image.addElement(first).constructor;
		const deep = { name: 'text', zIndex: 3000, id: 'deep', loadSaveData: {}, data: json };
		ed.dispatch(Command.deserialize({ commandType: 'union', data: { data: [{ commandType: 'add-element', data: { elemData: deep } }] } }, ed));
		ed.dispatch(ed.image.addElement(first.constructor.deserialize({ ...first.serialize(), id: 'after', zIndex: 3001 })));
	}, style);
	// The hub refused the first and took the second; the canvas still has the first.
	await expect.poll(async () => (await hubState(host)).retained).toBe(21);
	expect((await stack(host)).map((e) => e.id)).toContain('deep');
	await staysWithout(host, 2000);

	// Then the editor is rebuilt from the hub's log, and the compaction follows from the rebuilt one.
	await expect.poll(async () => (await toasts(host)).some((t) => / undone\.$/.test(t)), { timeout: 15_000 }).toBe(true);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(19);
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	const same = await expectSameStack([host, ari, late]);
	expect(same.map((e) => e.id)).toContain('after');
	expect(same.map((e) => e.id)).not.toContain('deep');
	bare.close();
});

test('the state of js-draw that decides whether the canvas is quiet is where this app reads it', async ({ participant, app }) => {
	// The app says so when it cannot read that state, at the moment the editor is made: listen from before then.
	const host = await participant('host');
	const errors = [];
	host.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect.poll(async () => (await state(host)).isHost).toBe(true);
	await expect.poll(() => inApp(host, ({ ed }) => Boolean(ed))).toBe(true);
	const read = () =>
		inApp(host, ({ ed }) => {
			const text = ed.toolController.getPrimaryTools().filter((t) => 'textInputElem' in t && 'removeExistingCommand' in t);
			return {
				textTools: text.length,
				flush: typeof text[0]?.flushInput,
				open: text[0]?.textInputElem?.tagName ?? null,
				pointers: Object.keys(ed.pointers).length,
				activeTool: 'activeTool' in ed.toolController ? ed.toolController.activeTool?.description ?? null : 'missing',
				chunked: typeof ed.asyncApplyOrUnapplyCommands
			};
		});
	expect(await read()).toEqual({ textTools: 1, flush: 'function', open: null, pointers: 0, activeTool: null, chunked: 'function' });

	// A pointer down on the canvas: it is a pointer and a tool has the gesture.
	await host.mouse.move(300, 300);
	await host.mouse.down();
	await host.mouse.move(350, 340, { steps: 4 });
	expect(await read()).toMatchObject({ pointers: 1, activeTool: 'Selection' });
	await host.mouse.up();
	await expect.poll(read).toMatchObject({ pointers: 0, activeTool: null });

	// A text input open: the field holds the textarea. Then the text is committed and the field is empty again.
	await useTool(host, TEXT);
	await host.mouse.move(500, 500);
	await host.mouse.down();
	await expect(host.locator('.textEditorOverlay textarea')).toBeFocused();
	await host.mouse.up();
	expect(await read()).toMatchObject({ open: 'TEXTAREA' });
	await host.keyboard.press('Escape');
	await expect.poll(read).toMatchObject({ open: null });
	expect(errors.filter((e) => /Cannot read the editor/.test(e))).toEqual([]);
});

test('two host tabs both want the snapshot: one wins, nobody is told anything, and every canvas agrees', async ({
	participant,
	app
}) => {
	const { host, ari, id } = await table(participant, app);
	const tab = await host.context().newPage();
	await tab.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(tab)).isHost).toBe(true);
	// The first tab is told its seat is open in the second; the host puts the message away before drawing under it
	const told = host.locator('.dcg-toast', { hasText: 'This seat is open in another tab too.' });
	await told.getByRole('button', { name: 'Dismiss' }).click();
	await expect(told).toHaveCount(0);
	for (let n = 0; n < 12; n++) await drawStroke(host, stroke(n));
	for (let n = 12; n < 24; n++) await drawStroke(tab, stroke(n));
	await expectSameStack([host, tab, ari]);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 20_000 }).toBeGreaterThan(20);
	// A tab that was refused while the other uploaded asks again after 30 s and is told that nothing is wanted.
	await expect.poll(() => inApp(tab, ({ g, m }) => g(m.snapshotWanted)), { timeout: 45_000 }).toBe(false);
	await expect.poll(() => inApp(host, ({ g, m }) => g(m.snapshotWanted)), { timeout: 45_000 }).toBe(false);
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	expect(await expectSameStack([host, tab, ari, late])).toHaveLength(24);
	// Only the joins are told, and the first tab that its seat is open in the second (Minor 17): nothing of the snapshot
	expect((await toasts(host)).filter((t) => !/ joined\.$/.test(t))).toEqual([
		'This seat is open in another tab too.'
	]);
	expect((await toasts(tab)).filter((t) => !/ joined\.$/.test(t))).toEqual([]);
});

/** On the hub: answer the host's `snapshotBegin` with a refusal that says `wanted`, and count how often it is asked. */
function refuseSnapshots(app, wanted, andThen = undefined) {
	const refused = { attempts: 0, on: true };
	const install = (socket) =>
		socket.use((packet, next) => {
			if (packet[0] !== 'snapshotBegin' || !refused.on) return next();
			refused.attempts++;
			// Any packet to the host first takes the poll the client has waiting: what follows in this tick shares the next response.
			if (andThen) socket.emit('playersUpdated', { sessionId: 'not-this-one' });
			packet[2]({ ok: false, error: 'Not now.', wanted });
			andThen?.(socket);
		});
	app.hub.io.of('/').sockets.forEach(install);
	app.hub.io.on('connection', install);
	return refused;
}

test('after a refusal that says a snapshot is still wanted the host waits; after one that says none is wanted it stops', async ({
	participant,
	app
}) => {
	const { host } = await table(participant, app);
	const refused = refuseSnapshots(app, true);
	const bare = await bareHost(app, host);
	await bare.strokes('b', 21);
	await expect.poll(() => refused.attempts, { timeout: 15_000 }).toBe(1);
	// The editor looks every half second: without the wait it would have asked again by now.
	await host.waitForTimeout(6000);
	expect(refused.attempts).toBe(1);
	expect(await inApp(host, ({ g, m }) => g(m.snapshotWanted))).toBe(true);
	refused.on = false;
	bare.close();
});

test('a refusal that says no snapshot is wanted stops the host asking', async ({ participant, app }) => {
	const { host } = await table(participant, app);
	const refused = refuseSnapshots(app, false);
	const bare = await bareHost(app, host);
	await bare.strokes('b', 21);
	await expect.poll(() => refused.attempts, { timeout: 15_000 }).toBe(1);
	await expect.poll(() => inApp(host, ({ g, m }) => g(m.snapshotWanted))).toBe(false);
	await host.waitForTimeout(3000);
	expect(refused.attempts).toBe(1);
	refused.on = false;
	bare.close();
});

/**
 * Hold the host's `snapshotEnd` on the hub until `gate.open`; just before it is handled, send the host one more packet.
 * Over HTTP long-polling that packet and the answer to `snapshotEnd` then travel in one response.
 */
function holdSnapshotEnd(app) {
	const gate = { seen: false, open: false };
	const install = (socket) =>
		socket.use((packet, next) => {
			if (packet[0] !== 'snapshotEnd') return next();
			gate.seen = true;
			const timer = setInterval(() => {
				if (!gate.open) return;
				clearInterval(timer);
				socket.emit('playersUpdated', { sessionId: 'not-this-one' });
				next();
			}, 20);
		});
	app.hub.io.of('/').sockets.forEach(install);
	app.hub.io.on('connection', install);
	return gate;
}

/**
 * Hold the host's second `snapshotBegin` on the hub until `second.release()`, so that a test can read what the hub
 * holds after the first compaction without racing the second one.
 */
function holdSecondBegin(app) {
	const second = { begins: 0, held: false, release: () => {} };
	const install = (socket) =>
		socket.use((packet, next) => {
			if (packet[0] !== 'snapshotBegin' || ++second.begins !== 2) return next();
			second.held = true;
			second.release = next;
		});
	app.hub.io.of('/').sockets.forEach(install);
	app.hub.io.on('connection', install);
	return second;
}

for (const transport of ['polling', 'websocket']) {
	test(`[${transport}] a snapshot that is still wanted after the host's upload is asked for again`, async ({ participant, app }) => {
		app.hub.io.engine.opts.allowUpgrades = transport === 'websocket';
		try {
			const { host } = await table(participant, app);
			await expect.poll(() => inApp(host, ({ m }) => m.socket.io.engine.transport.name)).toBe(transport);
			const gate = holdSnapshotEnd(app);
			const second = holdSecondBegin(app);
			const bare = await bareHost(app, host);
			await bare.strokes('a', 21);
			await expect.poll(() => gate.seen, { timeout: 15_000 }).toBe(true);
			// Commands after the snapshot's uptoId: once it is in, the hub still holds more than 20 and wants another.
			await bare.strokes('c', 25);
			gate.open = true;
			await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(20);
			const first = await hubState(host);
			expect(first.retained).toBeGreaterThan(20);
			// The hub wants another and the host asks for it; only now may that go on.
			await expect.poll(() => second.held, { timeout: 15_000 }).toBe(true);
			second.release();
			await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 40_000 }).toBeGreaterThan(first.uptoId);
			bare.close();
		} finally {
			app.hub.io.engine.opts.allowUpgrades = true;
		}
	});
}

/** The host drops its connection for a moment, the way a network blip does, and comes back. */
async function blip(page, host) {
	const connectedOf = async (name) => (await state(host)).players.find((p) => p.name === name)?.connected;
	const name = (await state(page)).player.name;
	await page.context().setOffline(true);
	await inApp(page, ({ m }) => m.socket.io.engine.close());
	await expect.poll(() => connectedOf(name)).toBe(false);
	await page.context().setOffline(false);
	await expect.poll(() => connectedOf(name), { timeout: 20_000 }).toBe(true);
	// Back in the session: the page has decided, in the same step, whether to rebuild its canvas.
	await expect.poll(() => inApp(page, ({ m, g }) => g(m.connectionStatus))).toBe('connected');
}

test('a player connected throughout a compaction whose own move is the last command it covers is not rebuilt on a short reconnect', async ({
	participant,
	app
}) => {
	const { host, ari } = await table(participant, app);
	await placeToken(ari);
	const bare = await bareHost(app, host);
	await bare.strokes('b', 19);
	await expect.poll(async () => (await hubState(host)).retained).toBe(20);
	// Ari's move is the 21st command: the hub wants a snapshot, and the host takes it with Ari's move as its last command.
	await nudge(ari, 40, 20);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBe(21);
	await expectSameCanvas([host, ari], 20);
	await inApp(ari, ({ ed }) => (ed.__marker = 'same editor'));
	await blip(ari, host);
	expect(await inApp(ari, ({ ed }) => ed.__marker ?? null)).toBe('same editor');
	bare.close();
});

/** Three images of the table's one picture, each with about 3.2 MB of label: the snapshot is more than one page of 8 MB. */
const bigImage = (id, z, src) => ({
	commandType: 'add-element',
	data: {
		elemData: {
			name: 'image-component',
			zIndex: z,
			id,
			loadSaveData: {},
			data: { src, label: 'A'.repeat(3_200_000), width: 10, height: 10, transform: [1, 0, 50 * z, 0, 1, 50, 0, 0, 1] }
		}
	}
});

/** Count what a client asks of the hub, by event name. */
function countRequests(app, event) {
	const seen = { n: 0 };
	const install = (socket) =>
		socket.use((packet, next) => {
			if (packet[0] === event) seen.n++;
			next();
		});
	app.hub.io.of('/').sockets.forEach(install);
	app.hub.io.on('connection', install);
	return seen;
}

test('a snapshot of more than one page is read page by page', async ({ participant, app }) => {
	const { host, ari, id } = await table(participant, app);
	const bare = await bareHost(app, host);
	await bare.strokes('a', 18);
	const picture = await putTestPicture(host, PNG_1PX);
	for (let i = 0; i < 3; i++) expect((await bare.post(bigImage(`img-${i}`, 10 + i, picture))).ok).toBe(true);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 30_000 }).toBeGreaterThan(20);
	const pages = countRequests(app, 'snapshotPage');
	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	await expect.poll(() => inApp(late, ({ g, m }) => g(m.canvasCurrent)), { timeout: 30_000 }).toBe(true);
	expect(pages.n).toBeGreaterThanOrEqual(2);
	await expectSameCanvas([host, ari, late], 21);
	bare.close();
});

test('a compaction between two pages of the snapshot a late joiner reads: the joiner starts over and ends up matching', async ({ participant, app }) => {
	const { host, ari, id } = await table(participant, app);
	const bare = await bareHost(app, host);
	await bare.strokes('a', 18);
	const picture = await putTestPicture(host, PNG_1PX);
	for (let i = 0; i < 3; i++) expect((await bare.post(bigImage(`img-${i}`, 10 + i, picture))).ok).toBe(true);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 30_000 }).toBeGreaterThan(20);
	const first = (await hubState(host)).uptoId;
	// The joiner's second page waits on the hub; the host compacts again meanwhile. Only the joiner's connection is counted.
	const held = { n: 0, stale: 0 };
	app.hub.io.on('connection', (socket) =>
		socket.use((packet, next) => {
			if (packet[0] === 'commandsSince' && packet[1] === first) held.stale++;
			if (packet[0] !== 'snapshotPage' || !(packet[1]?.offset > 0) || held.n > 0) return next();
			held.n++;
			setTimeout(next, 4000);
		})
	);
	const late = await participant('late');
	const joining = joinWithoutToken(late, app.url, id, 'Cy');
	await expect.poll(() => held.n, { timeout: 20_000 }).toBe(1);
	await bare.strokes('c', 22);
	await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 30_000 }).toBeGreaterThan(first);
	await joining;
	await expect.poll(() => inApp(late, ({ g, m }) => g(m.canvasCurrent)), { timeout: 30_000 }).toBe(true);
	await expectSameCanvas([host, ari, late], 43);
	// The first read, which went on with the mixed pages, would have asked for what comes after the first snapshot. A
	// reconnect cannot add to this: it asks from the watermark, which is never the first snapshot's id here.
	expect(held.stale).toBe(0);
	bare.close();
});

/** The host opens the text `words`, empties it and is left with the input open. */
async function emptiedText(participant, app) {
	const { host, ari } = await table(participant, app);
	const bare = await bareHost(app, host);
	await bare.post(textElement('words', 'hello there'));
	await expectSameCanvas([host, ari], 1);
	const at = await openText(host, 'words');
	await host.keyboard.press('Control+a');
	await host.keyboard.press('Delete');
	return { host, ari, bare, at };
}
const idsOf = async (page) => (await stack(page)).map((e) => e.id);

test('emptying an existing text and pressing Escape cancels: the text stays for everyone and the hub is told nothing', async ({ participant, app }) => {
	const { host, ari, bare } = await emptiedText(participant, app);
	const before = await hubState(host);
	await host.keyboard.press('Escape');
	await expect.poll(() => idsOf(host)).toEqual(['words']);
	await host.waitForTimeout(1000);
	expect(await idsOf(ari)).toEqual(['words']);
	expect(await hubState(host)).toEqual(before);
	bare.close();
});

test('emptying an existing text and losing focus removes it for everyone', async ({ participant, app }) => {
	const { host, ari, bare } = await emptiedText(participant, app);
	await host.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
	await expect.poll(() => idsOf(host)).toEqual([]);
	await expect.poll(() => idsOf(ari)).toEqual([]);
	bare.close();
});

test('emptying an existing text and clicking elsewhere on the canvas removes it for everyone', async ({ participant, app }) => {
	const { host, ari, bare, at } = await emptiedText(participant, app);
	await host.mouse.click(at[0] + 250, at[1] + 150);
	await host.waitForTimeout(300);
	await host.keyboard.press('Escape');
	await expect.poll(() => idsOf(host)).toEqual([]);
	await expect.poll(() => idsOf(ari)).toEqual([]);
	bare.close();
});

test('emptying an existing text and pressing Enter removes it for everyone', async ({ participant, app }) => {
	const { host, ari, bare } = await emptiedText(participant, app);
	await host.keyboard.press('Enter');
	await expect.poll(() => idsOf(host)).toEqual([]);
	await expect.poll(() => idsOf(ari)).toEqual([]);
	bare.close();
});

test('[polling] a request that arrives behind a snapshotEnd answer saying nothing is wanted is not undone by the answer', async ({ participant, app }) => {
	app.hub.io.engine.opts.allowUpgrades = false;
	try {
		const { host } = await table(participant, app);
		expect(await inApp(host, ({ m }) => m.socket.io.engine.transport.name)).toBe('polling'); // upgrades are off
		// Every poll of the host reaches the hub 200 ms late, so packets written meanwhile share one response.
		await host.route(/portal-hub\/\?.*transport=polling/, async (route) => {
			if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 200));
			await route.continue();
		});
		const gate = { seen: false, open: false, holdNext: false, postNext: null };
		const install = (socket) =>
			socket.use((packet, next) => {
				if (packet[0] === 'postCommand' && gate.holdNext && !gate.postNext) {
					gate.postNext = next;
					return;
				}
				if (packet[0] !== 'snapshotEnd') return next();
				gate.seen = true;
				const timer = setInterval(() => {
					if (!gate.open) return;
					clearInterval(timer);
					socket.emit('playersUpdated', { sessionId: 'not-this-one' });
					next();
					setImmediate(() => gate.postNext());
				}, 20);
			});
		app.hub.io.of('/').sockets.forEach(install);
		app.hub.io.on('connection', install);
		const second = holdSecondBegin(app);
		const bare = await bareHost(app, host);
		await bare.strokes('a', 21);
		await expect.poll(() => gate.seen, { timeout: 15_000 }).toBe(true);
		// Exactly 20 commands after uptoId: the answer to snapshotEnd says no snapshot is wanted.
		await bare.strokes('c', 20);
		gate.holdNext = true;
		const last = bare.post({
			commandType: 'add-element',
			data: { elemData: { name: 'stroke', zIndex: 5000, id: 'last', loadSaveData: {}, data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: 'M5,5l5,5' }] } }
		});
		await expect.poll(() => gate.postNext !== null).toBe(true);
		gate.open = true;
		expect((await last).ok).toBe(true);
		await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 15_000 }).toBeGreaterThan(20);
		const first = await hubState(host);
		expect(first.retained).toBe(21);
		// The hub wants another and the host asks for it; only now may that go on.
		await expect.poll(() => second.held, { timeout: 15_000 }).toBe(true);
		second.release();
		await expect.poll(async () => (await hubState(host)).uptoId, { timeout: 40_000 }).toBeGreaterThan(first.uptoId);
		bare.close();
	} finally {
		app.hub.io.engine.opts.allowUpgrades = true;
	}
});

test('[polling] a request that arrives behind a refusal saying nothing is wanted is not undone by the refusal', async ({ participant, app }) => {
	app.hub.io.engine.opts.allowUpgrades = false;
	try {
		const { host, id } = await table(participant, app);
		expect(await inApp(host, ({ m }) => m.socket.io.engine.transport.name)).toBe('polling'); // upgrades are off
		// Every poll of the host reaches the hub 200 ms late, so what is written meanwhile shares one response.
		await host.route(/portal-hub\/\?.*transport=polling/, async (route) => {
			if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 200));
			await route.continue();
		});
		// The hub refuses "none is wanted" and, as a command that crosses the threshold would, asks again right behind it.
		const refused = refuseSnapshots(app, false, (socket) => socket.emit('snapshotWanted', { sessionId: id }));
		const bare = await bareHost(app, host);
		await bare.strokes('b', 21);
		await expect.poll(() => refused.attempts, { timeout: 15_000 }).toBe(1);
		await host.waitForTimeout(2000);
		expect(await inApp(host, ({ g, m }) => g(m.snapshotWanted))).toBe(true);
		refused.on = false;
		bare.close();
	} finally {
		app.hub.io.engine.opts.allowUpgrades = true;
	}
});

test('a player who moves while offline and missed more than one page of commands catches up completely', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await placeToken(ari);
	const bare = await bareHost(app, host);
	await expectSameCanvas([host, ari], 1);
	const connectedOf = async (name) => (await state(host)).players.find((p) => p.name === name)?.connected;
	await ari.context().setOffline(true);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(() => connectedOf('Ari')).toBe(false);
	// More than 8 MB of commands Ari misses: the catch-up takes two pages.
	const picture = await putTestPicture(host, PNG_1PX);
	for (let i = 0; i < 3; i++) expect((await bare.post(bigImage(`img-${i}`, 10 + i, picture))).ok).toBe(true);
	await bare.strokes('s', 2);
	// Ari moves the token while offline: it is sent again on the rejoin, between the catch-up's pages.
	await nudge(ari, 40, 20);
	await ari.context().setOffline(false);
	await expect.poll(() => connectedOf('Ari'), { timeout: 20_000 }).toBe(true);
	await expect.poll(() => inApp(ari, ({ g, m }) => g(m.canvasCurrent)), { timeout: 30_000 }).toBe(true);
	await expectSameCanvas([host, ari], 6);
	bare.close();
});
