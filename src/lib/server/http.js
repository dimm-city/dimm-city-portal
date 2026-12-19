/**
 * The HTTP layer of the API: `(Request) => Promise<Response>`, for a SvelteKit `+server` file or Node's http server.
 * It works out who is calling (`identify`), turns the route into a command and its parameters, and calls `api`.
 * It decides nothing itself.
 */

const MAX_BODY_BYTES = 1_100_000;
/** A copy without the properties that are undefined: a request's JSON never has them. @param {Record<string, any>} o */
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const JSON_TYPE = { 'content-type': 'application/json' };

/**
 * A request's body as text, read only up to `max` bytes: null when it is longer, whatever its `content-length` says.
 * @param {Request} request
 * @param {number} max
 * @returns {Promise<string|null>}
 */
async function bodyText(request, max) {
	if (!request.body) return '';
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
	return Buffer.concat(chunks).toString('utf8');
}

/**
 * @param {{ api: (command: string, caller: any, params: Record<string, any>) => Promise<Record<string, any>>, identify: (header: string|null) => Promise<any>, portal: () => Record<string, any> }} deps
 */
export function createApiHandler({ api, identify, portal }) {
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
		const [a, room, b, id, c] = parts;
		/** @param {Array<[string, string]>} table - method and command @param {Record<string, any>} [params] */
		const pick = (table, params = {}) => {
			const command = table.find(([m]) => m === method)?.[1];
			return command ? { command, params: { ...body, ...params } } : { allow: table.map(([m]) => m).join(', ') };
		};
		if (a === 'sites' && parts.length === 1) return pick([['POST', 'sites.create'], ['GET', 'sites.list']]);
		if (a === 'sites' && parts.length === 2) return pick([['DELETE', 'sites.revoke']], { site: room });
		if (a !== 'rooms') return null;
		if (parts.length === 1) return pick([['GET', 'rooms.list']]);
		if (parts.length === 2) return pick([['PUT', 'rooms.put'], ['GET', 'rooms.get'], ['DELETE', 'rooms.delete']], { room });
		if (b === 'sittings' && parts.length === 3) return pick([['POST', 'sittings.start']], { room });
		if (b === 'sittings' && parts.length === 4) return pick([['PATCH', 'sittings.change']], { room, sitting: id });
		if (b === 'seats' && parts.length === 4) return pick([['PUT', 'seats.put'], ['DELETE', 'seats.delete']], { room, seat: id });
		if (b === 'seats' && c === 'invite' && parts.length === 5) return pick([['POST', 'seats.invite']], { room, seat: id });
		if (b === 'items' && parts.length === 4) {
			// A PATCH shows or hides (`audience`) or changes what the item holds (`data`), never both (checked by the caller).
			const routed = pick([['PUT', 'items.put'], ['PATCH', 'audience' in body ? 'items.audience' : 'items.update'], ['DELETE', 'items.delete']], { room, id });
			if (!('command' in routed) || routed.command !== 'items.put') return routed;
			const { type, audience, audiences, data, ...fence } = body;
			return { command: 'items.put', params: { ...fence, room, item: defined({ id, type, audience, audiences, data }) } };
		}
		if (b === 'targets' && parts.length === 4) return pick([['PUT', 'targets.put'], ['PATCH', 'targets.audience'], ['DELETE', 'targets.delete']], { room, target: id });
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

			/** @type {Record<string, any>} */
			let body = {};
			if (request.method !== 'GET' && request.method !== 'HEAD') {
				if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return reply(413, { ok: false, error: 'That request is too large.' });
				const text = await bodyText(request, MAX_BODY_BYTES);
				if (text === null) return reply(413, { ok: false, error: 'That request is too large.' });
				if (text.trim() !== '') {
					const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
					if (type !== 'application/json') return reply(415, { ok: false, error: 'A body is application/json.' });
					try {
						body = JSON.parse(text);
					} catch {
						return reply(400, { ok: false, error: 'The body is not JSON.' });
					}
					if (body === null || typeof body !== 'object' || Array.isArray(body)) return reply(400, { ok: false, error: 'The body is a JSON object.' });
				}
			}
			// A DELETE may carry its fields in the address, since some proxies drop its body.
			if (request.method === 'DELETE') body = { ...Object.fromEntries(url.searchParams), ...body };

			const routed = route(request.method, parts, body);
			if (routed === null) return reply(404, { ok: false, error: 'No such route.' });
			if ('allow' in routed) return reply(405, { ok: false, error: 'That method is not used here.' }, { allow: routed.allow });
			if (routed.command.startsWith('items.') && request.method === 'PATCH' && 'audience' in body === 'data' in body) {
				return reply(400, { ok: false, error: 'A change to an item shows or hides it (audience) or updates it (data), not both or neither.' });
			}

			const caller = await identify(request.headers.get('authorization'));
			const { status = 200, ...answer } = await api(routed.command, caller, routed.params);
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
