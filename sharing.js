/**
 * Sharing from home (docs/home.md): a Portal on someone's own computer, reached by friends over the internet with nothing to
 * install and no router to set up. The host picks a service on the front page; this file runs that service's own program and says
 * how far it is.
 *
 * What comes from the internet comes in by a door of its own, a second listener only that program reaches. The door names the
 * visitor in a header, and the rest of the server treats a request with it as a visitor's: a visitor joins tables, and only the
 * computer itself opens them and turns sharing on or off.
 */

import { spawn } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import { once } from 'node:events';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** Set by the door on everything that comes through it: the visitor's address. */
const VISITOR = 'x-portal-visitor';
const RETRY_MS = 10_000;
/** How long a new address may take to be known, before it is given out all the same: where the question gets no true answer. */
const KNOWN_MS = 60_000;

/**
 * Whether a request is the host's: from a browser on this computer, which is where the Portal's port is published. The name is
 * checked too, so another site's page cannot reach the Portal under a name of its own that leads to this computer.
 * @param {http.IncomingHttpHeaders} headers
 */
export const isHost = (headers) => headers[VISITOR] === undefined && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(headers.host ?? '');

/**
 * Run a program until it ends. Rejects when it fails or cannot be started, and once it has ended when `signal` stops it.
 * @param {string} command @param {string[]} args
 * @param {{ signal: AbortSignal, heard?: (text: string) => void }} options - `heard` is given all it has printed so far
 * @returns {Promise<void>}
 */
function run(command, args, { signal, heard = () => {} }) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { signal, stdio: ['ignore', 'pipe', 'pipe'] });
		let text = '';
		for (const stream of [child.stdout, child.stderr]) {
			stream.on('data', (chunk) => {
				text = (text + chunk).slice(-10_000);
				heard(text);
			});
		}
		child.on('error', (e) => e.name !== 'AbortError' && reject(e));
		child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} ended (${code}): ${text.slice(-500).trim()}`))));
	});
}

/** @param {string} url */
const answers = (url) => fetch(url, { signal: AbortSignal.timeout(20_000) }).then((r) => r.ok, () => false);

/**
 * Whether the internet knows a new name. It is asked of the servers of its own zone: any other resolver would remember a "no", for the
 * host and for friends on the same network, long after the name is known.
 * @param {string} hostname
 */
async function known(hostname) {
	const resolver = new Resolver({ timeout: 2000, tries: 1 });
	try {
		const servers = await resolver.resolveNs(hostname.split('.').slice(-2).join('.'));
		resolver.setServers((await Promise.all(servers.map((name) => resolver.resolve4(name)))).flat());
		return (await resolver.resolve4(hostname)).length > 0;
	} catch {
		return false;
	}
}

/**
 * @typedef {{ state: 'starting'|'sign-in'|'approve'|'on', url?: string, link?: string }} Progress
 * @typedef {{ port: number, portal: number, dir: string, start: (command: string, args: string[], heard?: (text: string) => void) => Promise<void>, tell: (progress: Progress) => void, signal: AbortSignal, known: (hostname: string) => Promise<boolean> }} Run
 *   `port`: the door's; `portal`: the Portal's own; `dir`: where the service keeps what it must remember; `start`: `run`, stopped with this run
 */

/** A Cloudflare quick tunnel: no account, and another address each time the program starts. @param {Run} deps */
async function cloudflare({ port, start, tell, signal, known }) {
	let metrics = '';
	const tunnel = start('cloudflared', ['tunnel', '--no-autoupdate', '--grace-period', '0s', '--metrics', '127.0.0.1:0', '--url', `http://127.0.0.1:${port}`], (text) => {
		metrics ||= /metrics server on (127\.0\.0\.1:\d+)/.exec(text)?.[1] ?? '';
	});
	const watch = async () => {
		let [since, found] = [0, false];
		for (;;) {
			await sleep(1000, undefined, { signal });
			if (!metrics) continue;
			// Not ready again: the connection is lost, and the program takes it up again at the same address.
			if (!(await answers(`http://${metrics}/ready`))) {
				tell({ state: 'starting' });
				continue;
			}
			const { hostname } = await (await fetch(`http://${metrics}/quicktunnel`)).json();
			since ||= Date.now();
			// A link opened before its name is known fails, and goes on failing on that network for a while: it is given out after that
			found ||= (await known(hostname)) || Date.now() - since > KNOWN_MS;
			tell(found ? { state: 'on', url: `https://${hostname}` } : { state: 'starting' });
		}
	};
	await Promise.race([tunnel, watch()]);
}

/** Tailscale Funnel: a free account, asked for once, and the same address from then on. @param {Run} deps */
async function tailscale({ port, portal, dir, start, tell, signal }) {
	// Not in the data folder: a folder of the computer mounted there may not hold a socket.
	const socket = path.join(await mkdtemp(path.join(os.tmpdir(), 'portal-')), 'tailscaled.sock');
	const daemon = start('tailscaled', ['--tun=userspace-networking', `--statedir=${path.join(dir, 'tailscale')}`, `--socket=${socket}`]);
	/** The newest link of Tailscale's own a command printed. @param {string} text */
	const linkIn = (text) => text.match(/https:\/\/login\.tailscale\.com\/[^\s"]+/g)?.at(-1);
	const steps = async () => {
		while (!existsSync(socket)) await sleep(200, undefined, { signal });
		let link = '';
		// Ends at once for a computer that is signed in, also after a restart.
		const up = start('tailscale', [`--socket=${socket}`, 'up', '--json', '--hostname=dimm-city-portal', '--accept-dns=false'], (text) => {
			link = linkIn(text) ?? '';
			if (link) tell({ state: 'sign-in', link });
		});
		// With no internet it says nothing and waits for ever.
		const silence = sleep(30_000, undefined, { signal }).then(() => (link ? up : Promise.reject(new Error('No answer from Tailscale'))));
		await Promise.race([up, silence]);
		tell({ state: 'starting' });
		// Tailscale hands what the person's other devices send to a port of this computer on as if this computer had sent it, which
		// would make them the host. What they send to the Portal's port goes to the door in its place. Tailscale keeps this over a restart.
		await start('tailscale', [`--socket=${socket}`, 'serve', '--bg', `--http=${portal}`, `http://127.0.0.1:${port}`]);
		/** @type {PromiseWithResolvers<string>} */
		const address = Promise.withResolvers();
		// Runs as long as the address is public. The first time it prints a link where the person allows that, and waits for it.
		const funnel = start('tailscale', [`--socket=${socket}`, 'funnel', String(port)], (text) => {
			const url = /https:\/\/[^\s/]+\.ts\.net/.exec(text)?.[0];
			const link = linkIn(text);
			if (url) address.resolve(url);
			else if (link) tell({ state: 'approve', link });
		});
		await Promise.race([funnel, address.promise.then(watch)]);
	};
	/** A new address takes a while to be known and to have its certificate: it is on once it answers. @param {string} url */
	const watch = async (url) => {
		tell({ state: 'starting', url });
		for (let on = false, misses = 0; misses < 3; await sleep(on ? 30_000 : 5000, undefined, { signal })) {
			if (await answers(`${url}/healthz`)) {
				on = true;
				misses = 0;
				tell({ state: 'on', url });
			} else if (on) misses++;
		}
		// Starting again keeps the address, and asks for a sign-in when the last one has run out (after 180 days).
		throw new Error(`${url} stopped answering`);
	};
	await Promise.race([daemon, steps()]);
}

/** `header`: where the service puts the visitor's address, always setting it itself. */
const SERVICES = {
	cloudflare: { name: 'Cloudflare', header: 'cf-connecting-ip', share: cloudflare },
	tailscale: { name: 'Tailscale', header: 'x-forwarded-for', share: tailscale }
};
/** @typedef {keyof typeof SERVICES} Service */

/**
 * @param {{ server: http.Server, dir: string, isKnown?: typeof known }} options - the Portal's own server, and the data folder, which
 *   remembers the choice; `isKnown`: in place of `known`, for a test with no network
 */
export async function createSharing({ server, dir, isKnown = known }) {
	const file = path.join(dir, 'sharing.json');
	/** @type {{ service: Service|null, state: 'off'|Progress['state'], url?: string, link?: string, error?: string }} */
	let status = { service: null, state: 'off' };
	let stopping = new AbortController();
	let running = Promise.resolve();

	const door = http.createServer();
	for (const event of ['request', 'upgrade']) {
		door.on(event, (req, ...rest) => {
			req.headers[VISITOR] = String((status.service && req.headers[SERVICES[status.service].header]) || 'unknown');
			server.emit(event, req, ...rest);
		});
	}
	await new Promise((resolve) => door.listen(0, '127.0.0.1', () => resolve(undefined)));
	const { port } = /** @type {import('node:net').AddressInfo} */ (door.address());

	/** Keep a service running until it is stopped. @param {Service} service @param {AbortSignal} stop */
	async function keep(service, stop) {
		const { name, share } = SERVICES[service];
		while (!stop.aborted) {
			const over = new AbortController();
			const signal = AbortSignal.any([stop, over.signal]);
			/** @type {Promise<void>[]} */
			const programs = [];
			const start = (/** @type {string} */ command, /** @type {string[]} */ args, /** @type {((text: string) => void)|undefined} */ heard) => {
				const program = run(command, args, { signal, heard });
				programs.push(program);
				return program;
			};
			try {
				// The choice kept from before is taken up before the Portal listens.
				if (!server.listening) await once(server, 'listening', { signal });
				const portal = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
				await share({ port, portal, dir, start, signal, known: isKnown, tell: (progress) => !signal.aborted && (status = { service, ...progress }) });
				throw new Error(`${name} ended`);
			} catch (e) {
				if (!stop.aborted) {
					console.error('Sharing stopped, and starts again', e);
					status = { service, state: 'starting', error: `${name} cannot be reached right now. Check this computer’s internet connection. Trying again…` };
				}
			}
			over.abort();
			await Promise.allSettled(programs);
			await sleep(RETRY_MS, undefined, { signal: stop }).catch(() => {});
		}
	}

	/** Share with a service in place of the one before, or with none. @param {Service|null} service */
	async function choose(service) {
		stopping.abort();
		stopping = new AbortController();
		const { signal } = stopping;
		status = service ? { service, state: 'starting' } : { service: null, state: 'off' };
		running = running.then(() => (service ? keep(service, signal) : undefined));
		if (service) await mkdir(dir, { recursive: true }).then(() => writeFile(file, JSON.stringify({ service })));
		else await rm(file, { force: true });
	}

	const before = await readFile(file, 'utf8').then(JSON.parse, () => null);
	if (Object.hasOwn(SERVICES, before?.service)) await choose(before.service);

	return {
		/** The visitor's address, or undefined for what did not come through the door. @param {http.IncomingHttpHeaders} headers */
		visitor: (headers) => /** @type {string|undefined} */ (headers[VISITOR]),
		/**
		 * `GET` says how far sharing is, `PUT` with a service turns it on, `DELETE` turns it off. A visitor is told only that they are one.
		 * @param {http.IncomingMessage} req @param {http.ServerResponse} res
		 */
		async answer(req, res) {
			const reply = (/** @type {number} */ code, /** @type {object} */ body) => {
				res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
				res.end(JSON.stringify(body));
			};
			const { method, headers } = req;
			if (!isHost(headers)) return method === 'GET' ? reply(200, { ok: true, visitor: true }) : reply(403, { ok: false, error: 'Only the computer that runs this Portal does that.' });
			if (method === 'GET') return reply(200, { ok: true, ...status });
			if (headers.origin !== `http://${headers.host}`) return reply(403, { ok: false, error: 'Do that on the Portal’s own page.' });
			const service = /** @type {Service} */ (new URL(req.url ?? '', 'http://localhost').searchParams.get('service'));
			if (method === 'PUT' && !Object.hasOwn(SERVICES, service)) return reply(400, { ok: false, error: 'No such service.' });
			if (method !== 'PUT' && method !== 'DELETE') return reply(405, { ok: false, error: 'That method is not used here.' });
			try {
				await choose(method === 'PUT' ? service : null);
				reply(200, { ok: true, ...status });
			} catch (e) {
				console.error('The choice could not be kept', e);
				reply(503, { ok: false, error: 'The choice could not be saved in the data folder.' });
			}
		},
		/** End what is running; the choice stays for the next start. */
		async stop() {
			stopping.abort();
			door.close();
			door.closeAllConnections();
			await running;
		}
	};
}
