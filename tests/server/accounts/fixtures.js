import { io as connectClient } from 'socket.io-client';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startHub } from '../fixtures.js';
import { tmpDir } from '../storeFixtures.js';

export const BASE = '/api';
export const ORIGIN = 'http://portal.test';

/** A stand-in for a provider's module (accounts/google.js, itch.js): nothing reaches the network. `who` is what it says the person is. */
export function stubProvider(who = { subject: 'sub-1', name: 'Alice' }) {
	const stub = {
		who: /** @type {{ subject: string, name: string }|null} */ (who),
		/** @type {Array<Record<string, any>>} */
		finished: [],
		/** @type {Array<Record<string, any>>} */
		started: [],
		/** Held while a callback is in flight: set to a promise to stop `finish` until it is released. */
		gate: /** @type {Promise<void>|null} */ (null),
		start(/** @type {any} */ of) {
			stub.started.push(of);
			return `https://provider.test/authorize?client_id=${of.settings.clientId}&state=${of.state}&code_challenge=${of.challenge}&redirect_uri=${encodeURIComponent(of.redirectUri)}`;
		},
		async finish(/** @type {any} */ of) {
			stub.finished.push(of);
			if (stub.gate) await stub.gate;
			return stub.who;
		}
	};
	return stub;
}

/**
 * A hub with a data folder (so accounts can be kept) and stand-in providers, its HTTP API as `call`, and sockets that carry a cookie.
 * @param {Record<string, any>} [options] createPortalServer's options
 * @param {{ google?: ReturnType<typeof stubProvider>, itch?: ReturnType<typeof stubProvider>, directory?: string }} [stubs]
 */
export async function startAccounts(options = {}, stubs = {}) {
	const directory = stubs.directory ?? (await tmpDir());
	const google = stubs.google ?? stubProvider({ subject: 'g-1', name: 'Alice' });
	const itch = stubs.itch ?? stubProvider({ subject: '7', name: 'Ito' });
	const t = await startHub({ storage: createFileStorage(directory), accounts: { clients: { google, itch } }, ...options });
	await t.hub.ready;
	const operator = t.hub.operatorKey;

	/**
	 * One request as a browser makes it. `as: 'person'` is the page's `X-Portal-As`. Answers the status, the JSON body (if any), the
	 * `Location` of a redirect and every cookie set, by name.
	 */
	async function http(method, path, { body, cookie, origin = ORIGIN, authorization, as, address, headers: more = {} } = {}) {
		const headers = { ...more };
		if (body !== undefined) headers['content-type'] = 'application/json';
		if (cookie) headers.cookie = cookie;
		if (origin) headers.origin = origin;
		if (authorization) headers.authorization = authorization;
		if (as) headers['x-portal-as'] = as;
		const response = await t.hub.handler(new Request(`${ORIGIN}${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' }), { base: BASE, address });
		const text = await response.text();
		const set = response.headers.getSetCookie();
		return {
			status: response.status,
			body: text.startsWith('{') ? JSON.parse(text) : undefined,
			location: response.headers.get('location'),
			set,
			cookies: Object.fromEntries(set.map((c) => [c.split('=')[0], c.split(';')[0]]))
		};
	}
	const asOperator = (method, path, body) => http(method, path, { body, authorization: `Bearer ${operator}` });

	/** The operator turns a provider on. */
	const turnOn = async (provider = 'google', fields = provider === 'google' ? { clientId: 'gid', clientSecret: 'gsecret-value' } : { clientId: 'iid' }) => {
		const r = await asOperator('PUT', `/accounts/providers/${provider}`, fields);
		if (r.status !== 200) throw new Error(JSON.stringify(r));
		return r;
	};

	/** The whole sign-in as a browser makes it; resolves the cookie that is the person's session. */
	async function signIn(provider = 'google', { next = '/tables', code = 'code-1' } = {}) {
		const started = await http('GET', `/accounts/${provider}/start?next=${encodeURIComponent(next)}`);
		const state = new URL(/** @type {string} */ (started.location)).searchParams.get('state');
		const back = await http('GET', `/accounts/${provider}/callback?code=${code}&state=${state}`, { cookie: started.cookies.portal_oauth });
		if (!back.cookies.portal_person) throw new Error(`no sign-in: ${back.status} ${back.location}`);
		return { cookie: back.cookies.portal_person, started, back, state };
	}

	/** A socket with a cookie (a signed-in person's), or none (a guest). */
	async function connect(cookie, auth) {
		const socket = connectClient(t.url, { path: '/portal-hub', forceNew: true, reconnection: false, transports: ['websocket'], auth, extraHeaders: cookie ? { cookie } : {} });
		sockets.push(socket);
		socket.log = [];
		socket.onAny((event, ...args) => socket.log.push({ event, args }));
		await new Promise((resolve, reject) => {
			socket.once('connect', resolve);
			socket.once('connect_error', reject);
		});
		return socket;
	}
	const sockets = [];
	return {
		...t,
		directory,
		google,
		itch,
		operator,
		http,
		asOperator,
		turnOn,
		signIn,
		connect,
		async close() {
			for (const s of sockets) s.disconnect();
			await t.hub.flush();
			await t.close();
		}
	};
}
