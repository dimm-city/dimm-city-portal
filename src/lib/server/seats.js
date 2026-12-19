/**
 * Seats: making one (a secret given once, only its hash kept), finding a site user's seat, and counting a seat's share of the
 * retained log.
 */

import { randomBytes, randomUUID } from 'crypto';
import { takeToken } from './rateLimit.js';
import { hashSecret } from './values.js';

/** @typedef {import('./rateLimit.js').Rule} Rule */

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */

export const newSecret = () => randomBytes(24).toString('base64url');

/** An opaque id: a sitting's, a generation's. */
export const newOpaqueId = () => randomBytes(12).toString('base64url');

/**
 * Who a seat's holder is: the person the credential names (a ticket's `person`), else the person the seat is bound to (a site's user
 * with the hook, a signed-in person's id, or the person a ticket first named), else nobody. The one rule every seat caller and
 * every viewer takes its person from, so entering with an invite secret acts as the seat's person as a ticket or a sign-in does.
 * @param {{ person?: string|null, userId: string|null }} player @param {string|null|undefined} [named] - what the credential names
 * @returns {string|null}
 */
export const personOf = (player, named) => named ?? player.person ?? player.userId ?? null;

/**
 * @param {string} name
 * @param {boolean} host
 * @param {string|null} userId
 * @param {string} secret - given to the client once; only its hash is kept
 * @param {{ id?: string, incarnation?: number }} [seat] - an id and incarnation chosen by the API
 * @returns {PlayerRecord}
 */
export function newPlayer(name, host, userId, secret, seat = {}) {
	return {
		id: seat.id ?? randomUUID(),
		incarnation: seat.incarnation ?? 1,
		name,
		host,
		secretHash: hashSecret(secret),
		userId,
		person: null,
		tokenComponentId: null,
		diceState: '',
		connections: 0,
		sequences: new Map()
	};
}

/**
 * How much of the retained log a seat's commands take; counted when first needed, and again after a compaction.
 * @param {SessionRecord} session
 * @param {PlayerRecord} player
 */
export function shareOf(session, player) {
	if (!player.share) {
		let count = 0;
		let cost = 0;
		for (let i = 0; i < session.commands.length; i++) {
			if (session.commands[i].playerId === player.id) {
				count += 1;
				cost += session.commandCosts[i];
			}
		}
		player.share = { count, cost };
	}
	return player.share;
}

/**
 * The seat a site user has in a session, if any.
 * @param {SessionRecord} session
 * @param {string} userId
 */
export function seatOf(session, userId) {
	for (const p of session.players.values()) if (p.userId === userId) return p;
	return undefined;
}

/**
 * Use one of a seat's tokens for `name`. The buckets live on the seat, so a new socket does not refill them.
 * @param {PlayerRecord} player
 * @param {string} name
 * @param {Rule|null} rule
 * @returns {number} 0 when allowed, else the milliseconds to wait
 */
export function seatWait(player, name, rule) {
	return rule ? takeToken((player.buckets ??= new Map()), name, rule) : 0;
}
