import { test, expect } from './helpers/fixtures.js';
import {
	createSession,
	drawStroke,
	elements,
	expectSameCanvas,
	joinSession,
	state,
	toasts
} from './helpers/portal.js';
import { inApp } from './helpers/portal.js';

const connectedOf = async (page, name) =>
	(await state(page)).players.find((p) => p.name === name)?.connected;

test('a player who goes offline catches up, and the roster follows', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await drawStroke(host, [
		[450, 250],
		[550, 300]
	]);
	await expectSameCanvas([host, ari], 1);
	await expect.poll(() => connectedOf(host, 'Ari')).toBe(true);

	await ari.context().setOffline(true);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(() => connectedOf(host, 'Ari')).toBe(false);
	await drawStroke(host, [
		[600, 400],
		[700, 450]
	]);
	expect(await elements(ari)).toHaveLength(1);

	await ari.context().setOffline(false);
	await expect.poll(() => connectedOf(host, 'Ari'), { timeout: 20_000 }).toBe(true);
	await expectSameCanvas([host, ari], 2);
	await expect
		.poll(async () => (await toasts(ari)).some((t) => /back in the session/.test(t)), { timeout: 20_000 })
		.toBe(true);
});
