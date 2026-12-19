/**
 * Signed-in people at tables: the seat a person is at a table, the tables they host or sit at, binding a seat to a person (and
 * claiming the seats a browser holds), and the caller a seat is.
 */

import { MAX_TABLES } from './accounts/people.js';
import { ID_PATTERN } from './callers.js';
import { MAX_CLAIMS } from './limits.js';
import { personOf, seatOf } from './seats.js';
import { fail, isPlainObject, secretMatches } from './values.js';
import { stateOf } from './views.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./callers.js').Caller} Caller */

/**
 * @param {{
 *   accountsOf: () => Awaited<ReturnType<typeof import('./accounts/service.js').createAccounts>>|null,
 *   fetchSession: (sessionId: string) => Promise<SessionRecord|null>,
 *   inOrder: ReturnType<typeof import('./writers.js').createWriters>['inOrder'],
 *   store: ReturnType<typeof import('./writers.js').createWriters>['store'],
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   metaOf: ReturnType<typeof import('./writers.js').createWriters>['metaOf']
 * }} deps - `accountsOf`: the Portal's accounts, null until the data folder is read
 */
export function createTablePeople({ accountsOf, fetchSession, inOrder, store, storage, metaOf }) {
	/** The caller a person is at a table: its host seat if they host it, else the seat bound to them; null at a table that is none of theirs or a site's. @param {SessionRecord} session @param {string} person @returns {Caller|null} */
	function personSeat(session, person) {
		if (session.owner !== null || !accountsOf()?.kept) return null;
		const seat = session.host.userId === person ? session.host : seatOf(session, person);
		return seat ? seatCaller(session, seat, person) : null;
	}

	/** What `authorize` needs of a table to place a person at it. @param {SessionRecord} session */
	const roomAbout = (session) => ({
		id: session.sessionId,
		owner: session.owner,
		...(accountsOf()?.kept ? { host: session.host.userId, bound: [...session.players.values()].flatMap((q) => (!q.host && q.userId ? [q.userId] : [])) } : {})
	});

	/** The caller a seat is: its person is the credential's (`person`), else the seat's (`personOf`). @param {SessionRecord} session @param {PlayerRecord} player @param {string|null} person @returns {Caller} */
	const seatCaller = (session, player, person) => ({
		kind: 'seat',
		room: session.sessionId,
		seat: player.id,
		incarnation: player.incarnation,
		host: player.host,
		person: personOf(player, person)
	});

	/** Whether a person's list of tables holds as many as it may (`MAX_TABLES`): a table they opened or joined beyond it would be lost to them. @param {string} person */
	const listFull = (person) => (accountsOf()?.people?.tablesOf(person).length ?? 0) >= MAX_TABLES;

	/** The tables a person hosts or has a seat at, wherever they sign in; one that is gone, or no longer theirs, is forgotten. @param {string} person */
	async function personRooms(person) {
		/** @type {Record<string, any>[]} */
		const rooms = [];
		for (const room of accountsOf()?.people?.tablesOf(person) ?? []) {
			const session = await fetchSession(room).catch(() => undefined);
			const as = session && !session.closed ? personSeat(session, person) : null;
			if (session === undefined) continue; // not readable now: kept
			if (!session || !as) {
				await accountsOf()?.people?.dropTable(person, room);
				continue;
			}
			rooms.push({ room, name: session.name, state: stateOf(session), role: session.host.userId === person ? 'host' : 'player' });
		}
		return { ok: true, rooms };
	}

	/**
	 * Make a seat a person's, stored before it is confirmed: the table's change is written, then the seat is theirs and their list
	 * has it. Refused (`failed`) when the seat is another's by then.
	 * @param {SessionRecord} session @param {PlayerRecord} player @param {string} person @param {() => void} then @param {() => void} failed
	 */
	function bindSeat(session, player, person, then, failed) {
		inOrder(session, () => {
			if (player.userId && player.userId !== person) return failed();
			store(
				session,
				() => storage?.saveMeta(session.sessionId, metaOf(session, { players: [...session.players.values()].map((q) => (q === player ? { ...q, userId: person } : q)) })),
				() => {
					player.userId = person;
					accountsOf()?.people?.addTable(person, session.sessionId);
					then();
				},
				failed
			);
		});
	}

	/**
	 * A seat first entered with a ticket that names a person remembers them, stored before it is confirmed, so that entering it later
	 * with its invite secret acts as that person. A seat that has a person or a user already keeps them (a ticket naming another
	 * person is acted on as it says for its connection, and rebinds nothing). `then` runs when the seat is as it should be, stored or
	 * not (a failed write leaves it unremembered: the ticket still acts).
	 * @param {SessionRecord} session @param {PlayerRecord} player @param {string|null} person @param {() => void} then
	 */
	function rememberPerson(session, player, person, then) {
		if (!person || player.person || player.userId) return then();
		inOrder(session, () => {
			if (player.person || session.players.get(player.id) !== player) return then();
			store(
				session,
				() => storage?.saveMeta(session.sessionId, metaOf(session, { players: [...session.players.values()].map((q) => (q === player ? { ...q, person } : q)) })),
				() => {
					player.person = person;
					then();
				},
				then
			);
		});
	}

	/**
	 * A guest who signs in keeps what their browser holds: each seat they can show the secret of, at a table no site runs, that nobody
	 * has bound, and where they have no seat yet, becomes theirs. Nothing else is touched.
	 * @param {string} person @param {Record<string, any>} p
	 */
	async function claimSeats(person, p) {
		if (!Array.isArray(p.seats) || p.seats.length > MAX_CLAIMS) return fail(400, `Name at most ${MAX_CLAIMS} seats.`);
		let claimed = 0;
		for (const c of p.seats) {
			if (!isPlainObject(c) || typeof c.room !== 'string' || !ID_PATTERN.test(c.room) || typeof c.seat !== 'string') continue;
			const session = await fetchSession(c.room).catch(() => null);
			const player = session?.players.get(c.seat);
			if (!session || !player || session.owner !== null || session.closed || player.userId || (session.api && !session.invites) || !secretMatches(c.secret, player.secretHash) || seatOf(session, person) || listFull(person)) continue;
			await new Promise((done) => bindSeat(session, player, person, () => ((claimed += 1), done(undefined)), () => done(undefined)));
		}
		return { ok: true, claimed };
	}

	return { personSeat, roomAbout, seatCaller, listFull, personRooms, bindSeat, rememberPerson, claimSeats };
}
