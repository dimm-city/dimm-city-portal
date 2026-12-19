import { test, expect } from '../helpers/fixtures.js';
import { dimmCityDice } from '../../../src/lib/server/PortalServer.js';
import { createIn, inApp, joinIn, signIn, state, toasts } from '../helpers/portal.js';

const USERS = {
	ada: { id: 'sub-ada', name: 'Ada' },
	bo: { id: 'sub-bo', name: 'Bo' },
	bo2: { id: 'sub-bo', name: 'Bo Renamed' }
};
/** Tokens the site has revoked: the hook refuses them. */
const revoked = new Set();
/** Every handshake `auth` the hook saw, in order. */
const seen = [];

test.use({
	hubOptions: {
		diceRules: dimmCityDice,
		authenticate: (h) => {
			seen.push(JSON.parse(JSON.stringify(h.auth ?? null)));
			return revoked.has(h.auth?.token) ? null : USERS[h.auth?.token];
		}
	}
});

test.beforeEach(() => {
	revoked.clear();
	seen.length = 0;
});

const REFUSED = 'The portal hub refused the connection: Authentication failed.';

/** The network drops: the transport closes and socket.io-client reconnects by itself. */
const dropConnection = (page) => inApp(page, ({ m }) => m.socket.io.engine.close());

async function hostAndBo(participant, app) {
	const host = await participant('ada');
	await host.goto(app.url);
	await signIn(host, 'ada');
	await createIn(host, null, 'Friday Game');
	const id = (await state(host)).sessionId;
	const bo = await participant('bo');
	await bo.goto(`${app.url}/?mode=join&session=${id}`);
	await signIn(bo, 'bo', id);
	await joinIn(bo, null);
	return { host, bo, id };
}

test('a reconnect the hub refuses in a session ends on the form, and Connect takes the seat back', async ({
	participant,
	app
}) => {
	const { host, bo, id } = await hostAndBo(participant, app);
	const seat = (await state(bo)).player.id;

	revoked.add('bo');
	await dropConnection(bo);
	await expect(bo.getByText(REFUSED)).toBeVisible();
	await expect(bo.getByRole('button', { name: 'Leave Session' })).toHaveCount(0);
	await expect(bo.getByLabel('Portal ID')).toHaveValue(id);
	expect((await state(bo)).inSession).toBe(false);
	// the seat is still on the hub's roster, not connected
	await expect
		.poll(async () => (await state(host)).players)
		.toEqual([{ id: seat, name: 'Bo', connected: false, tokenComponentId: null }]);

	// still refused: the form says so again and stays usable, however often it is pressed
	const attempts = seen.length;
	for (let i = 0; i < 3; i++) {
		await bo.getByRole('button', { name: 'Connect', exact: true }).click();
		await expect.poll(() => seen.length).toBeGreaterThan(attempts + i);
		await expect(bo.getByText(REFUSED)).toBeVisible();
		await expect(bo.getByRole('button', { name: 'Connect', exact: true })).toBeEnabled();
	}

	// the site's token is good again: Connect returns to the same seat
	revoked.clear();
	await joinIn(bo, null);
	expect((await state(bo)).player.id).toBe(seat);
	await expect(bo.getByText('refused the connection')).toHaveCount(0);
	await expect
		.poll(async () => (await state(host)).players)
		.toEqual([{ id: seat, name: 'Bo', connected: true, tokenComponentId: null }]);
});

test('a Create pressed while refused is released: several presses make one portal once the token is good', async ({
	participant,
	app
}) => {
	revoked.add('bo');
	const page = await participant('bo');
	await page.goto(app.url);
	await signIn(page, 'bo');
	await expect(page.getByText(REFUSED)).toBeVisible();
	await page.getByLabel('Portal Name').fill('Friday Game');
	// count the requests that reach the hub: other tests of this worker leave sessions behind
	let created = 0;
	const onConnection = (socket) => socket.onAny((e) => e === 'createSession' && created++);
	app.hub.io.on('connection', onConnection);
	const attempts = seen.length;
	for (let i = 0; i < 3; i++) {
		await page.getByRole('button', { name: 'Create', exact: true }).click();
		await expect.poll(() => seen.length).toBeGreaterThan(attempts + i);
		await expect(page.getByText(REFUSED)).toBeVisible();
		await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeEnabled();
	}
	expect(created).toBe(0);

	revoked.clear();
	await createIn(page, null, 'Friday Game');
	await expect(page.getByText('refused the connection')).toHaveCount(0);
	await page.waitForTimeout(500); // only to show that no second create follows
	app.hub.io.off('connection', onConnection);
	expect(created).toBe(1);
});

test('the refusal is shown together with a notice already on the form', async ({ participant, app }) => {
	const { host, bo } = await hostAndBo(participant, app);
	await inApp(host, ({ m }) => m.endSession());
	await expect(bo.locator('p.notice', { hasText: 'The Dream Master ended the session.' })).toBeVisible();
	revoked.add('bo');
	await dropConnection(bo);
	await expect(bo.getByText(REFUSED)).toBeVisible();
	await expect(bo.locator('p.notice', { hasText: 'The Dream Master ended the session.' })).toBeVisible();
});

test('config.auth as an async function: fresh on each connect, and the hub names are not the site\'s', async ({
	participant,
	app
}) => {
	const host = await participant('ada');
	await host.goto(app.url);
	await signIn(host, 'ada');
	await createIn(host, null, 'Friday Game');

	const page = await participant('bo');
	await page.goto(app.url);
	// the page's own first connection has no token and is refused; its handshake is over before the count starts
	await expect.poll(() => inApp(page, ({ m, g }) => g(m.connectionStatus))).toBe('refused');
	seen.length = 0;
	await inApp(page, ({ m }) => {
		window.__token = 'bo';
		m.connectPortal({
			hubUrl: '',
			auth: async () => ({
				token: window.__token,
				sessionId: 'site-sid',
				playerId: 'site-pid',
				secret: 'site-secret'
			})
		});
	});
	await expect.poll(() => seen.length).toBeGreaterThan(0);
	expect(seen.at(-1)).toEqual({ token: 'bo' });
	// no "you are no longer in that session" from fields the hub took for a rejoin
	await expect(page.getByText('no longer in that session')).toHaveCount(0);
	await expect(page.getByText('refused the connection')).toHaveCount(0);

	await createIn(page, null, 'My Table');
	const sessionId = (await state(page)).sessionId;
	expect((await state(page)).player.name).toBe('Bo');

	// the token the site hands out changes: the next connection uses it
	seen.length = 0;
	await inApp(page, () => (window.__token = 'bo2'));
	await dropConnection(page);
	await expect.poll(async () => (await state(page)).player.name).toBe('Bo Renamed');
	expect(seen.at(-1).token).toBe('bo2');
	expect(seen.at(-1).sessionId).toBe(sessionId);
	expect(seen.at(-1).playerId).not.toBe('site-pid');
	expect(seen.at(-1).secret).not.toBe('site-secret');
});

test('a Create asked for while a kept seat is taken back: the seat wins, the user is told, nothing is sent twice', async ({
	participant,
	app
}) => {
	const { bo, id } = await hostAndBo(participant, app);
	const seat = (await state(bo)).player.id;
	revoked.add('bo');
	await dropConnection(bo);
	await expect(bo.getByText(REFUSED)).toBeVisible();

	revoked.clear();
	let created = 0;
	const onConnection = (socket) => socket.onAny((e) => e === 'createSession' && created++);
	app.hub.io.on('connection', onConnection);
	try {
		await bo.getByRole('button', { name: 'create mode' }).click();
		await bo.getByLabel('Portal Name').fill('Another Table');
		await bo.getByRole('button', { name: 'Create', exact: true }).click();
		await expect.poll(async () => (await state(bo)).inSession).toBe(true);
		expect((await state(bo)).sessionId).toBe(id);
		expect((await state(bo)).player.id).toBe(seat);
		await expect
			.poll(async () => (await toasts(bo)).some((t) => /You still have a seat in this session/.test(t)))
			.toBe(true);
		await bo.waitForTimeout(300); // only to show that nothing else follows
		expect(await toasts(bo)).not.toContain('Already in a session.');
		expect(created).toBe(0);
	} finally {
		app.hub.io.off('connection', onConnection);
	}
});

test('the old session ended while the user was refused: asking to join another one reaches it, with no notice about the old one', async ({
	participant,
	app
}) => {
	const { host, bo } = await hostAndBo(participant, app);
	revoked.add('bo');
	await dropConnection(bo);
	await expect(bo.getByText(REFUSED)).toBeVisible();
	await inApp(host, ({ m }) => m.endSession());
	await expect.poll(async () => (await state(host)).inSession).toBe(false);
	await createIn(host, null, 'Second Table');
	const other = (await state(host)).sessionId;

	revoked.clear();
	let joins = 0;
	const onConnection = (socket) => socket.onAny((e) => e === 'joinSession' && joins++);
	app.hub.io.on('connection', onConnection);
	try {
		await bo.getByLabel('Portal ID').fill(other);
		await joinIn(bo, null);
		expect((await state(bo)).sessionId).toBe(other);
		await expect(bo.getByText('no longer valid')).toHaveCount(0);
		await expect(bo.getByText('You are no longer in that session')).toHaveCount(0);

		// the request is spent: a later reconnect does not send it again or tell the user about a seat
		const handshakes = seen.length;
		await dropConnection(bo);
		await expect.poll(() => seen.length).toBeGreaterThan(handshakes);
		await expect.poll(() => inApp(bo, ({ m }) => !!m.socket?.connected)).toBe(true);
		await bo.waitForTimeout(500); // only to show that nothing follows
		expect((await state(bo)).sessionId).toBe(other);
		expect((await toasts(bo)).some((t) => /You still have a seat in this session/.test(t))).toBe(false);
		expect(joins).toBe(1);
	} finally {
		app.hub.io.off('connection', onConnection);
	}
});

test('a Create pressed while refused does not fire later, when the kept seat turns out to be gone', async ({
	participant,
	app
}) => {
	const { host, bo, id } = await hostAndBo(participant, app);
	revoked.add('bo');
	await dropConnection(bo);
	await expect.poll(() => inApp(bo, ({ m, g }) => g(m.connectionStatus))).toBe('refused');

	let created = 0;
	const onConnection = (socket) => socket.onAny((e) => e === 'createSession' && created++);
	app.hub.io.on('connection', onConnection);
	try {
		await bo.getByRole('button', { name: 'create mode' }).click();
		await bo.getByLabel('Portal Name').fill('Stale Create');
		const attempts = seen.length;
		await bo.getByRole('button', { name: 'Create', exact: true }).click();
		await expect.poll(() => seen.length).toBeGreaterThan(attempts); // refused again
		await expect.poll(() => inApp(bo, ({ m, g }) => g(m.connectionStatus))).toBe('refused');

		// the host ends the session, the token is good again, and the user asks for their old session
		await inApp(host, ({ m }) => m.endSession());
		await expect.poll(async () => (await state(host)).inSession).toBe(false);
		revoked.clear();
		await bo.getByRole('button', { name: 'connect mode' }).click();
		await bo.getByLabel('Portal ID').fill(id);
		await bo.getByRole('button', { name: 'Connect', exact: true }).click();
		await expect(bo.getByText('You are no longer in that session; it may have ended. Create a new portal or join another one.')).toBeVisible();
		await bo.waitForTimeout(500); // only to show that no Create follows
		expect((await state(bo)).inSession).toBe(false);
		expect(created).toBe(0);
	} finally {
		app.hub.io.off('connection', onConnection);
	}
});
