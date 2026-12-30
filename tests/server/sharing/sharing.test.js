import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createSharing } from '../../../sharing.js';
import { pathWithFakes } from './fakes.js';

const PAGE = { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: 'portal_operator=test-session' };
const exists = (/** @type {string} */ file) => access(file).then(() => true, () => false);

/** @type {string} */
let folder;
/** @type {{ PATH: string, state: string }} */
let fakes;
/** @type {string|undefined} */
let realPath;
/** @type {Array<() => Promise<unknown>>} */
let cleanup;
/** Whether the internet knows the address of the quick link. */
let known = true;

/** A server with sharing, as server.js wires it; everything else answers what the request says of who sent it. */
async function start() {
	const server = http.createServer((req, res) => {
		if (req.url?.startsWith('/sharing')) return void sharing.answer(req, res, req.headers.cookie === PAGE.cookie);
		res.end(JSON.stringify({ visitor: sharing.visitor(req.headers) }));
	});
	const sharing = await createSharing({ server, dir: path.join(folder, 'data'), isKnown: async () => known });
	await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
	const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
	const stop = async () => {
		await sharing.stop();
		server.closeAllConnections();
		server.close();
	};
	cleanup.push(stop);
	/** `fetch` sets `Host` itself, so the requests are made by hand. @param {string} at @param {Record<string, string>} headers */
	const send = (method, at, headers = PAGE, to = `http://127.0.0.1:${port}`) =>
		new Promise((resolve, reject) => {
			const req = http.request(to + at, { method, headers }, async (res) => {
				let text = '';
				for await (const chunk of res) text += chunk;
				resolve({ status: res.statusCode, ...JSON.parse(text) });
			});
			req.on('error', reject).end();
		});
	/** Reads the status until it is as asked. @param {(s: any) => boolean} wanted */
	const until = async (wanted) => {
		for (let i = 0; i < 300; i++) {
			const s = await send('GET', '/sharing');
			if (wanted(s)) return s;
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		throw new Error(`still ${JSON.stringify(await send('GET', '/sharing'))}`);
	};
	return { send, until, stop, port };
}

beforeEach(async () => {
	folder = await mkdtemp(path.join(os.tmpdir(), 'sharing-'));
	fakes = await pathWithFakes(path.join(folder, 'bin'));
	realPath = process.env.PATH;
	process.env.PATH = fakes.PATH;
	cleanup = [];
	known = true;
});
afterEach(async () => {
	for (const stop of cleanup) await stop();
	process.env.PATH = realPath;
	await rm(folder, { recursive: true, force: true });
});
const flag = (/** @type {string} */ name) => writeFile(path.join(fakes.state, name), '');
const door = () => readFile(path.join(fakes.state, 'door'), 'utf8');

describe('sharing from home', () => {
	test('off until the host picks; a quick link is on by itself, and off again', async () => {
		const { send, until } = await start();
		assert.equal((await send('GET', '/sharing')).state, 'off');
		assert.equal((await send('PUT', '/sharing?service=cloudflare')).state, 'starting');
		assert.equal((await until((s) => s.state === 'on')).url, 'https://quiet-lamp-river-1.trycloudflare.com');
		assert.equal((await send('DELETE', '/sharing')).state, 'off');
		assert.equal(await exists(path.join(folder, 'data/sharing.json')), false);
	});

	test('a quick link is on, and in the invite links, once the internet knows its address', async () => {
		known = false;
		const { send, until } = await start();
		await send('PUT', '/sharing?service=cloudflare');
		await new Promise((resolve) => setTimeout(resolve, 2500));
		const { state, url } = await send('GET', '/sharing');
		assert.deepEqual([state, url], ['starting', undefined], 'nobody is given an address that does not lead here yet');
		known = true;
		assert.equal((await until((s) => s.state === 'on')).url, 'https://quiet-lamp-river-1.trycloudflare.com');
	});

	test('Tailscale: the sign-in link, then the link to allow the address, then the address', async () => {
		const { send, until } = await start();
		await send('PUT', '/sharing?service=tailscale');
		assert.equal((await until((s) => s.state === 'sign-in')).link, 'https://login.tailscale.com/a/0123456789abcdef');
		await flag('signed-in');
		assert.equal((await until((s) => s.state === 'approve')).link, 'https://login.tailscale.com/f/funnel?node=nFAKE');
		await flag('allowed');
		// Not on yet: the address does not answer (there is no such address).
		const s = await until((s) => !!s.url);
		assert.deepEqual([s.state, s.url, s.link], ['starting', 'https://dimm-city-portal.tail1234.ts.net', undefined]);
	});

	test('Tailscale: the host’s other devices are brought to the door, not to the Portal’s own port', async () => {
		await flag('signed-in');
		const { send, until, port } = await start();
		await send('PUT', '/sharing?service=tailscale');
		await until((s) => s.state === 'approve');
		assert.equal(await readFile(path.join(fakes.state, 'serve'), 'utf8'), `--bg --http=${port} ${await door()}`);
	});

	test('the choice outlives a restart', async () => {
		const first = await start();
		await first.send('PUT', '/sharing?service=cloudflare');
		await first.until((s) => s.state === 'on');
		await first.stop();
		const second = await start();
		assert.equal((await second.until((s) => s.state === 'on')).url, 'https://quiet-lamp-river-2.trycloudflare.com');
	});

	test('a service that cannot be reached is said in words, and can be stopped', async () => {
		await flag('no-internet');
		const { send, until } = await start();
		await send('PUT', '/sharing?service=cloudflare');
		assert.match((await until((s) => s.error)).error, /^Cloudflare cannot be reached right now/);
		assert.equal((await send('DELETE', '/sharing')).state, 'off');
	});

	test('a lost connection is not shown as on, and comes back at the same address', async () => {
		const { send, until } = await start();
		await send('PUT', '/sharing?service=cloudflare');
		const { url } = await until((s) => s.state === 'on');
		await flag('lost');
		await until((s) => s.state === 'starting');
		await rm(path.join(fakes.state, 'lost'));
		assert.equal((await until((s) => s.state === 'on')).url, url);
	});

	test('what comes through the door is a visitor, whatever it says it is', async () => {
		const { send, until } = await start();
		await send('PUT', '/sharing?service=cloudflare');
		await until((s) => s.state === 'on');
		const from = { host: PAGE.host, origin: PAGE.origin, 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '10.0.0.1', 'x-portal-visitor': '10.0.0.2' };
		assert.deepEqual(await send('GET', '/', from, await door()), { status: 200, visitor: '203.0.113.7' });
		assert.equal((await send('GET', '/sharing', from, await door())).status, 403);
		assert.equal((await send('GET', '/sharing', { ...from, cookie: PAGE.cookie }, await door())).status, 200);
		assert.equal((await send('DELETE', '/sharing', from, await door())).status, 403);
		assert.equal((await until(() => true)).state, 'on');
	});

	test('an administrator can enable sharing from the Portal’s own origin', async () => {
		const { send } = await start();
		for (const headers of [
			{ host: 'evil.example:3000', origin: 'http://evil.example:3000' }, // a name that leads to this computer (DNS rebinding)
			{ host: '192.168.1.20:3000', origin: 'http://192.168.1.20:3000' }, // another computer at home
			{ ...PAGE, origin: 'https://evil.example' },
			{ ...PAGE, origin: 'http://localhost:8080' },
			{ host: PAGE.host, cookie: PAGE.cookie }
		]) {
			assert.equal((await send('PUT', '/sharing?service=cloudflare', headers)).status, 403, JSON.stringify(headers));
		}
		assert.equal((await send('PUT', '/sharing?service=constructor')).status, 400);
		assert.equal((await send('GET', '/sharing')).state, 'off');
	});
});
