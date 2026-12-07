import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import { test as base, expect } from './helpers/fixtures.js';
import { toasts } from './helpers/portal.js';

/** A free port: ask the system for one and give it back. */
function freePort() {
	return new Promise((resolve) => {
		const probe = net.createServer().listen(0, '127.0.0.1', () => {
			const { port } = /** @type {import('node:net').AddressInfo} */ (probe.address());
			probe.close(() => resolve(port));
		});
	});
}

/** The built app behind the real server.js, on a free port. One per worker. */
const test = base.extend({
	built: [
		// eslint-disable-next-line no-empty-pattern
		async ({}, use) => {
			execFileSync('npx', ['vite', 'build'], { stdio: 'ignore', timeout: 120_000 });
			const port = await freePort();
			const server = spawn('node', ['server.js'], {
				env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
				stdio: 'ignore'
			});
			const url = `http://127.0.0.1:${port}`;
			await expect
				.poll(() => fetch(url).then((r) => r.ok, () => false), { timeout: 30_000 })
				.toBe(true);
			await use(url);
			server.kill('SIGTERM');
			await new Promise((resolve) => server.once('exit', resolve));
			// What the build left behind.
			await fs.rm('build', { recursive: true, force: true });
			await fs.rm('.svelte-kit/output', { recursive: true, force: true });
		},
		{ scope: 'worker', timeout: 150_000 }
	]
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
