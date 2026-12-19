import { createSeatTicket } from '../../src/lib/server/token.js';
import { startHub, received } from './fixtures.js';
import { until } from './storeFixtures.js';

const BASE = '/api';

/** A hub with its API reachable as `call`: the HTTP handler, called with a `Request` and no network. */
export async function startApi(options = {}, ioOptions = {}) {
	const t = await startHub(options, ioOptions);
	await t.hub.ready;
	return { ...t, ...apiOf(t.hub) };
}

/** `call(key, method, path, body)` answers `{ status, body }`. `key` is a bearer credential, or a full `Scheme value` header, or null. */
export function apiOf(hub) {
	const call = async (key, method, path, body) => {
		const headers = {};
		if (key) headers.authorization = key.includes(' ') ? key : `Bearer ${key}`;
		if (body !== undefined) headers['content-type'] = 'application/json';
		const response = await hub.handler(new Request(`http://portal.test${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { base: BASE });
		return { status: response.status, body: await response.json() };
	};
	return { call, operator: hub.operatorKey };
}

let counter = 0;
export const opId = () => `op-${++counter}`;

/** The operator issues a site key. */
export async function newSite(api, name = 'A site') {
	const made = await api.call(api.operator, 'POST', '/sites', { name });
	if (made.status !== 200) throw new Error(JSON.stringify(made));
	return { id: made.body.site, key: made.body.key, portal: made.body.portal };
}

/**
 * A site opens a table and starts a sitting: `table.fence` is what its commands name; `table.put(...)` sends one with a fresh
 * operation id and the fence (`path` is under the room).
 */
export async function openTable(api, site, room = 'c12', settings = {}, start = {}) {
	const opened = await api.call(site.key, 'PUT', `/rooms/${room}`, { name: 'A table', ...settings });
	if (opened.status !== 200) throw new Error(JSON.stringify(opened));
	const started = await api.call(site.key, 'POST', `/rooms/${room}/sittings`, { op: opId(), ...start });
	if (started.status !== 200) throw new Error(JSON.stringify(started));
	const table = {
		room,
		site,
		sitting: started.body.sitting,
		generation: started.body.generation,
		/** The hub it talks to: `restart` in a test points it at the hub that replaced this one. */
		api,
		get fence() {
			return { sitting: table.sitting, generation: table.generation };
		},
		send: (method, path, body = {}, key = site.key) => table.api.call(key, method, `/rooms/${room}${path}`, { op: opId(), ...table.fence, ...body }),
		async seat(id, name = id) {
			const r = await table.send('PUT', `/seats/${id}`, { name });
			if (r.status !== 200) throw new Error(JSON.stringify(r));
			return r.body;
		}
	};
	return table;
}

/** A ticket for a seat of a table, as the site would sign it. Anything in `over` replaces a claim. */
export function ticketFor(table, seat, incarnation, person, over = {}, key = table.site.key) {
	return createSeatTicket(
		{ site: table.site.id, portal: table.site.portal, room: table.room, sitting: table.sitting, generation: table.generation, seat, incarnation, person, name: person.replace(/^p-/, 'Name '), moderate: seat === 'host', ...over },
		key
	);
}

/** Connect a socket with a ticket; resolves with it and what the hub answered. */
export async function sitWith(t, ticket) {
	const socket = await t.connect({ ticket });
	await until(() => received(socket, 'sessionJoined').length || received(socket, 'rejoinFailed').length, 'a ticket answer');
	return { socket, joined: received(socket, 'sessionJoined')[0]?.[0], failed: received(socket, 'rejoinFailed').length > 0 };
}

/** The smallest PNG there is: the Portal checks that a picture begins as its type says. */
export const png = (mark = 0) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from([mark])]);

/** Put a picture at the table, as the site (or `key`) would: its bytes are the body and its operation is in the address. */
export async function putFile(api, table, id, bytes = png(), key = table.site.key, type = 'image/png') {
	const query = new URLSearchParams({ op: opId(), ...table.fence });
	const response = await api.hub.handler(
		new Request(`http://portal.test${BASE}/rooms/${table.room}/files/${id}?${query}`, { method: 'PUT', headers: { ...(key ? { authorization: key.includes(' ') ? key : `Bearer ${key}` } : {}), 'content-type': type }, body: bytes }),
		{ base: BASE }
	);
	return { status: response.status, body: await response.json() };
}

/** A GET answered as bytes, as `key` (a credential, or null) is served them: `{ status, type, bytes, text }`. `path` is under the API's base. */
export async function getRaw(api, key, path) {
	const headers = key ? { authorization: key.includes(' ') ? key : `Bearer ${key}` } : {};
	const response = await api.hub.handler(new Request(`http://portal.test${BASE}${path}`, { headers }), { base: BASE });
	const bytes = Buffer.from(await response.arrayBuffer());
	return { status: response.status, type: response.headers.get('content-type'), bytes, text: bytes.toString('utf8') };
}

export const getFile = (api, key, room, id) => getRaw(api, key, `/rooms/${room}/files/${id}`);
