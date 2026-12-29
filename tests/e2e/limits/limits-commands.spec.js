import { test, expect } from '../helpers/fixtures.js';
import { createSession, drag, drawStroke, elementsOfKind, expectSameCanvas, joinWithoutToken, toasts } from '../helpers/portal.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

const stroke = (n) => [
	[100 + (n % 10) * 70, 120 + Math.floor(n / 10) * 70],
	[140 + (n % 10) * 70, 160 + Math.floor(n / 10) * 70]
];

// Three strokes, then none: the bucket does not refill within a test.
test.use({
	hubOptions: { ruleSets: [dimmCity], limits: { hostCommands: { burst: 3, perSecond: 0.001 } } }
});

test('a command over the limit is undone on the sender\'s canvas, which says why, and every canvas agrees', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const guest = await participant('guest');
	await joinWithoutToken(guest, app.url, id, 'Ari');
	for (let n = 0; n < 3; n++) await drawStroke(host, stroke(n));
	await drag(host, stroke(3));
	await expect.poll(async () => (await toasts(host)).filter((t) => /too many requests/i.test(t)).length).toBe(1);
	await expect.poll(async () => (await elementsOfKind(host, 'Stroke')).length).toBe(3);
	await expectSameCanvas([host, guest], 3);
});
