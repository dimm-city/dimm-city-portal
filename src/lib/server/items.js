/**
 * Items: things the host puts on the table, each shown to an audience. The hub never reads an item's `data`.
 * Who may see an item is decided here and nowhere else: `itemFor` is the one way an item leaves the hub.
 */

export const MAX_ITEMS = 100;
/** Every id ever used at the table, deleted ones included: a deleted id is never used again. */
export const MAX_ITEM_IDS = 1000;
export const MAX_ITEM_JSON = 10000;
/** How many operations are remembered for a repeat, besides those the sitting's record holds, which are remembered for the whole sitting. */
export const MAX_ITEM_OPS = 500;

/** Forget the oldest operations past the limit, never one the record holds. @param {Map<string, unknown>} ops @param {Map<string, number>} held */
export function forgetOps(ops, held) {
	for (const op of ops.keys()) {
		if (ops.size <= MAX_ITEM_OPS) break;
		if (!held.has(op)) ops.delete(op);
	}
}

/**
 * Give an item to a participation: only the record holds it, the Portal does not move anything. Changes nothing.
 * @param {{ items: Map<string, Item>, itemsGone: Set<string>, targets: Map<string, { state: string }> }} session
 * @param {Record<string, any>} p - `{ id, target }`
 */
export function decideGive({ items, itemsGone, targets }, p) {
	if (typeof p.id !== 'string' || !items.has(p.id)) return itemsGone.has(p.id) ? { error: 'That item was deleted.', status: 409 } : { error: 'No such item.', status: 404 };
	const target = typeof p.target === 'string' ? targets.get(p.target) : undefined;
	if (!target) return { error: 'No such participation.', status: 404 };
	if (target.state === 'left') return { error: 'That participation has left.', status: 409 };
	return { answer: { ok: true, id: p.id, target: p.target }, record: { type: 'item.give', target: p.target, data: { item: p.id } }, apply() {} };
}
const MAX_ID_LENGTH = 128;
const MAX_TYPE_LENGTH = 64;
const MAX_ITEM_FILES = 16;

/** The files an item names, when they are well formed and all in the table. @param {unknown} files @param {Map<string, unknown>} have */
const filesOk = (files, have) => Array.isArray(files) && files.length <= MAX_ITEM_FILES && files.every((f) => typeof f === 'string' && have.has(f));

/**
 * @typedef {Object} Item
 * @property {string} id
 * @property {string} type
 * @property {'everyone'|'host'|string[]} audience - `'everyone'`, `'host'`, or seat ids
 * @property {string[]} [audiences] - the audiences the host may give it (a site sets this)
 * @property {string[]} [files] - the files of the table this item names: they follow the item's audience (`files.js`)
 * @property {Record<string, number>} [inc] - for a list audience: the incarnation each named seat had when it was named. A seat taken away and added again is a new incarnation and is not in the audience
 * @property {number} version - up by one with every accepted change
 * @property {unknown} data
 */

/**
 * Whether a seat may see an item. The host sees every item, since the host manages them.
 * @param {{ id: string, host: boolean }} seat
 * @param {Item} item
 */
export const maySee = (seat, item) =>
	seat.host ||
	item.audience === 'everyone' ||
	(Array.isArray(item.audience) && item.audience.includes(seat.id) && (item.inc?.[seat.id] ?? seat.incarnation ?? 1) === (seat.incarnation ?? 1));

/** The incarnation of each seat a list audience names, to keep with it. @param {Item['audience']} audience @param {Map<string, any>} seats */
export const incarnationsOf = (audience, seats) =>
	Array.isArray(audience) ? Object.fromEntries(audience.map((id) => [id, seats.get(id)?.incarnation ?? 1])) : undefined;

/**
 * An item as a seat is sent it, or null when the seat may not see it. A player gets no audience and no
 * version: who else sees it, and how often it changed while the player could not see it, are not theirs to know.
 * @param {{ id: string, host: boolean }} seat
 * @param {Item|null|undefined} item
 */
export function itemFor(seat, item) {
	if (!item || !maySee(seat, item)) return null;
	if (seat.host) {
		const { inc: _inc, ...whole } = item;
		return whole;
	}
	return { id: item.id, type: item.type, data: item.data };
}

/** Whether the host may give an item this audience. `'host'` is always allowed: hiding is never refused. @param {Item} item @param {Item['audience']} audience */
const allowed = (item, audience) =>
	!item.audiences ||
	audience === 'host' ||
	(Array.isArray(audience) ? audience.every((id) => item.audiences?.includes(id)) : item.audiences.includes(audience));

/**
 * @param {any} value
 * @param {Map<string, any>} seats - the table's seats by id
 * @returns {Item['audience']|null} the audience, cleaned, or null when it is not one
 */
export function cleanAudience(value, seats) {
	if (value === 'everyone' || value === 'host') return value;
	if (!Array.isArray(value) || value.length < 1 || value.length > seats.size) return null;
	for (const id of value) if (typeof id !== 'string' || !seats.get(id) || seats.get(id).host) return null;
	return [...new Set(value)];
}

/**
 * @param {unknown} data
 * @param {(value: unknown, depth: number) => number} countNodes
 */
const dataOk = (data, countNodes) => countNodes(data ?? null, 64) >= 0 && JSON.stringify(data ?? null).length <= MAX_ITEM_JSON;

/**
 * Decide an item operation against the table as it stands. Changes nothing.
 * @param {{ items: Map<string, Item>, itemsGone: Set<string>, players: Map<string, any>, files: Map<string, unknown> }} session
 * @param {'put'|'audience'|'update'|'delete'} kind
 * @param {Record<string, any>} p - the operation
 * @param {(value: unknown, depth: number) => number} countNodes
 * @returns {{ error: string, status: number } | { before: Item|null, after: Item|null, answer: Record<string, any> }}
 */
export function decideItem(session, kind, p, countNodes) {
	const { items, itemsGone } = session;
	const id = kind === 'put' ? p.item?.id : p.id;
	if (typeof id !== 'string' || id.length < 1 || id.length > MAX_ID_LENGTH) return { error: 'An item needs an id of 1 to 128 characters.', status: 400 };
	const before = items.get(id) ?? null;

	if (kind === 'put') {
		const { type, audience, audiences, data, files } = p.item;
		if (typeof type !== 'string' || type.length < 1 || type.length > MAX_TYPE_LENGTH) return { error: 'An item needs a type of 1 to 64 characters.', status: 400 };
		if (itemsGone.has(id)) return { error: 'That item was deleted; its id cannot be used again.', status: 409 };
		if (before) return { error: 'That item already exists.', status: 409 };
		if (items.size >= MAX_ITEMS || items.size + itemsGone.size >= MAX_ITEM_IDS) return { error: 'The table has as many items as it can hold.', status: 409 };
		const clean = cleanAudience(audience, session.players);
		if (!clean) return { error: 'That is not an audience.', status: 400 };
		if (audiences !== undefined && !(Array.isArray(audiences) && audiences.length <= session.players.size + 2 && audiences.every((a) => typeof a === 'string' && a.length >= 1 && a.length <= MAX_ID_LENGTH))) {
			return { error: 'Invalid list of allowed audiences.', status: 400 };
		}
		if (!dataOk(data, countNodes)) return { error: 'That item is too large or not plain data.', status: 400 };
		if (files !== undefined && !filesOk(files, session.files)) return { error: 'An item names up to 16 files, all of them at the table.', status: 409 };
		const inc = incarnationsOf(clean, session.players);
		/** @type {Item} */
		const after = { id, type, audience: clean, ...(inc ? { inc } : {}), ...(audiences ? { audiences: [...audiences] } : {}), ...(files ? { files: [...files] } : {}), version: 1, data: data ?? null };
		if (!allowed(after, clean)) return { error: 'The host may not give this item that audience.', status: 403 };
		return { before: null, after, answer: { ok: true, id, version: 1 } };
	}

	if (!before) return { error: itemsGone.has(id) ? 'That item was deleted.' : 'No such item.', status: itemsGone.has(id) ? 409 : 404 };
	if (kind === 'delete') return { before, after: null, answer: { ok: true, id } };

	// Hiding wins: a Hide applies whatever version it names, so a Show that arrives late (it names a
	// version from before the Hide) is stale. Everything else must name the version it was made against.
	const hide = kind === 'audience' && p.audience === 'host';
	if (!hide && p.version !== before.version) return { error: 'That item has changed since: its version is not the one you named.', status: 409 };
	if (kind === 'update') {
		if (!dataOk(p.data, countNodes)) return { error: 'That item is too large or not plain data.', status: 400 };
		if (p.files !== undefined && !filesOk(p.files, session.files)) return { error: 'An item names up to 16 files, all of them at the table.', status: 409 };
		const after = { ...before, data: p.data ?? null, ...(p.files ? { files: [...p.files] } : {}), version: before.version + 1 };
		return { before, after, answer: { ok: true, id, version: after.version } };
	}
	const audience = cleanAudience(p.audience, session.players);
	if (!audience) return { error: 'That is not an audience.', status: 400 };
	if (!allowed(before, audience)) return { error: 'The host may not give this item that audience.', status: 403 };
	const { inc: _old, ...rest } = before;
	const inc = incarnationsOf(audience, session.players);
	const after = { ...rest, audience, ...(inc ? { inc } : {}), version: before.version + 1 };
	return { before, after, answer: { ok: true, id, version: after.version } };
}
