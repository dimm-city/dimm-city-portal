/**
 * What belongs to no table: this Portal's id, the operator key, the sites, the ids that are gone for good and the tables the API
 * opened, kept apart from the tables in the storage's folder; and the operator's commands on sites (a site's key is shown once, only
 * a hash of it is kept).
 */

import { authorize } from './callers.js';
import { MAX_ENDED_TABLES } from './limits.js';
import { newOpaqueId } from './seats.js';
import { ticketSecret } from './token.js';
import { cleanName, fail, hashSecret } from './values.js';
import { randomBytes } from 'crypto';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./callers.js').Caller} Caller */

/**
 * The admin state, made before the tables' storage: which ids are API tables decides the key a table is stored under.
 * @param {{ loadAdmin?: () => Promise<any>, saveAdmin?: (state: Record<string, any>) => Promise<void> }|undefined} storage - the
 *   `storage` option as given: only its optional `loadAdmin` and `saveAdmin`, which name no table
 */
export function createAdmin(storage) {
	/** What belongs to no table: this Portal's id, the operator key, the sites, the room ids that are gone for good. */
	const admin = {
		portalId: newOpaqueId(),
		operatorKey: '',
		/** @type {Map<string, { id: string, name: string, keyHash: string, ticketSecret: string, revoked: boolean, createdAt: string }>} */
		sites: new Map(),
		/** id → the site that had opened it */
		/** @type {Map<string, string|null>} */
		gone: new Map(),
		/** The receipt of each table closed from outside, kept for good: a retried close answers it, also after the table is deleted. @type {Map<string, Record<string, any>>} */
		receipts: new Map(),
		/** The tables opened through the API. @type {Map<string, { owner: string|null, name: string }>} */
		rooms: new Map(),
		/** The browsers' tables that have ended, the newest `MAX_ENDED_TABLES`: joining one is told it has ended. @type {Set<string>} */
		ended: new Set()
	};

	/** API tables being opened, or deleted, that are not in `admin.rooms` at this moment: their storage key is still an API one. @type {Set<string>} */
	const apiIds = new Set();

	/** The tables being opened: done when the open is stored, or has failed. @type {Map<string, Promise<void>>} */
	const opening = new Map();

	let adminTail = Promise.resolve();

	/** Write the admin state, one write at a time. Rejects when it could not be stored. */
	function saveAdmin() {
		if (typeof storage?.saveAdmin !== 'function') return Promise.resolve();
		const run = adminTail.then(() =>
			storage?.saveAdmin?.({
				portalId: admin.portalId,
				operatorKey: admin.operatorKey,
				sites: [...admin.sites.values()],
				gone: [...admin.gone],
				receipts: [...admin.receipts],
				rooms: [...admin.rooms],
				ended: [...admin.ended]
			})
		);
		adminTail = run.catch(() => {});
		return run;
	}

	/** Whether a table is one the API opened (or is opening, or deleting): stored under the hashed key. @param {string} id */
	const isApiRoom = (id) => admin.rooms.has(id) || apiIds.has(id);

	/** Read the admin state, or make it on first start: the operator key is kept in the storage's folder, never in a setting. */
	async function readAdmin() {
		const stored = await storage?.loadAdmin?.();
		// An admin state with no operator key is not this Portal's: making a new one would drop its sites and tables.
		if (stored && typeof stored.operatorKey !== 'string') throw new Error('Portal: admin.json has no operator key; it is left as it is and the API is off');
		if (stored) {
			admin.portalId = stored.portalId;
			admin.operatorKey = stored.operatorKey;
			for (const site of stored.sites ?? []) admin.sites.set(site.id, site);
			for (const [id, owner] of stored.gone ?? []) admin.gone.set(id, owner);
			for (const [id, receipt] of stored.receipts ?? []) admin.receipts.set(id, receipt);
			for (const [id, room] of stored.rooms ?? []) admin.rooms.set(id, room);
			for (const id of stored.ended ?? []) admin.ended.add(id);
			return;
		}
		admin.operatorKey = `dco_${randomBytes(24).toString('base64url')}`;
		await saveAdmin();
	}

	/** A browser's table has ended: from now on, joining it is told so. The oldest is forgotten past `MAX_ENDED_TABLES`. @param {string} id */
	function tableEnded(id) {
		admin.ended.add(id);
		if (admin.ended.size > MAX_ENDED_TABLES) admin.ended.delete(/** @type {string} */ (admin.ended.values().next().value));
		saveAdmin().catch((e) => console.error('Portal could not save its tables', e));
	}

	/** Resolves when the admin writes asked for so far are done or have failed. */
	const adminSettled = () => adminTail;

	return { admin, apiIds, opening, isApiRoom, saveAdmin, readAdmin, adminSettled, tableEnded };
}

/**
 * The operator's commands on sites. A site key is shown once; only a hash of it is kept. Revoking a site drops the sockets its
 * tickets let in.
 * @param {{
 *   admin: ReturnType<typeof createAdmin>['admin'],
 *   saveAdmin: ReturnType<typeof createAdmin>['saveAdmin'],
 *   sessions: Map<string, SessionRecord>,
 *   dropTicketSockets: (session: SessionRecord, site?: string, reason?: string) => void
 * }} deps
 */
export function createSiteCommands({ admin, saveAdmin, sessions, dropTicketSockets }) {
	/** @param {string} command @param {Caller} caller @param {Record<string, any>} p */
	return async function sitesCommand(command, caller, p) {
		const denied = authorize(caller, command);
		if (denied) return fail(denied.status, denied.error);
		if (command === 'sites.list') {
			return { ok: true, sites: [...admin.sites.values()].map((s) => ({ site: s.id, name: s.name, revoked: s.revoked, createdAt: s.createdAt })) };
		}
		if (command === 'sites.create') {
			const name = cleanName(p.name);
			if (!name) return fail(400, 'A name of 1 to 60 characters is required.');
			const id = randomBytes(8).toString('hex');
			const key = `dcs_${id}_${randomBytes(24).toString('base64url')}`;
			admin.sites.set(id, { id, name, keyHash: hashSecret(key), ticketSecret: ticketSecret(key), revoked: false, createdAt: new Date().toISOString() });
			try {
				await saveAdmin();
			} catch (e) {
				console.error('Portal could not save its sites', e);
				admin.sites.delete(id);
				return fail(503, 'That could not be saved. Try again.');
			}
			return { ok: true, site: id, name, key, portal: admin.portalId };
		}
		const site = typeof p.site === 'string' ? admin.sites.get(p.site) : undefined;
		if (!site) return fail(404, 'No such site.');
		if (!site.revoked) {
			site.revoked = true;
			try {
				await saveAdmin();
			} catch (e) {
				console.error('Portal could not save its sites', e);
				site.revoked = false;
				return fail(503, 'That could not be saved. Try again.');
			}
			// Its tickets let nobody in now, and nobody they let in stays.
			for (const session of sessions.values()) dropTicketSockets(session, site.id, 'The site that runs this table can no longer let anyone in.');
		}
		return { ok: true, site: site.id, revoked: true };
	}
}
