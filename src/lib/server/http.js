/**
 * The HTTP layer of the API: `(Request) => Promise<Response>`, for a SvelteKit `+server` file or Node's http server.
 * It works out who is calling (`identify`), turns the route into a command and its parameters, and calls `api`.
 * It decides nothing itself.
 */

import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MAX_FILE_BYTES } from './files.js';
import { MOVE_HOLD_MS } from './limits.js';
import { MAX_SIGNINS, SIGNIN_MS, createSignIns, hashToken } from './signins.js';
import { PERSON_COOKIE } from './accounts/routes.js';
import { readCookie, setCookie } from './accounts/oauth.js';

const MAX_BODY_BYTES = 1_100_000;
/** A room export or import holds the whole room in memory, as text and as values: one at a time, the others refused (M9). */
const MOVE_BUSY = 'Another room export or import is under way. Try again in a moment.';
/** The pieces an export is sent in: the slot is held until the last of them is taken. */
const MOVE_CHUNK = 64 * 1024;

/**
 * An export's text as a stream that calls `release` once, when it is read to the end, cancelled or failed, or `MOVE_HOLD_MS` after
 * it starts: a download not taken by then fails, so a reader that stops reading cannot hold every export and import.
 * @param {string} text @param {() => void} release
 */
function releasing(text, release) {
	const bytes = Buffer.from(text);
	let at = 0;
	/** @type {ReturnType<typeof setTimeout>|undefined} */
	let deadline;
	let held = true;
	const done = () => {
		clearTimeout(deadline);
		if (held) release();
		held = false;
	};
	return new ReadableStream({
		start(controller) {
			deadline = setTimeout(() => {
				controller.error(new Error('A room export was not taken in time.'));
				done();
			}, MOVE_HOLD_MS);
			deadline.unref?.(); // it keeps no process running
		},
		pull(controller) {
			if (at >= bytes.length) {
				controller.close();
				return done();
			}
			controller.enqueue(bytes.subarray(at, (at += MOVE_CHUNK)));
		},
		cancel: done
	}, { highWaterMark: 0 }); // a piece is made when it is asked for, so the end is reached when the client takes the last
}
/** A copy without the properties that are undefined: a request's JSON never has them. @param {Record<string, any>} o */
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const JSON_TYPE = { 'content-type': 'application/json' };

/** The built-in screens' sign-in: an HttpOnly cookie that stands for a credential held here, never in the page. */
const COOKIE = 'portal_session';
const LOGIN_MS = SIGNIN_MS;
const MAX_LOGINS = MAX_SIGNINS;
/** The kind of sign-in the operator key makes, kept by `signIns` (the file, when there is a data folder). */
const OPERATOR = 'operator';

/**
 * Serve the API from a Node `http` server: `(req, res) => Promise<boolean>`, true when the request was under `base` and is answered.
 * @param {(request: Request, options: { base: string, address?: string }) => Promise<Response>} handle
 * @param {string} base - such as `/portal-api`
 */
export function mountApi(handle, base) {
	return async (/** @type {import('node:http').IncomingMessage} */ req, /** @type {import('node:http').ServerResponse} */ res) => {
		const url = req.url ?? '';
		if (url !== base && !url.startsWith(`${base}/`) && !url.startsWith(`${base}?`)) return false;
		try {
			const headers = new Headers();
			for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, [value].flat().join(', '));
			const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
			const request = new Request(`http://${req.headers.host ?? 'localhost'}${url}`, { method: req.method, headers, body: hasBody ? /** @type {any} */ (req) : undefined, duplex: 'half' });
			const response = await handle(request, { base, address: req.socket.remoteAddress });
			res.writeHead(response.status, Object.fromEntries(response.headers));
			// Streamed, so a slow download is read as the client takes it, and one that is dropped cancels the body.
			if (response.body) await pipeline(Readable.fromWeb(/** @type {any} */ (response.body)), res);
			else res.end();
		} catch (e) {
			if (res.headersSent) {
				// A client that went away is no error; anything else after the answer began (an export not taken in time) is.
				if (!['ERR_STREAM_PREMATURE_CLOSE', 'ERR_STREAM_UNABLE_TO_PIPE'].includes(/** @type {any} */ (e)?.code)) console.error('Portal API response failed', e);
				return true;
			}
			console.error('Portal API request failed', e);
			res.writeHead(500, { 'content-type': 'application/json' });
			res.end('{"ok":false,"error":"Something went wrong."}');
		}
		return true;
	};
}

/**
 * A request's body, read only up to `max` bytes: null when it is longer, whatever its `content-length` says.
 * @param {Request} request
 * @param {number} max
 * @returns {Promise<Buffer|null>}
 */
async function bodyBytes(request, max) {
	if (!request.body) return Buffer.alloc(0);
	const reader = request.body.getReader();
	const chunks = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks);
}

/**
 * The origin the browser used for a request: its host, and https when the request came so or a proxy in front says so
 * (`X-Forwarded-Proto`). A page of another origin cannot set that header on a request it makes, so a write whose `Origin` is this
 * one comes from this origin's own page.
 * @param {Request} request @param {URL} url
 */
const ownOrigin = (request, url) => `${request.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https' ? 'https:' : url.protocol}//${url.host}`;

/**
 * @param {{ api: (command: string, caller: any, params: Record<string, any>) => Promise<Record<string, any>>, identify: (header: string|null) => Promise<any>, mayUpload: (command: string, caller: any, room: string) => Promise<{ status: number, error: string }|null>, portal: () => Record<string, any>, signInWait: (headers: Headers, address: string|undefined) => number, failedWait: (headers: Headers, address: string|undefined, take: boolean) => number, importBytes: number, accountRoutes?: (request: Request, parts: string[], where: { base: string, origin: string, address?: string }) => Promise<Response|null>, signIns?: ReturnType<typeof createSignIns>, operatorHeader?: () => string }} deps
 *   `mayUpload`: whether the caller may send a picture or a whole room to that table, asked before the body is read;
 *   `signInWait`: the milliseconds a sign-in from that client address must wait (0: none), the hub's address rate limit;
 *   `failedWait`: the same for a request that identified as nobody and named a credential or a table (`take` counts one);
 *   `signIns`: where the operator's sign-ins are kept (`signins.js`; in memory when none is given);
 *   `operatorHeader`: the `Authorization` value of the operator key, which an operator's sign-in stands for and `identify` checks again;
 *   `importBytes`: the most a room export of this Portal can be (`importLimit`, roomExport.js), what `PUT …/export` reads;
 *   `accountRoutes`: the sign-in's two navigations (accounts/routes.js), where accounts are on
 */
export function createApiHandler({ api, identify, mayUpload, portal, signInWait, failedWait, importBytes, accountRoutes, signIns = createSignIns(), operatorHeader = () => '' }) {
	/**
	 * A host link's sign-in: a random token (the cookie) to the `Authorization` value it stands for, which `identify` checks again on
	 * every request. The value is a credential, so it is kept in memory only and a restart ends these. The operator's sign-ins are
	 * `signIns`, which hold no credential: the operator key is the hub's own.
	 * @type {Map<string, { header: string, expires: number }>}
	 */
	const logins = new Map();
	/** Whether a room export or import is under way. */
	let moving = false;
	/** @param {Request} request */
	const tokenOf = (request) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(request.headers.get('cookie') ?? '')?.[1];
	/** The sign-in a request's cookie stands for: its token and the `Authorization` value to check again, or null. @param {Request} request @returns {Promise<{ token: string, header: string }|null>} */
	const loginOf = async (request) => {
		const token = tokenOf(request);
		if (!token) return null;
		const login = logins.get(token);
		if (login) return login.expires > Date.now() ? { token, header: login.header } : null;
		const found = await signIns.find(token);
		// The sign-in names the key it was made with (by its hash): a Portal whose key has changed since does not honour it.
		return found?.kind === OPERATOR && found.subject === hashToken(operatorHeader()) ? { token, header: operatorHeader() } : null;
	};

	/**
	 * Which of the cookies a browser holds stands for a request with no `Authorization`: a fixed rule, never the request's choice.
	 * The account's own addresses are the signed-in person's, the providers' the screen sign-in's (the operator). Elsewhere the screen
	 * sign-in wins where it can be the one meant: the operator's everywhere, a host link's at its own table. At any other table, and
	 * where there is no screen sign-in, the person. A person cookie is never more than the person.
	 * @param {string[]} parts @param {{ header: string }|null} login @param {string|undefined} personToken
	 * @returns {string|null} the `Authorization` value it stands for
	 */
	const byCookie = (parts, login, personToken) => {
		const person = personToken ? `Person ${personToken}` : null;
		if (parts[0] === 'accounts') return parts[1] === 'providers' ? (login?.header ?? null) : person;
		const hostOf = login?.header.startsWith('Seat ') ? login.header.slice(5).split(':')[0] : null;
		const meant = login && (hostOf === null || (parts[0] === 'rooms' && parts[1] === hostOf));
		return meant ? login.header : (person ?? login?.header ?? null);
	};

	/** @param {number} status @param {Record<string, any>} body @param {Record<string, string>} [headers] */
	const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { ...JSON_TYPE, 'cache-control': 'no-store', ...headers } });

	/**
	 * The command a route names, with the parameters its address gives; the methods the address takes when it does not
	 * take this one; or null for no such address.
	 * @param {string} method
	 * @param {string[]} parts - the path's segments
	 * @param {Record<string, any>} body
	 * @returns {{ command: string, params: Record<string, any> } | { allow: string } | null}
	 */
	function route(method, parts, body) {
		const [a, room, b, id, c, d] = parts;
		/** @param {Array<[string, string]>} table - method and command @param {Record<string, any>} [params] */
		const pick = (table, params = {}) => {
			const command = table.find(([m]) => m === method)?.[1];
			return command ? { command, params: { ...body, ...params } } : { allow: table.map(([m]) => m).join(', ') };
		};
		if (a === 'sites' && parts.length === 1) return pick([['POST', 'sites.create'], ['GET', 'sites.list']]);
		if (a === 'sites' && parts.length === 2) return pick([['DELETE', 'sites.revoke']], { site: room });
		if (a === 'accounts') {
			// A signed-in person's own commands, and the operator's settings for the providers (docs/accounts.md).
			if (room === 'me' && parts.length === 2) return pick([['GET', 'account.get'], ['PATCH', 'account.rename'], ['DELETE', 'account.signout']]);
			if (room === 'claim' && parts.length === 2) return pick([['POST', 'account.claim']]);
			if (room === 'rooms' && parts.length === 2) return pick([['GET', 'rooms.list']]);
			if (room === 'providers' && parts.length === 2) return pick([['GET', 'providers.list']]);
			if (room === 'providers' && parts.length === 3) return pick([['PUT', 'providers.put'], ['DELETE', 'providers.delete']], { provider: b });
			return null;
		}
		if (a !== 'rooms') return null;
		if (parts.length === 1) return pick([['GET', 'rooms.list']]);
		if (parts.length === 2) return pick([['PUT', 'rooms.put'], ['GET', 'rooms.get'], ['PATCH', 'rooms.close'], ['DELETE', 'rooms.delete']], { room });
		if (b === 'events' && parts.length === 3) return pick([['GET', 'events.read']], { room });
		if (b === 'export' && parts.length === 3) return pick([['GET', 'rooms.export'], ['PUT', 'rooms.import']], { room });
		if (b === 'sittings' && parts.length === 3) return pick([['POST', 'sittings.start']], { room });
		if (b === 'sittings' && parts.length === 4) return pick([['PATCH', 'sittings.change']], { room, sitting: id });
		if (b === 'sittings' && c === 'ack' && parts.length === 5) return pick([['POST', 'sittings.ack']], { room, sitting: id });
		if (b === 'sittings' && c === 'gifts' && parts.length === 5) return pick([['PUT', 'gifts.put']], { room, sitting: id });
		if (b === 'sittings' && c === 'gifts' && parts[6] === 'give' && parts.length === 7) return pick([['POST', 'gifts.give']], { room, sitting: id, gift: d });
		if (b === 'sittings' && c === 'record' && parts.length === 5) return pick([['GET', 'records.header']], { room, sitting: id });
		if (b === 'sittings' && c === 'record' && d === 'operations' && parts.length === 6) return pick([['GET', 'records.operations']], { room, sitting: id });
		if (b === 'files' && parts.length === 4) return pick([['PUT', 'files.put'], ['GET', 'files.get'], ['DELETE', 'files.delete']], { room, file: id });
		if (b === 'seats' && parts.length === 4) return pick([['PUT', 'seats.put'], ['DELETE', 'seats.delete']], { room, seat: id });
		if (b === 'seats' && c === 'invite' && parts.length === 5) return pick([['POST', 'seats.invite']], { room, seat: id });
		if (b === 'items' && parts.length === 4) {
			// A PATCH shows or hides (`audience`) or changes what the item holds (`data`), never both (checked by the caller).
			const routed = pick([['PUT', 'items.put'], ['PATCH', 'audience' in body ? 'items.audience' : 'items.update'], ['DELETE', 'items.delete']], { room, id });
			if (!('command' in routed) || routed.command !== 'items.put') return routed;
			const { type, audience, audiences, files, data, ...fence } = body;
			return { command: 'items.put', params: { ...fence, room, item: defined({ id, type, audience, audiences, files, data }) } };
		}
		if (b === 'targets' && parts.length === 4) return pick([['PUT', 'targets.put'], ['PATCH', 'targets.audience'], ['DELETE', 'targets.delete']], { room, target: id });
		if (b === 'targets' && c === 'actions' && parts.length === 5) return pick([['POST', 'actions.use']], { room, target: id });
		if (b === 'targets' && c === 'values' && parts.length === 5) return pick([['POST', 'values.correct']], { room, target: id });
		return null;
	}

	/**
	 * `POST /session { credential }` signs a screen in: the operator key, or a host link (`table:seat:secret`), becomes an
	 * HttpOnly, SameSite=Strict cookie, so the page never holds it. `GET` says who the cookie is, `DELETE` signs out.
	 * @param {Request} request @param {URL} url @param {string|undefined} address
	 */
	async function session(request, url, address) {
		const path = url.pathname.slice(0, url.pathname.lastIndexOf('/session')) || '/';
		const cookie = (/** @type {string} */ value, /** @type {number} */ age) =>
			`${COOKIE}=${value}; Path=${path}; HttpOnly; SameSite=Strict; Max-Age=${age}${ownOrigin(request, url).startsWith('https:') ? '; Secure' : ''}`;
		const who = (/** @type {any} */ caller) => ({ ok: true, role: caller.kind === 'operator' ? 'operator' : 'host', ...(caller.kind === 'seat' ? { room: caller.room } : {}) });
		const staff = (/** @type {any} */ caller) => caller.kind === 'operator' || (caller.kind === 'seat' && caller.host);
		if (request.method === 'GET') {
			const login = await loginOf(request);
			const caller = login ? await identify(login.header) : null;
			return caller && staff(caller) ? reply(200, who(caller)) : reply(401, { ok: false, error: 'Not signed in.' });
		}
		if (request.method === 'DELETE') {
			const token = tokenOf(request);
			if (token) {
				logins.delete(token);
				try {
					await signIns.drop(token);
				} catch (e) {
					console.error('Portal could not end a sign-in', e);
					return reply(503, { ok: false, error: 'That could not be done right now. Try again in a moment.' });
				}
			}
			return reply(200, { ok: true }, { 'set-cookie': cookie('', 0) });
		}
		if (request.method !== 'POST') return reply(405, { ok: false, error: 'That method is not used here.' }, { allow: 'GET, POST, DELETE' });
		if (request.headers.get('origin') !== ownOrigin(request, url)) return reply(403, { ok: false, error: 'Sign in from the Portal\u2019s own page.' });
		const wait = signInWait(request.headers, address);
		if (wait) return reply(429, { ok: false, error: 'Too many sign-ins from here. Try again in a moment.', retryAfterMs: wait }, { 'retry-after': String(Math.ceil(wait / 1000)) });
		if ((request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() !== 'application/json') return reply(415, { ok: false, error: 'A body is application/json.' });
		const bytes = await bodyBytes(request, 4096);
		/** @type {any} */
		let body = null;
		try {
			body = bytes ? JSON.parse(bytes.toString('utf8')) : null;
		} catch {
			// not JSON: refused below
		}
		const credential = typeof body?.credential === 'string' ? body.credential.trim() : '';
		const header = credential.startsWith('dco_') ? `Bearer ${credential}` : credential.includes(':') ? `Seat ${credential}` : '';
		const caller = header ? await identify(header) : null;
		if (!caller || !staff(caller)) return reply(401, { ok: false, error: 'That is not the operator key or a host link.' });
		// A sign-in ends the one this browser had: a token is never carried from one sign-in to the next.
		const before = tokenOf(request);
		if (before) {
			logins.delete(before);
			await signIns.drop(before).catch((e) => console.error('Portal could not end a sign-in', e));
		}
		let token;
		if (caller.kind === OPERATOR) {
			try {
				token = await signIns.add(OPERATOR, hashToken(operatorHeader()));
			} catch (e) {
				// A cookie that would not survive a restart is not given: the operator is told and tries again.
				console.error('Portal could not keep a sign-in', e);
				return reply(503, { ok: false, error: 'The sign-in could not be saved. Try again in a moment.' });
			}
		} else {
			for (const [old, login] of logins) if (login.expires <= Date.now()) logins.delete(old);
			if (logins.size >= MAX_LOGINS) logins.delete(/** @type {string} */ (logins.keys().next().value));
			token = randomBytes(24).toString('base64url');
			logins.set(token, { header, expires: Date.now() + LOGIN_MS });
		}
		return reply(200, who(caller), { 'set-cookie': cookie(token, LOGIN_MS / 1000) });
	}

	/**
	 * @param {Request} request
	 * @param {{ base?: string, address?: string }} [options] - the path the API is mounted at, such as `/api/portal`, and the
	 *   client's address (`event.getClientAddress()` in SvelteKit), for the sign-in's rate limit
	 * @returns {Promise<Response>}
	 */
	return async function handle(request, { base = '', address } = {}) {
		/** Ends this request's hold on the export slot; null when it holds none, or the response's body holds it now. @type {(() => void)|null} */
		let release = null;
		try {
			const url = new URL(request.url);
			let path = url.pathname;
			if (base) {
				if (path !== base && !path.startsWith(`${base}/`)) return reply(404, { ok: false, error: 'No such route.' });
				path = path.slice(base.length);
			}
			/** @type {string[]} */
			let parts;
			try {
				parts = path.split('/').filter(Boolean).map(decodeURIComponent);
			} catch {
				return reply(400, { ok: false, error: 'That address is not well formed.' });
			}
			if (request.method === 'GET' && parts.length === 1 && parts[0] === 'portal') return reply(200, { ok: true, ...portal() });

			if (parts[0] === 'session' && parts.length === 1) return await session(request, url, address);

			const secure = ownOrigin(request, url).startsWith('https:');
			const sentBy = accountRoutes && (await accountRoutes(request, parts, { base, origin: ownOrigin(request, url), address }));
			if (sentBy) return sentBy;

			// A file or a whole room is far larger than a command: who is asking is checked before any of it is read.
			const picture = request.method === 'PUT' && parts[0] === 'rooms' && parts[2] === 'files' && parts.length === 4;
			const whole = request.method === 'PUT' && parts[0] === 'rooms' && parts[2] === 'export' && parts.length === 3;
			// With no `Authorization` header, a screen's sign-in cookie stands for the credential it was made from. A cookie never
			// authorizes a request from another origin: a write must come with an `Origin` that is this one.
			const given = request.headers.get('authorization');
			const personToken = given === null ? readCookie(request.headers.get('cookie'), PERSON_COOKIE) : undefined;
			const cookie = given === null ? byCookie(parts, await loginOf(request), personToken) : null;
			if (cookie && request.method !== 'GET' && request.method !== 'HEAD' && request.headers.get('origin') !== ownOrigin(request, url)) {
				return reply(403, { ok: false, error: 'A signed-in screen writes from its own address only.' });
			}
			// A credential that does not hold, and a table named with none, may load a table: limited by address (`failedWait`). A site's
			// or the operator's key is checked in memory and loads nothing, so it never waits for others' refusals.
			const keyed = /^Bearer dc[os]_/.test(given ?? '');
			const blocked = keyed ? 0 : failedWait(request.headers, address, false);
			if (blocked) return reply(429, { ok: false, error: 'Too many requests that were refused from here. Try again in a moment.', retryAfterMs: blocked }, { 'retry-after': String(Math.ceil(blocked / 1000)) });
			const caller = await identify(given ?? cookie);
			if (!keyed && caller.kind === 'none' && (given !== null || (parts[0] === 'rooms' && parts.length > 1))) failedWait(request.headers, address, true);
			// Refused when busy before the body is read and before the table is looked at.
			if (whole || (request.method === 'GET' && parts[0] === 'rooms' && parts[2] === 'export' && parts.length === 3)) {
				if (moving) return reply(503, { ok: false, error: MOVE_BUSY, retryAfterMs: 1000 }, { 'retry-after': '1' });
				moving = true;
				release = () => {
					moving = false;
				};
			}
			const denied = picture || whole ? await mayUpload(picture ? 'files.put' : 'rooms.import', caller, parts[1]) : null;
			if (denied) return reply(denied.status, { ok: false, error: denied.error }, denied.status === 401 ? { 'www-authenticate': 'Bearer' } : {});
			const max = picture ? MAX_FILE_BYTES : whole ? importBytes : MAX_BODY_BYTES;

			/** @type {Record<string, any>} */
			let body = {};
			const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
			if (request.method !== 'GET' && request.method !== 'HEAD') {
				if (Number(request.headers.get('content-length')) > max) return reply(413, { ok: false, error: 'That request is too large.' });
				const bytes = await bodyBytes(request, max);
				if (bytes === null) return reply(413, { ok: false, error: 'That request is too large.' });
				if (picture) body = { bytes, type };
				else if (bytes.toString('utf8').trim() !== '') {
					if (type !== 'application/json') return reply(415, { ok: false, error: 'A body is application/json.' });
					try {
						body = JSON.parse(bytes.toString('utf8'));
					} catch {
						return reply(400, { ok: false, error: 'The body is not JSON.' });
					}
					if (body === null || typeof body !== 'object' || Array.isArray(body)) return reply(400, { ok: false, error: 'The body is a JSON object.' });
				}
			}
			// A DELETE or a GET may carry its fields in the address, since some proxies drop a body; a file's operation is in its address.
			if (['DELETE', 'GET'].includes(request.method) || picture) body = { ...Object.fromEntries(url.searchParams), ...body };

			const routed = route(request.method, parts, body);
			if (routed === null) return reply(404, { ok: false, error: 'No such route.' });
			if ('allow' in routed) return reply(405, { ok: false, error: 'That method is not used here.' }, { allow: routed.allow });
			if (routed.command.startsWith('items.') && request.method === 'PATCH' && 'audience' in body === 'data' in body) {
				return reply(400, { ok: false, error: 'A change to an item shows or hides it (audience) or updates it (data), not both or neither.' });
			}

			// Signing out is told which session to end by the cookie, never by the body.
			const params = routed.command === 'account.signout' ? { ...routed.params, token: personToken } : routed.params;
			const { status = 200, raw, ...answer } = await api(routed.command, caller, params);
			// What a command serves as it is (a file, the record's operations, an export) is sent as bytes, never wrapped in JSON.
			if (raw) {
				const body = release && routed.command === 'rooms.export' ? releasing(raw.body, release) : raw.body;
				if (body !== raw.body) release = null;
				return new Response(body, { status, headers: { 'content-type': raw.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
			}
			return reply(status, answer, {
				...(status === 401 ? { 'www-authenticate': 'Bearer' } : {}),
				...(routed.command === 'account.signout' && answer.ok ? { 'set-cookie': setCookie(PERSON_COOKIE, '', { path: '/', maxAge: 0, sameSite: 'Strict', secure }) } : {}),
				...(typeof answer.retryAfterMs === 'number' ? { 'retry-after': String(Math.ceil(answer.retryAfterMs / 1000)) } : {})
			});
		} catch (e) {
			console.error('Portal request failed', e);
			return reply(503, { ok: false, error: 'That could not be done right now. Try again in a moment.' });
		} finally {
			release?.();
		}
	};
}
