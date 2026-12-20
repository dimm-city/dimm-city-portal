/**
 * Who a caller is: a request's `Authorization` header (the operator key, a site key, a seat ticket, an invite's seat and secret, a
 * signed-in person's token) and a seat ticket checked against the table as it stands now. A credential that does not hold is nobody.
 */

import { ID_PATTERN, NO_CALLER } from './callers.js';
import { linkPerson } from './seats.js';
import { ticketIssuer, verifySeatTicket } from './token.js';
import { hashSecret, secretMatches } from './values.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./callers.js').Caller} Caller */

/**
 * @param {{
 *   ready: Promise<void>,
 *   admin: ReturnType<typeof import('./admin.js').createAdmin>['admin'],
 *   accountsOf: () => { personOf: (token: unknown) => Promise<{ id: string }|null> }|null,
 *   sessions: Map<string, SessionRecord>,
 *   fetchSession: (sessionId: string) => Promise<SessionRecord|null>,
 *   seatCaller: (session: SessionRecord, player: PlayerRecord, person: string|null) => Caller,
 *   isBound: (player: PlayerRecord) => boolean
 * }} deps - `ready`: the keys and accounts are read; `accountsOf`: the accounts, once read (null before, or with none)
 */
export function createIdentity({ ready, admin, accountsOf, sessions, fetchSession, seatCaller, isBound }) {
/**
 * A seat ticket, if it is good now: signed with the key of a site that is not revoked, for this Portal, for a table
 * that site opened, for the sitting and generation it is in and for the seat's present incarnation, and not expired.
 * @param {unknown} token
 */
async function ticketSeat(token) {
	await ready;
	const site = admin.sites.get(ticketIssuer(token) ?? '');
	if (!site || site.revoked) return null;
	const claims = verifySeatTicket(token, site.ticketSecret);
	if (!claims || claims.portal !== admin.portalId) return null;
	const session = await fetchSession(claims.room);
	const player = session?.players.get(claims.seat);
	if (!session || !player || !ticketHolds(session, player, claims)) return null;
	return { session, player, claims };
}

/**
 * Whether a checked ticket's claims hold for the table as it stands: the site still issues tickets and owns the table, the
 * sitting and generation and the seat's incarnation are the current ones, and the ticket moderates exactly when its
 * seat is the host's.
 * @param {SessionRecord} session @param {PlayerRecord} player @param {NonNullable<ReturnType<typeof verifySeatTicket>>} claims
 */
function ticketHolds(session, player, claims) {
	const site = admin.sites.get(claims.site);
	return (
		!!site &&
		!site.revoked &&
		sessions.get(session.sessionId) === session &&
		session.players.get(player.id) === player &&
		session.owner === site.id &&
		!session.sittingEnded &&
		session.sittingId === claims.sitting &&
		session.generationId === claims.generation &&
		player.incarnation === claims.incarnation &&
		claims.moderate === player.host
	);
}

/**
 * Who a request is from, by its `Authorization` header: `Bearer <operator key | site key | seat ticket>`, or
 * `Seat <table>:<seat>:<secret>` (an invite). No credential, or one that does not hold, is nobody.
 * @param {string|null|undefined} header
 * @returns {Promise<Caller>}
 */
async function identify(header) {
	await ready;
	if (typeof header !== 'string') return NO_CALLER;
	const space = header.indexOf(' ');
	const scheme = header.slice(0, space);
	const value = header.slice(space + 1).trim();
	if (scheme === 'Person') {
		const person = await accountsOf()?.personOf(value);
		return person ? { kind: 'person', person: person.id } : NO_CALLER;
	}
	if (scheme === 'Bearer') {
		if (value.startsWith('dco_')) return secretMatches(value, hashSecret(admin.operatorKey)) ? { kind: 'operator' } : NO_CALLER;
		const key = /^dcs_([0-9a-f]{16})_/.exec(value);
		if (key) {
			const site = admin.sites.get(key[1]);
			return site && !site.revoked && secretMatches(value, site.keyHash) ? { kind: 'site', site: site.id } : NO_CALLER;
		}
		const found = await ticketSeat(value);
		return found ? seatCaller(found.session, found.player, found.claims.person) : NO_CALLER;
	}
	if (scheme === 'Seat') {
		const [room, seat, secret, ...more] = value.split(':');
		const session = more.length === 0 && ID_PATTERN.test(room ?? '') ? await fetchSession(room) : null;
		const player = session?.players.get(seat);
		if (!session || !player || (session.api && !session.invites) || isBound(player)) return NO_CALLER;
		return secretMatches(secret, player.secretHash) ? seatCaller(session, player, linkPerson(player, player.secretHash)) : NO_CALLER;
	}
	return NO_CALLER;
}

	return { ticketSeat, ticketHolds, identify };
}
