import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, state } from '../helpers/portal.js';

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
	expect(await ari.locator('.notice').allTextContents()).not.toContain('Cannot reach the server. Retrying...');
	// Ari is told on the form why the table is gone (a toast that the connection was lost is no longer shown: Minor 18)
	await expect(ari.getByRole('status').filter({ hasText: 'You are no longer at that table; it may have ended.' })).toBeVisible();
});

test('a page that opened an invitation and finds the portal gone after a restart gets the create form, not an invitation that leads nowhere', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	expect((await state(ari)).url).toContain(id);

	// The hub restarts and has no storage: the session is gone. Ari's page is reloaded, at its invitation, with its
	// saved seat, and its connection is held until the new hub is there.
	let hold = true;
	const stalled = [];
	await ari.route('**/portal-hub/**', (route) => (hold ? stalled.push(route) : route.continue()));
	await app.restartHub();
	await ari.reload();
	hold = false;
	for (const route of stalled) await route.continue();

	await expect(ari.getByText('You are no longer at that table; it may have ended. Create a new table or join another one.')).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
	await expect(ari.getByText('You can join again')).toHaveCount(0);
	await expect(ari.getByText('no longer valid')).toHaveCount(0);
	expect((await state(ari)).inSession).toBe(false);
});
