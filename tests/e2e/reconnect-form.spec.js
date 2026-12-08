import { test, expect } from './helpers/fixtures.js';
import { createSession, inApp, joinSession, state, toasts } from './helpers/portal.js';

// No storage: a hub that has no session to give back answers a rejoin with `rejoinFailed`.
const status = (page) => inApp(page, ({ m, g }) => ({ inSession: g(m.inSession), connection: g(m.connectionStatus), connected: m.socket?.connected }));

test('the session ends while a player is reconnecting: on the form the page is connected', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => (await state(host)).players.length).toBe(1);
	const ariId = (await state(ari)).player.id;
	// Ari's network is slow: the next handshake takes three seconds.
	const slow = (socket, next) => (socket.handshake.auth?.playerId === ariId ? setTimeout(next, 3000) : next());
	app.hub.io.of('/').use(slow);
	for (const s of app.hub.io.of('/').sockets.values()) if (s.data.playerId === ariId) s.disconnect(true);
	await expect.poll(async () => (await status(ari)).connection).toBe('offline');
	await inApp(host, ({ m }) => m.endSession());
	await expect.poll(async () => (await status(ari)).inSession, { timeout: 15_000 }).toBe(false);
	const fns = app.hub.io.of('/')._fns;
	fns.splice(fns.indexOf(slow), 1);
	expect(await status(ari)).toMatchObject({ connection: 'connected', connected: true });
	expect(await ari.locator('.notice').allTextContents()).not.toContain('Cannot reach the portal hub. Retrying...');
	expect((await toasts(ari)).length).toBeGreaterThan(0);
});
