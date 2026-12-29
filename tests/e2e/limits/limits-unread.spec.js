import { test, expect } from '../helpers/fixtures.js';
import { PNG_1PX, createSession, elements, inApp, joinWithoutToken, placeImage, putTestPicture, state } from '../helpers/portal.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// What the hub holds for a page that does not read is bounded. The bound is 12 MB here: above one page of a
// catch-up read (8 MB and one command), so the page that comes back is not dropped again.
test.use({ hubOptions: { ruleSets: [dimmCity], limits: { unreadBytes: 12e6 } } });

const PADDING = Buffer.alloc(675_000, 'x').toString('base64');

test('a page that stops reading is dropped, comes back in its seat by itself and has every command', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	const before = await state(ari);
	const socketId = await inApp(ari, ({ m }) => m.socket.id);

	const src = await putTestPicture(host, PNG_1PX);

	// The page's script stops, so nothing it is sent is read.
	const cdp = await ari.context().newCDPSession(ari);
	await cdp.send('Debugger.enable');
	await cdp.send('Debugger.pause');

	// Post until the hub has dropped it: what it is sent piles up in the hub, and the bound is what stops that.
	const clients = () => Object.values(app.hub.io.engine.clients);
	const open = () => clients().length;
	const connectionsBefore = open();
	let posted = 0;
	while (open() === connectionsBefore) {
		expect(posted, 'the page was never dropped').toBeLessThan(300);
		const answer = await inApp(host, ({ m }, a) => new Promise((resolve) => m.socket.emit('postCommand', { ...a, ...m.commandFence() }, resolve)), {
			data: placeImage(`big${posted}`, src, 100 + posted, 100, 5 + posted, 50, 50, PADDING),
			clientId: 'raw',
			seq: posted + 1
		});
		expect(answer.ok, answer.error).toBe(true);
		posted++;
	}

	// It is back by itself: no click, no reload.
	await cdp.send('Debugger.resume');
	await expect(ari.getByRole('status').filter({ hasText: 'You are offline. Reconnecting…' })).toBeVisible();
	await expect
		.poll(() => inApp(ari, ({ m }) => m.socket.connected && m.socket.id), { timeout: 60_000 })
		.not.toBe(socketId);
	const after = await state(ari);
	expect(after.sessionId).toBe(before.sessionId);
	expect(after.player.id).toBe(before.player.id);
	const bigOnes = async (page) => (await elements(page)).filter((e) => e.id.startsWith('big')).length;
	await expect.poll(() => bigOnes(ari), { timeout: 60_000 }).toBe(posted);
});
