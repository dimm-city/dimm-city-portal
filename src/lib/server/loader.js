/**
 * Reading a table from storage into memory: the one load of a stored table that is under way however many ask, a load that has
 * not settled in time is answered as failed, and an id the hub may look for at all (`loadable`).
 */

import { LOAD_TIMEOUT_MS, SESSION_ID_PATTERN } from './limits.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {Pick<SessionRecord, 'activeAt'|'autoEndDays'|'autoDeleteDays'|'closed'|'sittingId'|'sittingEnded'|'paused'|'records'> & { players: { values(): Iterable<{ name: string, host: boolean, connections?: number }> } }} TableState - what the sweep and the room list decide from */

/**
 * @param {{
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   sessions: Map<string, SessionRecord>,
 *   admin: ReturnType<typeof import('./admin.js').createAdmin>['admin'],
 *   opening: ReturnType<typeof import('./admin.js').createAdmin>['opening'],
 *   ended: ReturnType<typeof import('./writers.js').createWriters>['ended'],
 *   restore: (sessionId: string, stored: any) => SessionRecord,
 *   trackWriter: (session: SessionRecord) => void,
 *   afterLoad: (session: SessionRecord) => void
 * }} deps - `afterLoad`: what the hub does with a table just loaded
 */
export function createLoader({ storage, sessions, admin, opening, ended, restore, trackWriter, afterLoad }) {
	/** @type {Map<string, Promise<SessionRecord|null>>} */
	const loads = new Map();

	/**
	 * Read a session from storage into memory. Resolves null when storage has none, rejects when it
	 * cannot be read. Writes nothing.
	 * @param {string} sessionId
	 * @param {{ abandoned: boolean }} attempt - set when nobody waits for this load any more
	 * @returns {Promise<SessionRecord|null>}
	 */
	async function load(sessionId, attempt) {
		const session = await readStored(sessionId);
		if (!session || attempt.abandoned) return null;
		// The record a close discarded, and an acknowledged one, are removed then; one whose removal failed goes now.
		const gone = [...session.records].filter(([, rec]) => rec.state === 'acknowledged').map(([sitting]) => sitting);
		if (session.closed?.discarded && session.closed.sitting) gone.push(session.closed.sitting);
		for (const sitting of gone) storage?.removeRecord?.(sessionId, sitting).catch((e) => console.error('Portal could not remove a record', e));
		sessions.set(sessionId, session);
		trackWriter(session);
		afterLoad(session);
		return session;
	}

	/**
	 * A session as storage holds it, made from its files but not put in memory. Null when storage has none; rejects when it cannot be read.
	 * @param {string} sessionId
	 */
	async function readStored(sessionId) {
		const stored = await storage?.load(sessionId);
		// What is stored under a key is that key's table only: an API table's files are never another id's table.
		if (!stored || (stored.meta?.api === true) !== admin.rooms.has(sessionId)) return null;
		const current = new Map(stored.meta.records ?? []).get(stored.meta.sittingId);
		const record = current && current.state !== 'acknowledged' ? await storage?.loadRecord?.(sessionId, stored.meta.sittingId) : null;
		return restore(sessionId, { ...stored, record });
	}

	/** An id the hub may look for in storage: a browser's table has 16 characters; the others are the tables a site opened. @param {string} id */
	const loadable = (id) => !opening.has(id) && (SESSION_ID_PATTERN.test(id) || admin.rooms.has(id));

	/** The one load of a stored session that is under way, or a new one. @param {string} sessionId */
	function loadingOf(sessionId) {
		let loading = loads.get(sessionId);
		if (!loading) {
			const attempt = { abandoned: false };
			const started = new Promise((resolve, reject) => {
				const timer = setTimeout(() => {
					attempt.abandoned = true;
					reject(new Error('The load did not finish in time'));
				}, LOAD_TIMEOUT_MS);
				timer.unref();
				load(sessionId, attempt).then(resolve, reject).finally(() => clearTimeout(timer));
			}).finally(() => {
				if (loads.get(sessionId) === started) loads.delete(sessionId);
			});
			loads.set(sessionId, started);
			loading = started;
		}
		return /** @type {Promise<SessionRecord|null>} */ (loading);
	}

	/**
	 * The session an id names, loaded from storage if need be: null when there is none (or it is gone for good); rejects when storage cannot be read.
	 * @param {string} sessionId
	 * @returns {Promise<SessionRecord|null>}
	 */
	async function fetchSession(sessionId) {
		await opening.get(sessionId);
		const live = sessions.get(sessionId);
		if (live) return live;
		if (!storage || !loadable(sessionId) || ended.has(sessionId) || admin.gone.has(sessionId)) return null;
		return loadingOf(sessionId);
	}

	/**
	 * Where a table stands, as its stored small fields say, read without loading it: no part, snapshot, log or record is read and the
	 * hub keeps nothing of it, so a look at every table (the sweep, the list) holds none and counts none against the limits. One in
	 * memory is that one. Null when there is none; rejects when storage cannot be read.
	 * @param {string} sessionId
	 * @returns {Promise<TableState|null>}
	 */
	async function peekSession(sessionId) {
		await opening.get(sessionId);
		const live = sessions.get(sessionId);
		if (live) return live;
		if (!storage || !loadable(sessionId) || ended.has(sessionId) || admin.gone.has(sessionId)) return null;
		const meta = await storage.loadMeta(sessionId);
		if (!meta || (meta.api === true) !== admin.rooms.has(sessionId)) return null;
		const { activeAt, autoEndDays, autoDeleteDays, closed, sittingId, sittingEnded, paused, players } = meta;
		return { activeAt, autoEndDays, autoDeleteDays, closed, sittingId, sittingEnded, paused, players, records: new Map(meta.records) };
	}

	return { fetchSession, peekSession, loadingOf, loadable };
}
