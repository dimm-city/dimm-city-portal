import { test, expect, APP_ORIGIN } from '../helpers/fixtures.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';
import { createSession, drawStroke, expectSameCanvas, joinWithoutToken } from '../helpers/portal.js';

const STROKE = [
	[450, 250],
	[550, 300]
];

test.use({ hubOptions: { ruleSets: [dimmCity], allowedOrigins: [APP_ORIGIN] } });

test('the app at its own origin connects with the default transports: create, join, draw', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	// The first request of the connection is a same-origin GET: the browser sends no Origin on it.
	// The request is taken at once; its headers are read after the connection is made.
	let firstRequest;
	host.on('request', (r) => {
		if (r.url().includes('/portal-hub')) firstRequest ??= r;
	});
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinWithoutToken(ari, app.url, id, 'Ari');
	await drawStroke(host, STROKE);
	await expectSameCanvas([host, ari], 1);
	expect((await firstRequest.allHeaders()).origin).toBeUndefined();
});

test('the app opened as localhost with no hubUrl is same-origin to its hub and connects', async ({
	participant,
	app
}) => {
	// localhost is not in the list. The page and the hub share an origin, the handshake carries no
	// Origin header, and so there is nothing for the list to refuse.
	const url = app.url.replace('127.0.0.1', 'localhost');
	const host = await participant('host');
	const id = await createSession(host, url, 'Dana', 'Friday Game');
	expect(id).toBeTruthy();
	await drawStroke(host, STROKE);
});
