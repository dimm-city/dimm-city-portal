// A page that left a portal while offline, joined it again and then dropped is back in on its own seat.
import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, state } from '../helpers/portal.js';

const status = (page) => inApp(page, ({ m, g }) => ({ inSession: g(m.inSession), connection: g(m.connectionStatus), connected: m.socket?.connected, sessionId: g(m.sessionId) }));
const dropAll = (app, playerId) => { for (const s of app.hub.io.of('/').sockets.values()) if (s.data.playerId === playerId) s.disconnect(true); };

test('left offline, joined the same portal again, then the connection drops: back in', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => (await state(host)).players.length).toBe(1);
	const ariId = (await state(ari)).player.id;
	const slow = (socket, next) => (socket.handshake.auth?.playerId === ariId ? setTimeout(next, 3000) : next());
	app.hub.io.of('/').use(slow);
	dropAll(app, ariId);
	await expect.poll(async () => (await status(ari)).connected).toBe(false);
	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await status(ari)).inSession).toBe(false);
	await expect.poll(async () => (await status(ari)).connected, { timeout: 10_000 }).toBe(true);
	await expect.poll(async () => (await state(host)).players.length, { timeout: 10_000 }).toBe(0);
	const fns = app.hub.io.of('/')._fns;
	fns.splice(fns.indexOf(slow), 1);
	// Ari changes their mind and joins the same portal again, without reloading.
	await inApp(ari, ({ m }, sid) => m.handleJoinSession({ sessionId: sid, player: { name: 'Ari' } }), id);
	await expect.poll(async () => (await status(ari)).inSession, { timeout: 10_000 }).toBe(true);
	await expect.poll(async () => (await state(host)).players.length).toBe(1);
	const ariId2 = (await state(ari)).player.id;
	// The connection drops once more.
	dropAll(app, ariId2);
	await ari.waitForTimeout(6000); // it reconnects by itself and its rejoin is answered

	expect(await status(ari)).toMatchObject({ inSession: true, connection: 'connected', connected: true });
});
