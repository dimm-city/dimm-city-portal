import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, state, toasts } from '../helpers/portal.js';

// The hub answers End only through its acknowledgement: a refusal is shown, and nothing ends.
test('an End the hub refuses is shown to the one who sent it, and the session goes on', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => (await state(host)).players.length).toBe(1);
	// Only the host may end the session: Ari's End is refused by the hub.
	const before = (await toasts(ari)).length;
	await inApp(ari, ({ m }) => m.endSession());
	await expect.poll(async () => (await toasts(ari)).length).toBe(before + 1);
	expect(JSON.stringify((await toasts(ari)).at(-1))).toMatch(/host|not allowed/i);
	expect(await inApp(ari, ({ m, g }) => g(m.inSession))).toBe(true);
	expect(await inApp(host, ({ m, g }) => g(m.inSession))).toBe(true);
});
