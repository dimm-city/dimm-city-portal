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
 * The person a seat's invite secret stands for: the person a site's ticket named for the seat while that secret was its secret
 * (`personSecret`), unless tickets under that secret named two people, then nobody. A new invite replaces the secret, so the
 * new link stands for nobody until a ticket names someone again; a seat added again starts with nobody.
 * @param {{ person?: string|null, personSecret?: string|null }} player @param {string|null|undefined} secretHash - the hash of the secret the holder entered with
 * @returns {string|null}
 */
export const linkPerson = (player, secretHash) => (secretHash && player.personSecret === secretHash ? (player.person ?? null) : null);

/**
 * Who a connection at a seat is: the person its credential names (a ticket's, or the signed-in user's or site user's own seat,
 * `bind`), else the person the invite secret it entered with stands for (`linkPerson`), else nobody.
 * @param {PlayerRecord} player @param {{ person?: string|null, secretHash?: string|null }} data - the socket's `data`
 */
export const socketPerson = (player, data) => data.person ?? linkPerson(player, data.secretHash);

/**
 * What a seat remembers after a ticket naming `person` is presented, or null when that changes nothing. The first ticket under
 * the seat's current secret names the person its link stands for; a ticket naming another person under the same secret means the
 * site has handed the seat on, so the link stands for nobody until a new invite.
 * @param {PlayerRecord} player @param {string|null} person
 * @returns {{ person: string|null, personSecret: string }|null}
 */
export function remembered(player, person) {
	if (!person) return null;
	const personSecret = player.secretHash;
	if (player.personSecret !== personSecret) return { person, personSecret };
	if (player.person === person || player.person === null) return null;
	return { person: null, personSecret };
}

/** The seats as an export names them: no secret, no person. @param {Iterable<PlayerRecord>} players */
export const seatsOf = (players) => [...players].map((q) => ({ id: q.id, incarnation: q.incarnation, name: q.name, host: q.host }));

/**
 * @param {string} name
 * @param {boolean} host
 * @param {string|null} userId
 * @param {string} secret - given to the client once; only its hash is kept
 * @param {{ id?: string, incarnation?: number, colour?: number }} [seat] - an id and incarnation chosen by the API, and a player's colour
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
		colour: seat.colour ?? 0,
		person: null,
		personSecret: null,
		tokenComponentId: null,
		diceState: '',
		connections: 0,
		sequences: new Map()
	};
}

/** The colour of a new player's seat, by its number: the lowest that no other player at the table has. It is the seat's for good. @param {SessionRecord} session */
export function freeColour(session) {
	const taken = new Set([...session.players.values()].filter((p) => !p.host).map((p) => p.colour));
	let colour = 0;
	while (taken.has(colour)) colour += 1;
	return colour;
}

/**
 * Whether a seat is asked to place its token (M16): a player seat with none on the board and none placed on this showing of the
 * scene. Once placed, a token the host removes is not asked for again on that scene. @param {SessionRecord} session @param {PlayerRecord} player
 */
export const wantsToken = (session, player) => !player.host && player.tokenScene !== session.scene && player.tokenComponentId === null;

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
