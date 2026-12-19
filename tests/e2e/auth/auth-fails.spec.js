// A `config.auth` function that throws or rejects makes no connection: the hub's hook is not called for that page,
// the page behaves as for a hub it cannot reach, and the connection is made when the function works again.
import { test, expect } from '../helpers/fixtures.js';
import { dimmCityDice } from '../../../src/lib/server/PortalServer.js';
import { createIn, inApp, joinIn, state } from '../helpers/portal.js';

const USERS = { ada: { id: 'u-ada', name: 'Ada' }, bo: { id: 'u-bo', name: 'Bo' } };
/** Every handshake `auth` the hook saw. A handshake with no token is a guest. */
const seen = [];

test.use({
	hubOptions: {
		diceRules: dimmCityDice,
		authenticate: (h) => {
			seen.push(JSON.parse(JSON.stringify(h.auth ?? null)));
			return USERS[h.auth?.token] ?? { guest: true };
		}
	}
});

test.beforeEach(() => {
	seen.length = 0;
});

/**
 * Sign the page in with a function whose behaviour the test chooses: `window.__mode` is 'ok', 'throw' (it throws)
 * or 'reject' (it returns a rejected promise). `window.__calls` counts its calls.
 */
const signInWith = async (page, token, mode = 'ok', portalId = '') => {
	// The page's own connection is made when it mounts; reconnect after that, not before.
	await expect.poll(() => inApp(page, ({ m }) => !!m.socket)).toBe(true);
	await inApp(
		page,
		({ m }, a) => {
			window.__mode = a.mode;
			window.__calls = 0;
			m.connectPortal({
				hubUrl: '',
				portalId: a.portalId,
				auth: () => {
					window.__calls++;
					if (window.__mode === 'throw') throw new Error('the site cannot say who you are');
					if (window.__mode === 'reject') return Promise.reject(new Error('the site cannot say who you are'));
					return { token: a.token };
				}
			});
		},
		{ token, mode, portalId }
	);
};
const setMode = (page, mode) => inApp(page, (_, a) => (window.__mode = a), mode);
const calls = (page) => inApp(page, () => window.__calls);
const status = (page) =>
	inApp(page, ({ m, g }) => ({
		connection: g(m.connectionStatus),
		inSession: g(m.inSession),
		connected: m.socket.connected,
		active: m.socket.active,
		engine: m.socket.io.engine?.readyState ?? 'none'
	}));
/** The network drops: the transport closes and socket.io-client reconnects by itself. */
const dropConnection = (page) => inApp(page, ({ m }) => m.socket.io.engine.close());

// 'default' is polling first and an upgrade to websocket, so each attempt may fail while an upgrade is under way
for (const [mode, transport] of [
	['throw', 'default'],
	['reject', 'default'],
	['throw', 'websocket'],
	['throw', 'polling']
]) {
	test(`a signed-in player in a session whose config.auth ${mode}s (${transport} transport) stays in the seat: no handshake is sent, and the seat is back when it works again`, async ({
		participant,
		app
	}) => {
		const host = await participant('bo');
		await host.goto(app.url);
		await signInWith(host, 'bo');
		await createIn(host, null, 'Friday Game');
		const id = (await state(host)).sessionId;

		const page = await participant('ada');
		await page.goto(`${app.url}/?mode=join&session=${id}`);
		await signInWith(page, 'ada', 'ok', id);
		await joinIn(page, null);
		const seat = (await state(page)).player.id;
		const roster = [{ id: seat, name: 'Ada', connected: true, tokenComponentId: null }];
		await expect.poll(async () => (await state(host)).players).toEqual(roster);
		const baseline = app.hub.io.engine.clientsCount;

		if (transport !== 'default') {
			await inApp(
				page,
				({ m }, t) => {
					m.socket.io.opts.transports = [t];
					m.socket.io.opts.upgrade = false;
				},
				transport
			);
		}
		await setMode(page, mode);
		const before = await calls(page);
		const handshakes = seen.length;
		const warnings = [];
		page.on('console', (message) => message.text() === 'config.auth failed' && warnings.push(1));
		await dropConnection(page);
		// three attempts, each of which called the function again
		await expect.poll(() => calls(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(before + 3);
		await expect.poll(() => warnings.length).toBeGreaterThanOrEqual(3);

		// still in the session, not on the form, offline, and the manager keeps retrying
		await expect(page.getByRole('button', { name: 'Leave Session' })).toBeVisible();
		await expect(page.getByLabel('Portal Name')).toHaveCount(0);
		expect(await status(page)).toMatchObject({ connection: 'offline', inSession: true, connected: false, active: true });
		// nothing is left open between attempts: the hub counts no connection of this page
		await expect.poll(() => app.hub.io.engine.clientsCount).toBe(baseline - 1);
		// the hook was not called, and the roster has no new seat
		expect(seen.length).toBe(handshakes);
		expect((await state(host)).players).toEqual([{ ...roster[0], connected: false }]);
		expect((await state(page)).sessionId).toBe(id);

		// the function works again: back in the seat with nothing pressed
		await setMode(page, 'ok');
		await expect.poll(async () => (await status(page)).connection, { timeout: 20_000 }).toBe('connected');
		expect((await state(page)).player.id).toBe(seat);
		await expect.poll(async () => (await state(host)).players).toEqual(roster);
		expect(seen.slice(handshakes).every((auth) => auth.token === 'ada' && auth.sessionId === id)).toBe(true);
		await expect(page.getByRole('button', { name: 'Leave Session' })).toBeVisible();
	});
}

test('a page opened with a function that throws shows the form and the cannot-reach notice; Create makes one session once it works', async ({
	participant,
	app
}) => {
	const page = await participant('ada');
	await page.goto(app.url);
	await signInWith(page, 'ada', 'throw');
	await expect(page.getByText('Cannot reach the portal hub. Retrying...')).toBeVisible();
	await expect(page.getByText('refused the connection')).toHaveCount(0);
	expect(await status(page)).toMatchObject({ connection: 'offline', connected: false, active: true });

	// Create pressed meanwhile (twice) waits for the connection
	let created = 0;
	const onConnection = (socket) => socket.onAny((e) => e === 'createSession' && created++);
	app.hub.io.on('connection', onConnection);
	try {
		const handshakes = seen.length;
		await page.getByLabel('Portal Name').fill('Friday Game');
		await page.getByRole('button', { name: 'Create', exact: true }).click();
		await page.getByRole('button', { name: 'Create', exact: true }).click();
		const before = await calls(page);
		await expect.poll(() => calls(page), { timeout: 20_000 }).toBeGreaterThan(before + 1);
		expect(created).toBe(0);
		expect(seen.length).toBe(handshakes);
		await expect(page.getByText('Cannot reach the portal hub. Retrying...')).toBeVisible();

		await setMode(page, 'ok');
		await expect.poll(async () => (await state(page)).inSession, { timeout: 20_000 }).toBe(true);
		expect((await state(page)).player.name).toBe('Ada');
		await page.waitForTimeout(500); // only to show that no second create follows
		expect(created).toBe(1);
	} finally {
		app.hub.io.off('connection', onConnection);
	}
});
