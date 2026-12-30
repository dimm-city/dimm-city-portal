import { test, expect } from '../helpers/fixtures.js';
import {
	createSession,
	drawStroke,
	elements,
	expectSameCanvas,
	joinWithoutToken,
	state,
	toasts
} from '../helpers/portal.js';
import { inApp } from '../helpers/portal.js';

/** Count the packets of one event that reach the hub, whatever it then does with them. */
function countRequests(app, event) {
	const count = { n: 0 };
	const onConnection = (socket) => socket.onAny((e) => e === event && count.n++);
	app.hub.io.on('connection', onConnection);
	return { count, stop: () => app.hub.io.off('connection', onConnection) };
}

const connectedOf = async (page, name) =>
	(await state(page)).players.find((p) => p.name === name)?.connected;

test('a player who goes offline catches up, and the roster follows', { tag: '@smoke' }, async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await drawStroke(host, [
		[450, 250],
		[550, 300]
	]);
	await expectSameCanvas([host, ari], 1);
	await expect.poll(() => connectedOf(host, 'Ari')).toBe(true);

	await ari.context().setOffline(true);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(() => connectedOf(host, 'Ari')).toBe(false);
	// A standing mark while the connection is out, until it is back (Minor 18)
	const offline = ari.getByRole('status').filter({ hasText: 'You are offline. Reconnecting…' });
	await expect(offline).toBeVisible();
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
	await expect(offline).toHaveCount(0);
});

for (const action of ['Join', 'Create']) {
	test(`a ${action} pressed while the hub cannot be reached is sent once the hub is back, once`, async ({
		participant,
		app
	}) => {
		const host = await participant('host');
		const id = await createSession(host, app.url, 'Dana', 'Friday Game');
		const requests = countRequests(app, action === 'Create' ? 'createSession' : 'joinSession');
		try {
			const page = await participant('ari');
			await page.goto(app.url);
			await expect.poll(() => inApp(page, ({ m }) => !!m.socket?.connected)).toBe(true);
			await inApp(page, ({ m }) => {
				window.__failedAttempts = 0;
				m.socket.on('connect_error', () => window.__failedAttempts++);
			});
			await page.context().setOffline(true);
			await inApp(page, ({ m }) => m.socket.io.engine.close());
			await expect.poll(() => inApp(page, ({ m, g }) => g(m.connectionStatus))).toBe('offline');

			await page.getByLabel('Your name').fill('Ari');
			if (action === 'Create') await page.getByLabel('Table name').fill('Second Table');
			else {
				await page.getByRole('button', { name: 'Join a table' }).click();
				await page.getByLabel('Invite link').fill(id);
			}
			const before = await inApp(page, () => window.__failedAttempts);
			const button = page.getByRole('button', { name: `${action} table`, exact: true });
			await button.click();
			await button.click();
			await button.click();
			// at least one failed attempt after the presses: socket.io-client is still retrying
			await expect
				.poll(() => inApp(page, () => window.__failedAttempts), { timeout: 20_000 })
				.toBeGreaterThan(before);
			expect((await state(page)).inSession).toBe(false);

			await page.context().setOffline(false);
			await expect.poll(async () => (await state(page)).inSession, { timeout: 30_000 }).toBe(true);
			if (action === 'Join') expect((await state(page)).sessionId).toBe(id);
			else expect((await state(page)).sessionId).not.toBe(id);
			await page.waitForTimeout(300); // only to show that no second request follows
			expect(requests.count.n).toBe(1);
		} finally {
			requests.stop();
		}
	});
}

test('a Create pressed while the hub cannot be reached is dropped when the portal is unmounted', async ({
	participant,
	app
}) => {
	const requests = countRequests(app, 'createSession');
	try {
		const page = await participant('p');
		await page.goto(app.url);
		await expect.poll(() => inApp(page, ({ m }) => !!m.socket?.connected)).toBe(true);
		// the hub cannot be reached: no new connection, and the open one is closed
		await page.route('**/portal-hub/**', (r) => r.abort());
		await inApp(page, ({ m }) => m.socket.io.engine.close());
		await expect.poll(() => inApp(page, ({ m, g }) => g(m.connectionStatus))).toBe('offline');
		await page.getByLabel('Your name').fill('Ari');
		await page.getByLabel('Table name').fill('Pressed long ago');
		await page.getByRole('button', { name: 'Create table' }).click();
		// the site unmounts the portal, then the hub is reachable again and the portal is mounted anew
		await inApp(page, ({ m }) => m.disconnectPortal());
		await page.unroute('**/portal-hub/**');
		await inApp(page, ({ m }) => m.connectPortal({ hubUrl: '' }));
		await expect.poll(() => inApp(page, ({ m }) => !!m.socket?.connected)).toBe(true);
		await page.waitForTimeout(1000); // only to show that nothing follows
		expect(requests.count.n).toBe(0);
		expect((await state(page)).inSession).toBe(false);
	} finally {
		requests.stop();
	}
});
