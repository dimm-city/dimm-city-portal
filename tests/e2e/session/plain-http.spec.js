import { test, expect } from '../helpers/fixtures.js';
import { createSession, joinSession, state } from '../helpers/portal.js';

// Plain http on a home network is not a secure context: `crypto.randomUUID` and `navigator.clipboard` do not exist there.
const insecure = (page) =>
	page.addInitScript(() => {
		delete Crypto.prototype.randomUUID;
		Object.defineProperty(Navigator.prototype, 'clipboard', { value: undefined, configurable: true });
	});

test('without randomUUID and the clipboard a table is made and joined', async ({ participant, app }) => {
	const host = await participant('host');
	await insecure(host);
	expect(await host.evaluate(() => typeof crypto.randomUUID)).not.toBe('function');
	const id = await createSession(host, app.url, 'Dana', 'Plain http');
	const ari = await participant('ari');
	await insecure(ari);
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => (await state(host)).players.length).toBe(1);
});
