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
 * @param {{ api: (command: string, caller: any, params: Record<string, any>) => Promise<Record<string, any>>, identify: (header: string|null) => Promise<any>, portal: () => Record<string, any> }} deps
 */
export function createApiHandler({ api, identify, portal }) {
	/** @param {number} status @param {Record<string, any>} body @param {Record<string, string>} [headers] */
	const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { ...JSON_TYPE, 'cache-control': 'no-store', ...headers } });

	/**
	 * The command a route names, with the parameters its address gives, or null.
	 * @param {string} method
	 * @param {string[]} parts - the path's segments
	 * @param {Record<string, any>} body
	 * @returns {{ command: string, params: Record<string, any> } | 'method' | null}
	 */
	function route(method, parts, body) {
		const [a, room, b, id, c] = parts;
		const is = (/** @type {string} */ m) => method === m;
		const pick = (/** @type {Array<[string, string]>} */ table) => table.find(([m]) => m === method)?.[1] ?? null;
		/** @param {string|null} command @param {Record<string, any>} [params] */
		const found = (command, params = {}) => (command ? { command, params: { ...body, ...params } } : /** @type {'method'} */ ('method'));
		if (a === 'sites' && parts.length === 1) return found(pick([['POST', 'sites.create'], ['GET', 'sites.list']]));
		if (a === 'sites' && parts.length === 2) return found(pick([['DELETE', 'sites.revoke']]), { site: room });
		if (a !== 'rooms') return null;
		if (parts.length === 1) return found(pick([['GET', 'rooms.list']]));
		if (parts.length === 2) return found(pick([['PUT', 'rooms.put'], ['GET', 'rooms.get'], ['DELETE', 'rooms.delete']]), { room });
		if (b === 'sittings' && parts.length === 3) return found(pick([['POST', 'sittings.start']]), { room });
		if (b === 'sittings' && parts.length === 4) return found(pick([['PATCH', 'sittings.change']]), { room, sitting: id });
		if (b === 'seats' && parts.length === 4) return found(pick([['PUT', 'seats.put'], ['DELETE', 'seats.delete']]), { room, seat: id });
		if (b === 'seats' && c === 'invite' && parts.length === 5) return found(pick([['POST', 'seats.invite']]), { room, seat: id });
		if (b === 'items' && parts.length === 4) {
			if (is('PUT')) {
				const { type, audience, audiences, data, ...fence } = body;
				return { command: 'items.put', params: { ...fence, room, item: defined({ id, type, audience, audiences, data }) } };
			}
			if (is('PATCH')) {
				// Show or hide (`audience`), or change what it holds (`data`); not both in one operation.
				const hasAudience = 'audience' in body;
				if (hasAudience === 'data' in body) return { command: 'items.audience', params: { room, bad: true } };
				return { command: hasAudience ? 'items.audience' : 'items.update', params: { ...body, room, id } };
			}
			return found(pick([['DELETE', 'items.delete']]), { room, id });
		}
		if (b === 'targets' && parts.length === 4) return found(pick([['PUT', 'targets.put'], ['PATCH', 'targets.audience'], ['DELETE', 'targets.delete']]), { room, target: id });
		if (b === 'targets' && c === 'values' && parts.length === 5) return found(pick([['POST', 'values.correct']]), { room, target: id });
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
			const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
			if (request.method === 'GET' && parts.length === 1 && parts[0] === 'portal') return reply(200, { ok: true, ...portal() });

			/** @type {Record<string, any>} */
			let body = {};
			if (request.method !== 'GET') {
				if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return reply(413, { ok: false, error: 'That request is too large.' });
				const text = await request.text();
				if (text.length > MAX_BODY_BYTES) return reply(413, { ok: false, error: 'That request is too large.' });
				if (text.trim() !== '') {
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
			if (routed === 'method') return reply(405, { ok: false, error: 'That method is not used here.' });
			if (routed.params.bad) return reply(400, { ok: false, error: 'A change to an item shows or hides it (audience) or updates it (data), not both or neither.' });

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
