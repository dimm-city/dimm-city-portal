/**
 * The tables a hub holds in memory, by id, and what they cost: a new browser table's id, how many tables an address opened, and
 * whether more bytes in a table's log would take every table's logs (or the address's share of them) past the hub's total.
 */

import { randomBytes } from 'crypto';
import { scenesCost } from './scenes.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */

/**
 * @param {{ totalLogBytes: number, addressShare: number, maxLogBytes: number }} limits - `totalLogBytes` and `addressShare` from the
 *   `limits` option; `maxLogBytes`: what one table's board may cost, unless it was stored over it
 */
export function createTables({ totalLogBytes, addressShare, maxLogBytes }) {
	/** @type {Map<string, SessionRecord>} */
	const sessions = new Map();

	/** A browser's table id no table here has. */
	function newId() {
		for (;;) {
			const id = randomBytes(12).toString('base64url');
			if (!sessions.has(id)) return id;
		}
	}

	/** How many tables an address opened. @param {string} address */
	function openedBy(address) {
		let n = 0;
		for (const s of sessions.values()) if (s.address === address) n += 1;
		return n;
	}

	/** What a session counts for in the total: its log, its scenes set aside, and how far an upload under way would take the log above that. @param {SessionRecord} s */
	const logCost = (s) => s.logBytes + scenesCost(s.scenes) + (s.upload ? Math.max(0, s.upload.cost - s.logBytes) : 0);

	/**
	 * Whether `extra` more bytes in `session` would take every session's log, or those of the address that
	 * created it, past the total (`'total'`) or the address's share of it (`'address'`).
	 * @param {SessionRecord} session
	 * @param {number} extra
	 * @returns {'total'|'address'|null}
	 */
	function overTotal(session, extra) {
		if (totalLogBytes === Infinity) return null;
		let total = extra;
		let mine = extra;
		for (const s of sessions.values()) {
			total += logCost(s);
			if (session.address !== undefined && s.address === session.address) mine += logCost(s);
		}
		if (total > totalLogBytes) return 'total';
		return session.address !== undefined && mine > totalLogBytes * addressShare ? 'address' : null;
	}

	/** The tables that share the blame for `full`: all of them, or those of the session's address. @param {SessionRecord} session @param {'total'|'address'} full */
	const sharing = (session, full) => (full === 'total' ? sessions.values() : [...sessions.values()].filter((s) => s.address === session.address));

	/** What a session's board may cost: `maxLogBytes`, or more for a board stored over it (`restore`). @param {SessionRecord} session */
	const boundOf = (session) => session.bound ?? maxLogBytes;

	return { sessions, newId, openedBy, overTotal, sharing, boundOf, maxLogBytes };
}
