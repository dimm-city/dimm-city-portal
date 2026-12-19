/**
 * The HTTP layer of the API: `(Request) => Promise<Response>`, for a SvelteKit `+server` file or Node's http server.
 * It works out who is calling (`identify`), turns the route into a command and its parameters, and calls `api`.
 * It decides nothing itself.
 */

import { MAX_FILE_BYTES } from './files.js';
import { MAX_IMPORT_BYTES } from './roomExport.js';

const MAX_BODY_BYTES = 1_100_000;
/** A copy without the properties that are undefined: a request's JSON never has them. @param {Record<string, any>} o */
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const JSON_TYPE = { 'content-type': 'application/json' };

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
 * @param {{ api: (command: string, caller: any, params: Record<string, any>) => Promise<Record<string, any>>, identify: (header: string|null) => Promise<any>, mayUpload: (command: string, caller: any, room: string) => Promise<{ status: number, error: string }|null>, portal: () => Record<string, any> }} deps
 *   `mayUpload`: whether the caller may send a picture or a whole room to that table, asked before the body is read
 */
export function createApiHandler({ api, identify, mayUpload, portal }) {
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
		if (a !== 'rooms') return null;
		if (parts.length === 1) return pick([['GET', 'rooms.list']]);
		if (parts.length === 2) return pick([['PUT', 'rooms.put'], ['GET', 'rooms.get'], ['PATCH', 'rooms.close'], ['DELETE', 'rooms.delete']], { room });
		if (b === 'export' && parts.length === 3) return pick([['GET', 'rooms.export'], ['PUT', 'rooms.import']], { room });
		if (b === 'sittings' && parts.length === 3) return pick([['POST', 'sittings.start']], { room });
		if (b === 'sittings' && parts.length === 4) return pick([['PATCH', 'sittings.change']], { room, sitting: id });
		if (b === 'sittings' && c === 'ack' && parts.length === 5) return pick([['POST', 'sittings.ack']], { room, sitting: id });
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
		if (b === 'items' && c === 'give' && parts.length === 5) return pick([['POST', 'items.give']], { room, id });
		if (b === 'targets' && parts.length === 4) return pick([['PUT', 'targets.put'], ['PATCH', 'targets.audience'], ['DELETE', 'targets.delete']], { room, target: id });
		if (b === 'targets' && c === 'actions' && parts.length === 5) return pick([['POST', 'actions.use']], { room, target: id });
		if (b === 'targets' && c === 'values' && parts.length === 5) return pick([['POST', 'values.correct']], { room, target: id });
		return null;
	}

	/**
	 * @param {Request} request
	 * @param {{ base?: string }} [options] - the path the API is mounted at, such as `/api/portal`
	 * @returns {Promise<Response>}
	 */
	return async function handle(request, { base = '' } = {}) {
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

			// A file or a whole room is far larger than a command: who is asking is checked before any of it is read.
			const picture = request.method === 'PUT' && parts[0] === 'rooms' && parts[2] === 'files' && parts.length === 4;
			const whole = request.method === 'PUT' && parts[0] === 'rooms' && parts[2] === 'export' && parts.length === 3;
			const caller = await identify(request.headers.get('authorization'));
			const denied = picture || whole ? await mayUpload(picture ? 'files.put' : 'rooms.import', caller, parts[1]) : null;
			if (denied) return reply(denied.status, { ok: false, error: denied.error }, denied.status === 401 ? { 'www-authenticate': 'Bearer' } : {});
			const max = picture ? MAX_FILE_BYTES : whole ? MAX_IMPORT_BYTES : MAX_BODY_BYTES;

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

			const { status = 200, raw, ...answer } = await api(routed.command, caller, routed.params);
			// What a command serves as it is (a file, the record's operations, an export) is sent as bytes, never wrapped in JSON.
			if (raw) return new Response(raw.body, { status, headers: { 'content-type': raw.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
			return reply(status, answer, {
				...(status === 401 ? { 'www-authenticate': 'Bearer' } : {}),
				...(typeof answer.retryAfterMs === 'number' ? { 'retry-after': String(Math.ceil(answer.retryAfterMs / 1000)) } : {})
			});
		} catch (e) {
			console.error('Portal request failed', e);
			return reply(503, { ok: false, error: 'That could not be done right now. Try again in a moment.' });
		}
	};
}
