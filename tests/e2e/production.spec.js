import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import { io as connectClient } from 'socket.io-client';
import { test as base, expect } from './helpers/fixtures.js';
import { layoutProblems, toasts } from './helpers/portal.js';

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
			const server = await startServer(await freePort());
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
	await host.getByLabel('Your Name').fill('Dana');
	await host.getByLabel('Portal Name').fill('Friday Game');
	await host.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(host.getByRole('button', { name: 'End Session' })).toBeVisible();
	await expect(host).toHaveURL(/\?mode=join&session=[\w-]{16}$/);

	const ari = await participant('ari');
	await ari.goto(host.url());
	await ari.getByLabel('Your Name').fill('Ari');
	await ari.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(ari.getByRole('button', { name: 'Leave Session' })).toBeVisible();

	await ari.getByRole('button', { name: 'Roll Dice', exact: true }).click();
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
	await host.getByLabel('Your Name').fill('Dana');
	await host.getByLabel('Portal Name').fill('Friday Game');
	await host.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(host.getByRole('button', { name: 'End Session' })).toBeVisible();
	const ari = await participant('ari');
	await ari.goto(host.url());
	await ari.getByLabel('Your Name').fill('Ari');
	await ari.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(ari.getByRole('button', { name: 'Leave Session' })).toBeVisible();

	for (let width = 1280; width >= 375; width -= 10) {
		for (const page of [host, ari]) {
			await page.setViewportSize({ width, height: 700 });
			await expect
				.poll(async () => (await layoutProblems(page)).problems, { message: `at ${width} px`, timeout: 3000 })
				.toEqual([]);
		}
	}
});

test('/healthz answers 200 before the app, and the front page still comes from the app', async ({ built }) => {
	const health = await fetch(`${built}/healthz`);
	expect(health.status).toBe(200);
	expect(await health.text()).toBe('ok');
	const front = await fetch(built);
	expect(front.status).toBe(200);
	expect(await front.text()).toContain('<html');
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
	await host.getByLabel('Your Name').fill('Dana');
	await host.getByLabel('Portal Name').fill('Far Hub');
	await host.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(host.getByRole('button', { name: 'End Session' })).toBeVisible();
	const invite = new URL(host.url());
	expect(invite.origin).toBe(pageOrigin);

	// Every hub request went to the hub's address, none to the page's own server.
	expect(hubRequests.length).toBeGreaterThan(0);
	expect(hubRequests.filter((u) => !u.startsWith(hubUrl))).toEqual([]);

	// The session exists on the hub server: a second player joins it through the hub server's own page.
	const ari = await participant('ari');
	await ari.goto(`${hubUrl}${invite.pathname}${invite.search}`);
	await ari.getByLabel('Your Name').fill('Ari');
	await ari.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(ari.getByRole('button', { name: 'Leave Session' })).toBeVisible();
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
