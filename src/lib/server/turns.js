/**
 * The turn order at a table: who is in it, what each rolled for it, and whose turn it is. The host's page sends it whole and everybody at
 * the table is shown it. It is stored with the table, and is in no record and no export: it is over when the host ends it or another
 * sitting starts.
 */

import { frozenRefusal } from './codes.js';
import { authorize } from './callers.js';
import { reply } from './connection.js';
import { refusal } from './limitsOption.js';
import { seatWait } from './seats.js';
import { cleanName, isPlainObject } from './values.js';

/** How many a turn order holds, the largest number one may have rolled either way, and the last round it counts to. */
export const MAX_TURNS = 100;
const MAX_ROLL = 9999;
const MAX_ROUND = 9999;

/**
 * @typedef {{
 *   round: number,
 *   now: string,
 *   order: { id: string, name: string, roll: number|null, seat?: string }[]
 * }} Turns - `round`: 0 until the first turn; `now`: whose turn it is, '' before that; `seat`: the seat of the player whose turn it is then
 */

/** A turn order as sent, or null when it is not one. @param {any} value @returns {Turns|null} */
export function readTurns(value) {
	if (!isPlainObject(value) || !Array.isArray(value.order) || value.order.length > MAX_TURNS) return null;
	const order = value.order.map((/** @type {any} */ e) => ({ id: e?.id, name: cleanName(e?.name), roll: e?.roll ?? null, ...(typeof e?.seat === 'string' ? { seat: e.seat } : {}) }));
	const id = (/** @type {unknown} */ v) => typeof v === 'string' && v.length >= 1 && v.length <= 64;
	const ok = order.every((e) => id(e.id) && e.name && (e.roll === null || (Number.isInteger(e.roll) && Math.abs(e.roll) <= MAX_ROLL)) && (e.seat === undefined || id(e.seat)));
	const { round, now } = value;
	if (!ok || new Set(order.map((e) => e.id)).size !== order.length || !Number.isInteger(round) || round < 0 || round > MAX_ROUND) return null;
	if (round && order.length ? !order.some((e) => e.id === now) : now !== '') return null;
	return { round, now, order: /** @type {Turns['order']} */ (order) };
}

/**
 * The turn order without a player who has gone: when it was their turn, it is the next one's.
 * @param {Turns|null} turns @param {string} seat @returns {Turns|null} the same one when they are not in it
 */
export function turnsWithout(turns, seat) {
	if (!turns?.order.some((e) => e.seat === seat)) return turns;
	const order = turns.order.filter((e) => e.seat !== seat);
	const at = turns.order.findIndex((e) => e.id === turns.now);
	if (at < 0 || turns.order[at].seat !== seat) return { ...turns, order };
	const next = turns.order.slice(at).find((e) => e.seat !== seat);
	return next ? { ...turns, now: next.id, order } : { round: Math.min(turns.round + 1, MAX_ROUND), now: order[0]?.id ?? '', order };
}

/**
 * @param {{
 *   sockets: Pick<ReturnType<typeof import('./roomSockets.js').createRoomSockets>, 'context' | 'sendWhere'>,
 *   writing: ReturnType<typeof import('./writers.js').createWriters>,
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   rule: import('./rateLimit.js').Rule|null
 * }} deps - `rule`: the host's command limit
 */
export function createTurnHandlers({ sockets, writing, storage, rule }) {
	const { context, sendWhere } = sockets;
	const { inOrder, store, metaOf, queueFull, QUEUE_FULL } = writing;

	/** @param {import('./connection.js').Connection} connection */
	return function registerTurns({ socket, on, callerOf }) {
		// The host's page sends the order as it is from now on, or null when it is over.
		on('turnsSet', (payload, ack) => {
			const ctx = context(socket);
			if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
			const { session, player } = ctx;
			const denied = authorize(callerOf(ctx), 'turns.set');
			if (denied) return reply(ack, { ok: false, error: denied.error });
			const wait = seatWait(player, 'api', rule);
			if (wait) return reply(ack, refusal(wait));
			if (queueFull(player)) return reply(ack, { ok: false, error: QUEUE_FULL, retryAfterMs: 1000 });
			const turns = payload?.turns === null ? null : readTurns(payload?.turns);
			if (!turns && payload?.turns !== null) return reply(ack, { ok: false, error: `That is not a turn order: it has at most ${MAX_TURNS} names.` });
			inOrder(session, () => {
				if (session.paused || session.sittingEnded) return reply(ack, { ok: false, ...frozenRefusal(session) });
				return store(
					session,
					() => storage?.saveMeta(session.sessionId, metaOf(session, { turns }), false),
					() => {
						session.turns = turns;
						sendWhere(session, 'turnsChanged', { sessionId: session.sessionId, turns }, () => true);
						reply(ack, { ok: true });
					},
					() => reply(ack, { ok: false, error: 'That change could not be saved. Try again.' })
				);
			}, player);
		});
	};
}
