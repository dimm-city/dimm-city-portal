import fs from 'node:fs';
import { test, expect } from '../helpers/fixtures.js';
import {
	createSession,
	drag,
	drawStroke,
	elements,
	expectSameCanvas,
	hubLog,
	inApp,
	joinSession,
	placeToken,
	rawPost,
	state,
	toasts,
	tokenScreenPoint,
	chooseEntry
} from '../helpers/portal.js';

const stroke = (n) => [
	[450, 200 + n * 40],
	[550, 230 + n * 40]
];

async function table(participant, app) {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	return { host, ari, id };
}

/**
 * On the hub: drop the connection of this player's socket before its next `times` `event` packets are
 * handled, so the command never reaches a handler. Returns how many were cut so far.
 */
function cutBeforeHandling(app, playerId, event, times) {
	const cut = { left: times, hits: 0 };
	const install = (socket) =>
		socket.use((packet, next) => {
			if (packet[0] !== event || socket.data.playerId !== playerId || cut.left <= 0) return next();
			cut.left--;
			cut.hits++;
			socket.conn.close();
		});
	app.hub.io.of('/').sockets.forEach(install);
	app.hub.io.on('connection', install);
	return cut;
}

const connectedOf = async (page, name) => (await state(page)).players.find((p) => p.name === name)?.connected;

test('changes made while offline are sent in order on return, once, with no reload notice', async ({
	participant,
	app
}) => {
	const { host, ari } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari], 1);
	const tokenId = (await state(ari)).player.tokenComponentId;
	const ariId = (await state(ari)).player.id;
	const logged = (await hubLog(host)).length;

	await ari.context().setOffline(true);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(() => connectedOf(host, 'Ari')).toBe(false);

	// Two changes to the token while offline: both stay in the queue.
	const startedAt = (await elements(ari)).find((e) => e.id === tokenId);
	const [x, y] = await tokenScreenPoint(ari);
	await drag(ari, [[x, y], [x + 60, y + 20]]);
	const [x2, y2] = await tokenScreenPoint(ari);
	await drag(ari, [[x2, y2], [x2, y2 + 80]]);
	const moved = (await elements(ari)).find((e) => e.id === tokenId);
	expect(moved).not.toEqual(startedAt);
	for (let i = 0; i < 3; i++) await drawStroke(host, stroke(i));
	expect((await hubLog(host)).length).toBe(logged + 3);

	await ari.context().setOffline(false);
	await expect.poll(() => connectedOf(host, 'Ari'), { timeout: 20_000 }).toBe(true);
	await expectSameCanvas([host, ari], 4);
	expect((await elements(host)).find((e) => e.id === tokenId)).toEqual(moved);

	// Exactly the three strokes and the two moves were added to the log, each once, the moves in order.
	await expect.poll(async () => (await hubLog(host)).length, { timeout: 20_000 }).toBe(logged + 5);
	const added = (await hubLog(host)).slice(logged);
	const mine = added.filter((c) => c.playerId === ariId);
	expect(mine.map((c) => c.data.commandType)).toEqual(['selection-tool-transform', 'selection-tool-transform']);
	expect(mine.map((c) => c.seq)).toEqual([mine[0].seq, mine[0].seq + 1]);
	expect(added.filter((c) => c.playerId !== ariId).map((c) => c.data.commandType)).toEqual(Array(3).fill('add-element'));
	expect(await toasts(ari)).not.toContainEqual(expect.stringMatching(/undone|while you were away/i));
	expect(await toasts(host)).not.toContainEqual(expect.stringMatching(/undone|while you were away/i));
});

test('a connection closed in the same tick as an action loses nothing and doubles nothing', async ({
	participant,
	app
}) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, stroke(0));
	await expectSameCanvas([host, ari], 1);

	for (let round = 0; round < 3; round++) {
		const before = (await hubLog(host)).length;
		// Add one more stroke (a copy of the first, with its own id) and close the engine in the same tick.
		await inApp(host, ({ ed, m }, n) => {
			const first = ed.image.getAllElements().find((e) => e.constructor.name.includes('Stroke'));
			const data = { ...first.serialize(), id: `tick-${n}` };
			ed.dispatch(ed.image.addElement(first.constructor.deserialize(data)));
			m.socket.io.engine.close();
		}, round);
		await expectSameCanvas([host, ari], round + 2);
		await expect.poll(async () => (await hubLog(host)).length, { timeout: 20_000 }).toBe(before + 1);
		await expectSameCanvas([host, ari], round + 2);
	}
	const ids = (await elements(ari)).map((e) => e.id);
	expect(new Set(ids).size).toBe(ids.length);
	expect(await toasts(host)).not.toContainEqual(expect.stringMatching(/undone|while you were away/i));
});

test('an editor the hub has forgotten is rebuilt once, told, and works again', async ({ participant, app }) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, stroke(0));
	await expectSameCanvas([host, ari], 1);
	// Every editor instance this page has, the current one first: the rebuilds are the others.
	await inApp(host, ({ m }) => {
		window.__editors = [];
		m.editor.subscribe((e) => e && !window.__editors.includes(e) && window.__editors.push(e));
	});

	// Sixteen other client ids on the host's seat push the editor's out of the hub's table.
	for (let i = 0; i < 16; i++) {
		const ack = await rawPost(
			host,
			{ commandType: 'add-element', data: { elemData: { name: 'stroke', zIndex: 1, id: `raw-${i}`, loadSaveData: {}, data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: `M${i},0l1,1` }] } } },
			{ clientId: `other-${i}`, seq: 1 }
		);
		expect(ack.ok).toBe(true);
	}
	// The hub does not echo to the sending socket, so only the others have them yet.
	await expect.poll(async () => (await elements(ari)).length).toBe(17);

	// The next stroke is refused as out of sequence: the editor is rebuilt, not just undone.
	const logged = (await hubLog(host)).length;
	await drag(host, stroke(5));
	await expect.poll(async () => (await toasts(host)).some((t) => / undone\.$/.test(t)), { timeout: 15_000 }).toBe(true);
	await expect.poll(() => inApp(host, () => window.__editors.length - 1)).toBe(1);
	expect((await hubLog(host)).length).toBe(logged);
	await expectSameCanvas([host, ari], 17);

	// The new editor instance has a new client id: its first stroke is accepted.
	await drawStroke(host, stroke(6));
	await expectSameCanvas([host, ari], 18);
	expect((await hubLog(host)).length).toBe(logged + 1);
	expect(await inApp(host, () => window.__editors.length - 1)).toBe(1);
	expect((await toasts(host)).filter((t) => / undone\.$/.test(t))).toHaveLength(1);
});

test('commands the hub never received are sent again in order, once each, after every cut', async ({
	participant,
	app
}) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, stroke(0));
	await expectSameCanvas([host, ari], 1);
	const hostId = (await state(host)).player.id;
	const logged = (await hubLog(host)).length;

	// Three strokes in one tick; the connection is cut before the hub handles the first one, and
	// again before it handles the resend.
	const cut = cutBeforeHandling(app, hostId, 'postCommand', 2);
	await inApp(host, ({ ed }) => {
		const first = ed.image.getAllElements().find((e) => e.constructor.name.includes('Stroke'));
		for (const id of ['n1', 'n2', 'n3']) {
			ed.dispatch(ed.image.addElement(first.constructor.deserialize({ ...first.serialize(), id })));
		}
	});
	await expect.poll(() => cut.hits, { timeout: 30_000 }).toBe(2);
	await expectSameCanvas([host, ari], 4);
	await expect.poll(async () => (await hubLog(host)).length, { timeout: 30_000 }).toBe(logged + 3);
	const added = (await hubLog(host)).slice(logged);
	expect(added.map((c) => c.data.data.elemData.id)).toEqual(['n1', 'n2', 'n3']);
	expect(added.map((c) => c.seq)).toEqual([added[0].seq, added[0].seq + 1, added[0].seq + 2]);
	expect(await toasts(host)).not.toContainEqual(expect.stringMatching(/undone|while you were away/i));
});

test('a change over the byte limit but under it in characters is refused on the client, never sent, and sync goes on', async ({
	participant,
	app
}) => {
	const { host, ari } = await table(participant, app);
	await drawStroke(host, stroke(0));
	await expectSameCanvas([host, ari], 1);
	const logged = (await hubLog(host)).length;

	// 3.5 million characters of 3 bytes each: about 3.5 MB of characters, 10.5 MB of bytes, and the
	// hub's packet limit in this app is 10 MB. Sent, it would close the connection.
	const answer = await inApp(host, ({ m }) =>
		m.postSerializedCommand({ commandType: 'set-background', data: { text: '\u20ac'.repeat(3.5e6) } })
	);
	expect(answer.ok).toBe(false);
	expect(answer.error).toMatch(/too large/);
	expect(await inApp(host, ({ m }) => m.socket.connected)).toBe(true);
	await expect(host.getByRole('status').filter({ hasText: 'You are offline' })).toHaveCount(0);

	await drawStroke(host, stroke(1));
	await expectSameCanvas([host, ari], 2);
	expect((await hubLog(host)).length).toBe(logged + 1);
});

test('loading a scene: one element the hub refuses inside a union does not take its neighbours with it', async ({
	participant,
	app
}, testInfo) => {
	const { host, ari } = await table(participant, app);
	const style = { size: 20, fontFamily: 'sans-serif', renderingStyle: { fill: '#ff0000' } };
	// Nested text: 63 levels deep as an add-element on its own (the hub allows 64), 66 inside a union.
	let json = { textObjects: [{ text: 'deep' }], transform: [1, 0, 300, 0, 1, 300, 0, 0, 1], style };
	for (let i = 0; i < 19; i++) json = { textObjects: [{ json }], transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], style };
	const deep = { name: 'text', zIndex: 999, id: 'deep', loadSaveData: {}, data: json };
	const strokes = Array.from({ length: 10 }, (_, i) => ({
		name: 'stroke',
		zIndex: i,
		id: `s-${i}`,
		loadSaveData: {},
		data: [{ style: { fill: '#00000000', stroke: { color: '#803380', width: 4 } }, path: `M${i * 20},0l5.25,5.5` }]
	}));
	const file = testInfo.outputPath('deep.json');
	fs.writeFileSync(file, JSON.stringify({ format: 'dimm-city-scene', version: 1, name: 'x', elements: [...strokes.slice(0, 5), deep, ...strokes.slice(5)] }));
	const [chooser] = await Promise.all([
		host.waitForEvent('filechooser'),
		chooseEntry(host, 'Load scene')
	]);
	await chooser.setFiles(file);
	await expect.poll(async () => (await toasts(host)).some((t) => /^Scene loaded/.test(t)), { timeout: 30_000 }).toBe(true);
	expect((await toasts(host)).filter((t) => /^Scene loaded/.test(t))).toEqual(['Scene loaded.']);
	// The scene's 11 and Ari's token, placed on the loaded scene (M16)
	await expectSameCanvas([host, ari], 12);
});
