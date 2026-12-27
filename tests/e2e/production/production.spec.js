import { execFileSync, spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { io as connectClient } from 'socket.io-client';
import { test as base, expect } from '../helpers/fixtures.js';
import { layoutProblems, toasts, sessionEntry } from '../helpers/portal.js';
import { createPortalToken } from '../../../src/lib/server/token.js';
import { pathWithFakes } from '../../server/sharing/fakes.js';

/** The secret the built server is started with (PORTAL_AUTH_SECRET). The pages of the tests below carry no token: they are guests. */
const AUTH_SECRET = 'the secret of the production tests';

/** A free port: ask the system for one and give it back. */
function freePort() {
	return new Promise((resolve) => {
		const probe = net.createServer().listen(0, '127.0.0.1', () => {
			const { port } = /** @type {import('node:net').AddressInfo} */ (probe.address());
			probe.close(() => resolve(port));
		});
	});
}

/** Starts `node server.js` on a port, with extra environment variables, and waits until it answers. */
async function startServer(port, env = {}) {
	const server = spawn('node', ['server.js'], {
		env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', ...env },
		stdio: 'ignore'
	});
	const url = `http://127.0.0.1:${port}`;
	await expect
		.poll(() => fetch(url).then((r) => r.ok, () => false), { timeout: 30_000 })
		.toBe(true);
	return {
		url,
		stop: async () => {
			server.kill('SIGTERM');
			await new Promise((resolve) => server.once('exit', resolve));
		}
	};
}

/** The built app behind the real server.js, on a free port. One per worker. */
const test = base.extend({
	built: [
		// eslint-disable-next-line no-empty-pattern
		async ({}, use) => {
			execFileSync('npx', ['vite', 'build'], { stdio: 'ignore', timeout: 120_000 });
			const server = await startServer(await freePort(), { PORTAL_AUTH_SECRET: AUTH_SECRET });
			await use(server.url);
			await server.stop();
			// What the build left behind.
			await fs.rm('build', { recursive: true, force: true });
			await fs.rm('.svelte-kit/output', { recursive: true, force: true });
		},
		{ scope: 'worker', timeout: 150_000 }
	],
	/** More servers from the same build, for a test that needs its own environment. Stopped after the test. */
	extraServers: async ({ built }, use) => {
		void built;
		const started = [];
		await use(async (port, env) => {
			const server = await startServer(port, env);
			started.push(server);
			return server.url;
		});
		for (const server of started) await server.stop();
	}
});

test('the built app: create a session, join by the invite link, roll', async ({ participant, built }) => {
	const host = await participant('host');
	await host.goto(built);
	await host.getByLabel('Your name').fill('Dana');
	await host.getByLabel('Table name').fill('Friday Game');
	await host.getByRole('button', { name: 'Create table' }).click();
	await expect(sessionEntry(host, 'End session')).toHaveCount(1);
	await expect(host).toHaveURL(/\?mode=join&session=[\w-]{16}$/);

	const ari = await participant('ari');
	await ari.goto(host.url());
	await ari.getByLabel('Your name').fill('Ari');
	await ari.getByRole('button', { name: 'Join table' }).click();
	await expect(sessionEntry(ari, 'Leave table')).toHaveCount(1);

	await ari.getByRole('button', { name: 'Roll dice', exact: true }).click();
	await ari.getByRole('button', { name: '1d20', exact: true }).click();
	for (const page of [host, ari]) {
		await expect
			.poll(async () => (await toasts(page)).some((t) => /^Ari rolled /.test(t)), { timeout: 15_000 })
			.toBe(true);
	}
});

test('the built app: shrinking the window from 1280 to 375 px keeps every toolbar button inside it and uncovered', async ({
	participant,
	built
}) => {
	const host = await participant('host');
	await host.goto(built);
	await host.getByLabel('Your name').fill('Dana');
	await host.getByLabel('Table name').fill('Friday Game');
	await host.getByRole('button', { name: 'Create table' }).click();
	await expect(sessionEntry(host, 'End session')).toHaveCount(1);
	const ari = await participant('ari');
	await ari.goto(host.url());
	await ari.getByLabel('Your name').fill('Ari');
	await ari.getByRole('button', { name: 'Join table' }).click();
	await expect(sessionEntry(ari, 'Leave table')).toHaveCount(1);

	for (let width = 1280; width >= 375; width -= 10) {
		for (const page of [host, ari]) {
			await page.setViewportSize({ width, height: 700 });
			await expect
				.poll(async () => (await layoutProblems(page)).problems, { message: `at ${width} px`, timeout: 3000 })
				.toEqual([]);
		}
	}
});

/**
 * The contrast of each element's text against what is really behind it: its own background and its ancestors',
 * composited, with the element's opacity on the text. Only the built CSS has the production order of the rules,
 * where a rule of js-draw's took the dice buttons' fill away.
 */
function contrasts(selector) {
	const parse = (value) => {
		const srgb = value.match(/color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)/);
		if (srgb) return [srgb[1] * 255, srgb[2] * 255, srgb[3] * 255, srgb[4] === undefined ? 1 : +srgb[4]];
		const [r, g, b, a = 1] = value.match(/[\d.]+/g).map(Number);
		return [r, g, b, a];
	};
	const over = (top, bottom) => [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1);
	const luminance = (c) =>
		c
			.slice(0, 3)
			.map((v) => v / 255)
			.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
			.reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
	return [...document.querySelectorAll(selector)].map((el) => {
		const layers = [];
		let opacity = 1;
		for (let node = el; node; node = node.parentElement) {
			const style = getComputedStyle(node);
			opacity *= Number(style.opacity);
			layers.push(parse(style.backgroundColor));
		}
		const back = layers.reverse().reduce((below, layer) => over(layer, below), [255, 255, 255, 1]);
		const color = parse(getComputedStyle(el).color);
		const text = over([color[0], color[1], color[2], color[3] * opacity], back);
		const [hi, lo] = [luminance(text), luminance(back)].sort((a, b) => b - a);
		return { label: el.textContent.trim(), ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100 };
	});
}

for (const colorScheme of ['light', 'dark']) {
	test(`the built app, ${colorScheme}: the dice choices and the fog actions are readable (4.5 to 1 or more)`, async ({
		participant,
		built
	}) => {
		const host = await participant('host', { colorScheme });
		await host.goto(built);
		await host.getByLabel('Rule set').selectOption('dimm-city');
		await host.getByLabel('Your name').fill('Dana');
		await host.getByLabel('Table name').fill('Friday Game');
		await host.getByRole('button', { name: 'Create table' }).click();
		await expect(sessionEntry(host, 'End session')).toHaveCount(1);

		await host.getByRole('button', { name: 'Roll dice', exact: true }).click();
		await expect(host.getByRole('button', { name: '1d20', exact: true })).toBeVisible();
		const dice = await host.evaluate(contrasts, '.dice-menu .choices .dc-button__label');
		expect(dice.map((d) => d.label)).toEqual(['1d20', '2d20', 'Lucid', 'Surreal']);
		// The library Button draws its fill on its face, inside the button: the label is what sits on it.
		for (const { label, ratio } of dice) expect(ratio, label).toBeGreaterThanOrEqual(4.5);
		await host.keyboard.press('Escape');

		await host.locator('.toolbar-internalWidgetId--FogMenu .toolbar-button').click();
		await expect(host.locator('.fog-menu')).toBeVisible();
		const fog = await host.evaluate(contrasts, '.fog-menu .actions .dc-button__label');
		expect(fog.length).toBe(3);
		for (const { label, ratio } of fog) expect(ratio, label).toBeGreaterThanOrEqual(4.5);
	});
}

test('/healthz answers 200 before the app, and the front page still comes from the app', async ({ built }) => {
	const health = await fetch(`${built}/healthz`);
	expect(health.status).toBe(200);
	expect(await health.text()).toBe('ok');
	const front = await fetch(built);
	expect(front.status).toBe(200);
	expect(await front.text()).toContain('<html');
});

test('/healthz answers 503 when the data folder cannot be written: the keys are not ready and the API is off', async ({ extraServers }) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-readonly-'));
	await fs.chmod(dir, 0o500);
	try {
		const url = await extraServers(await freePort(), { DATA_DIR: dir });
		await expect.poll(() => fetch(`${url}/healthz`).then((r) => r.status)).toBe(503);
		expect((await fetch(`${url}/portal-api/rooms`)).status).not.toBe(200);
	} finally {
		await fs.chmod(dir, 0o700);
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('PUBLIC_PORTAL_HUB_URL: the page talks to the hub it names, and a session lives there', async ({
	participant,
	extraServers
}) => {
	const pagePort = await freePort();
	const hubPort = await freePort();
	const pageOrigin = `http://127.0.0.1:${pagePort}`;
	// The hub allows the page's origin, as the README says; the page is told where the hub is.
	const hubUrl = await extraServers(hubPort, { CORS_ORIGIN: pageOrigin });
	const pageUrl = await extraServers(pagePort, { PUBLIC_PORTAL_HUB_URL: hubUrl });

	const host = await participant('host');
	const hubRequests = [];
	host.on('request', (r) => {
		if (r.url().includes('/portal-hub')) hubRequests.push(r.url());
	});
	await host.goto(pageUrl);
	await host.getByLabel('Your name').fill('Dana');
	await host.getByLabel('Table name').fill('Far Hub');
	await host.getByRole('button', { name: 'Create table' }).click();
	await expect(sessionEntry(host, 'End session')).toHaveCount(1);
	const invite = new URL(host.url());
	expect(invite.origin).toBe(pageOrigin);

	// Every hub request went to the hub's address, none to the page's own server.
	expect(hubRequests.length).toBeGreaterThan(0);
	expect(hubRequests.filter((u) => !u.startsWith(hubUrl))).toEqual([]);

	// The session exists on the hub server: a second player joins it through the hub server's own page.
	const ari = await participant('ari');
	await ari.goto(`${hubUrl}${invite.pathname}${invite.search}`);
	await ari.getByLabel('Your name').fill('Ari');
	await ari.getByRole('button', { name: 'Join table' }).click();
	await expect(sessionEntry(ari, 'Leave table')).toHaveCount(1);
});

test('HOME_SHARING: the host picks a way in when they invite, and the link they copy lets a friend join and nobody open a table', async ({
	participant,
	extraServers
}) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-home-'));
	try {
		const { PATH, state } = await pathWithFakes(path.join(dir, 'bin'));
		const url = await extraServers(await freePort(), { HOME_SHARING: 'on', DATA_DIR: path.join(dir, 'data'), PATH });
		const host = await participant('host');
		await host.context().grantPermissions(['clipboard-read', 'clipboard-write']);
		await host.goto(url);
		// The front page has a link to the settings, and nothing of them.
		await expect(host.getByRole('link', { name: 'Settings' })).toBeVisible();
		await expect(host.locator('[data-sharing]')).toHaveCount(0);
		await host.getByLabel('Your Name').fill('Dana');
		await host.getByLabel('Table Name').fill('Friday Game');
		await host.getByRole('button', { name: 'Create table' }).click();
		await host.getByRole('button', { name: 'Copy invite link' }).click();
		const dialog = host.getByRole('dialog', { name: 'Invite your friends' });
		await dialog.getByRole('button', { name: 'Use a quick link' }).click();
		await dialog.getByRole('button', { name: 'Copy invite link' }).click();
		const invite = new URL(await host.evaluate(() => navigator.clipboard.readText()));
		expect(invite.origin).toBe('https://quiet-lamp-river-1.trycloudflare.com');

		// What the service does with a request for that address: it brings it to the door.
		const door = await fs.readFile(path.join(state, 'door'), 'utf8');
		const ari = await participant('ari');
		await ari.goto(door + invite.pathname + invite.search);
		await ari.getByLabel('Your Name').fill('Ari');
		await ari.getByRole('button', { name: 'Join table' }).click();
		await expect(sessionEntry(ari, 'Leave table')).toHaveCount(1);

		const stranger = await participant('stranger');
		await stranger.goto(door);
		await expect(stranger.getByRole('heading', { name: 'You need an invite link' })).toBeVisible();
		await expect(stranger.getByRole('button', { name: 'Create table' })).toBeHidden();
		await stranger.goto(`${door}/settings`);
		await expect(stranger.getByRole('heading', { name: 'Sign-in', exact: true })).toBeVisible();
		await expect(stranger.getByText('Playing online')).toHaveCount(0);
		const socket = connectClient(door, { path: '/portal-hub', forceNew: true, transports: ['websocket'] });
		const said = await new Promise((resolve) => {
			socket.once('connect', () => socket.emit('createSession', { name: 'x', player: { name: 'Eve' } }));
			socket.once('sessionCreated', () => resolve('created'));
			socket.once('error', (e) => resolve(e.message));
		});
		socket.close();
		expect(said).toBe('Only the host can create a table here. Ask them for an invite link.');

		// The settings page turns it off, and the address is gone from the next link.
		const again = await host.context().newPage();
		await again.goto(`${url}/settings`);
		await expect(again.getByText(invite.origin)).toBeVisible();
		// It is asked first, in the same place; the keyboard is on Cancel, which leaves the address up
		const stop = again.getByRole('button', { name: 'Stop sharing' });
		await stop.click();
		await expect(again.getByText('Everyone who came by your address loses the connection.')).toBeVisible();
		await expect(again.getByRole('button', { name: 'Cancel' })).toBeFocused();
		await again.getByRole('button', { name: 'Cancel' }).click();
		await expect(again.getByText(invite.origin)).toBeVisible();
		await expect(stop).toBeFocused();
		await stop.click();
		await stop.click();
		await expect(again.getByRole('button', { name: 'Use a quick link' })).toBeVisible();
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});

test('HOME_SHARING with no DATA_DIR: there is nothing to share with, and the page asks once', async ({ extraServers, participant }) => {
	const url = await extraServers(await freePort(), { HOME_SHARING: 'on', DATA_DIR: '' });
	const page = await participant('dana');
	let asked = 0;
	page.on('request', (r) => (asked += r.url().endsWith('/portal-api/sharing') ? 1 : 0));
	await page.goto(url);
	await expect(page.getByRole('button', { name: 'Create table' })).toBeVisible();
	await page.waitForTimeout(3000);
	expect(asked).toBe(1);
	await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
});

test('ADDRESS_HEADER: the client address is the last value of that header, and the header means nothing when it is not set', async ({
	extraServers
}) => {
	const withHeader = await extraServers(await freePort(), { ADDRESS_HEADER: 'X-Forwarded-For' });
	const without = await extraServers(await freePort());
	/** Create a session from a socket that sends `forwarded`; resolves with what the hub said. */
	const create = async (url, forwarded) => {
		const socket = connectClient(url, {
			path: '/portal-hub',
			forceNew: true,
			transports: ['websocket'],
			extraHeaders: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded }
		});
		const said = await new Promise((resolve) => {
			socket.once('connect', () => socket.emit('createSession', { name: 'x', player: { name: 'Dana' } }));
			socket.once('sessionCreated', () => resolve('created'));
			socket.once('error', (e) => resolve(e));
		});
		socket.close();
		return said;
	};
	// Ten sessions are the default allowance of one address: here, the last value, whatever the first says.
	for (let i = 0; i < 10; i++) expect(await create(withHeader, `10.0.0.${i}, 203.0.113.7`)).toBe('created');
	const refused = await create(withHeader, '10.0.0.99, 203.0.113.7');
	expect(refused).toMatchObject({ action: 'createSession', retryAfterMs: expect.any(Number) });
	expect(await create(withHeader, '10.0.0.99, 203.0.113.8')).toBe('created');
	// No header, or an empty one: the connection's own address, the one a header naming it also gives.
	for (let i = 0; i < 7; i++) expect(await create(withHeader, '10.0.0.1, 127.0.0.1')).toBe('created');
	for (const none of [undefined, '', ' , ']) expect(await create(withHeader, none)).toBe('created');
	expect(await create(withHeader, undefined)).toMatchObject({ action: 'createSession' });
	expect(await create(withHeader, '')).toMatchObject({ action: 'createSession' });
	// Without the variable the header is not read: all of these are the connection's own address.
	for (let i = 0; i < 10; i++) expect(await create(without, `10.0.0.${i}`)).toBe('created');
	expect(await create(without, '10.0.0.99')).toMatchObject({ action: 'createSession' });
});

test('PORTAL_AUTH_SECRET: a token makes a signed-in user, no token is a guest, a token that fails is refused, and a page joins as a guest', async ({
	participant,
	built
}) => {
	/** A raw client; resolves once connected. */
	const connect = async (auth) => {
		const socket = connectClient(built, { path: '/portal-hub', forceNew: true, transports: ['websocket'], auth });
		await new Promise((resolve, reject) => {
			socket.once('connect', resolve);
			socket.once('connect_error', reject);
		});
		return socket;
	};
	const answer = (socket, event, ...also) =>
		new Promise((resolve) => {
			socket.once(event, resolve);
			for (const other of also) socket.once(other, resolve);
		});
	const adaToken = createPortalToken({ id: 'site-user-ada', name: 'Ada' }, AUTH_SECRET);
	const sockets = [];
	try {
		// A connection whose handshake carries a token for Ada creates a session and is named "Ada", whatever the form said.
		const ada = await connect({ token: adaToken });
		sockets.push(ada);
		const rosters = [];
		ada.on('playersUpdated', (roster) => rosters.push(roster));
		const created = answer(ada, 'sessionCreated');
		ada.emit('createSession', { name: 'Friday Game', player: { name: 'not Ada' } });
		const host = await created;
		expect(host.player).toMatchObject({ name: 'Ada', host: true });

		// A second connection with a token for the same id has the same seat.
		const second = await connect({ token: createPortalToken({ id: 'site-user-ada', name: 'Ada' }, AUTH_SECRET) });
		sockets.push(second);
		const rejoined = answer(second, 'sessionJoined');
		second.emit('joinSession', { sessionId: host.sessionId, player: { name: 'someone else' } });
		expect(await rejoined).toMatchObject({ rejoined: true, player: { id: host.player.id, name: 'Ada', host: true } });

		// A connection with no token, or with `token: null`, is a guest, under the name it sends.
		const guests = [];
		for (const [label, auth] of [
			['no token', undefined],
			['null token', { token: null }]
		]) {
			const socket = await connect(auth);
			sockets.push(socket);
			const joined = answer(socket, 'sessionJoined');
			socket.emit('joinSession', { sessionId: host.sessionId, player: { name: `Guest ${label}` } });
			const payload = await joined;
			expect(payload.player.name).toBe(`Guest ${label}`);
			expect(payload.player.id).not.toBe(host.player.id);
			expect(payload.rejoined).toBe(false);
			guests.push(payload.player.name);
		}

		// A token that fails is refused, not turned into a guest: another secret, a damaged token, an expired one, and values that are no token.
		const now = Math.floor(Date.now() / 1000);
		const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
		const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'site-user-ada', name: 'Ada', iat: now - 7200, exp: now - 3600 })}`;
		const expired = `${body}.${createHmac('sha256', AUTH_SECRET).update(body).digest('base64url')}`;
		for (const [label, token] of [
			['another secret', createPortalToken({ id: 'site-user-ada', name: 'Ada' }, 'another secret')],
			['a damaged token', adaToken.slice(0, -2) + 'xx'],
			['an expired token', expired],
			['an empty token', ''],
			['a number', 5]
		]) {
			await expect(connect({ token }), label).rejects.toMatchObject({ message: 'Authentication failed' });
		}
		// Positive control: a fresh token is accepted.
		sockets.push(await connect({ token: adaToken }));

		// A browser page is a guest too: it is asked for a name, joins under it, and what the hub sends it names the user and the other guests.
		const page = await participant('pia');
		const received = [];
		page.on('websocket', (ws) => ws.on('framereceived', (frame) => received.push(String(frame.payload))));
		await page.goto(`${built}/?mode=join&session=${host.sessionId}`);
		await page.getByLabel('Your name').fill('Pia');
		await page.getByRole('button', { name: 'Join table' }).click();
		await expect(sessionEntry(page, 'Leave table')).toHaveCount(1);
		const joinedFrame = received.find((f) => f.startsWith('42["sessionJoined"'));
		const view = JSON.parse(joinedFrame.slice(2))[1];
		expect(view.player.name).toBe('Pia');
		expect(view.host.name).toBe('Ada');
		expect(view.players.map((p) => p.name).sort()).toEqual([...guests, 'Pia'].sort());
		// and the others are told about the page
		await expect
			.poll(() => rosters.at(-1)?.players.map((p) => p.name).sort())
			.toEqual([...guests, 'Pia'].sort());
	} finally {
		for (const socket of sockets) socket.close();
	}
});

test('PORTAL_AUTH_SECRET of only spaces is no secret: there is no hook, so a token that no secret signed is not refused', async ({
	extraServers
}) => {
	const connect = (url, auth) =>
		new Promise((resolve) => {
			const socket = connectClient(url, { path: '/portal-hub', forceNew: true, transports: ['websocket'], auth });
			socket.once('connect', () => resolve({ socket }));
			socket.once('connect_error', (error) => {
				socket.close();
				resolve({ error });
			});
		});
	const blank = await extraServers(await freePort(), { PORTAL_AUTH_SECRET: '   ' });
	const set = await extraServers(await freePort(), { PORTAL_AUTH_SECRET: 'a secret' });
	// positive control: with a secret the same handshake is refused
	const refused = await connect(set, { token: 'not a token' });
	expect(refused.error?.message).toBe('Authentication failed');
	// no secret, no hook: the handshake is not looked at
	const accepted = await connect(blank, { token: 'not a token' });
	try {
		expect(accepted.error).toBeUndefined();
		expect(accepted.socket.connected).toBe(true);
	} finally {
		accepted.socket?.close();
	}
});
