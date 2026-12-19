import { test, expect, APP_ORIGIN } from '../helpers/fixtures.js';
import { dimmCityDice } from '../../../src/lib/server/PortalServer.js';
import { createSession, drawStroke, expectSameCanvas, inApp, joinSession } from '../helpers/portal.js';

const STROKE = [
	[450, 250],
	[550, 300]
];

test.use({
	hubOptions: { diceRules: dimmCityDice, allowedOrigins: [APP_ORIGIN] },
	publicHubUrl: true
});

test('a page on localhost whose hub is on 127.0.0.1 is refused and its user is told', async ({
	participant,
	app
}) => {
	const page = await participant('stranger');
	await page.goto(app.url.replace('127.0.0.1', 'localhost'));
	await expect(page.getByText('The portal hub refused the connection: Origin not allowed.')).toBeVisible();
	await expect(page.getByText('Cannot reach the portal hub')).toHaveCount(0);
	expect(await inApp(page, ({ m }) => m.socket.connected)).toBe(false);
});

test('the same app opened at the listed origin works, with the hub URL set', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await drawStroke(host, STROKE);
	await expectSameCanvas([host, ari], 1);
});
