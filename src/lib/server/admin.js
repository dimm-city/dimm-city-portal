/**
 * What belongs to no table: this Portal's id, the operator key, the sites, the ids that are gone for good and the tables the API
 * opened, kept apart from the tables in the storage's folder; and the operator's commands on sites (a site's key is shown once, only
 * a hash of it is kept).
 */

import { authorize } from './callers.js';
import { newOpaqueId } from './seats.js';
import { ticketSecret } from './token.js';
import { cleanName, fail, hashSecret } from './values.js';
import { randomBytes } from 'crypto';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./callers.js').Caller} Caller */

/**
 * @param {{
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   sessions: Map<string, SessionRecord>,
 *   dropTicketSockets: (session: SessionRecord, site?: string) => void
 * }} deps
 */
export function createAdmin({ storage, sessions, dropTicketSockets }) {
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
		rooms: new Map()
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
				rooms: [...admin.rooms]
			})
		);
		adminTail = run.catch(() => {});
		return run;
	}

	/** The operator's commands on sites. A site key is shown once; only a hash of it is kept. @param {string} command @param {Caller} caller @param {Record<string, any>} p */
	async function sitesCommand(command, caller, p) {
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
			for (const session of sessions.values()) dropTicketSockets(session, site.id);
		}
		return { ok: true, site: site.id, revoked: true };
	}

	/** Read the admin state, or make it on first start: the operator key is kept in the storage's folder, never in a setting. */
	async function readAdmin() {
		const stored = await storage?.loadAdmin?.();
		if (stored && typeof stored.operatorKey === 'string') {
			admin.portalId = stored.portalId;
			admin.operatorKey = stored.operatorKey;
			for (const site of stored.sites ?? []) admin.sites.set(site.id, site);
			for (const [id, owner] of stored.gone ?? []) admin.gone.set(id, owner);
			for (const [id, receipt] of stored.receipts ?? []) admin.receipts.set(id, receipt);
			for (const [id, room] of stored.rooms ?? []) admin.rooms.set(id, room);
			return;
		}
		admin.operatorKey = `dco_${randomBytes(24).toString('base64url')}`;
		await saveAdmin();
	}

	/** Resolves when the admin writes asked for so far are done or have failed. */
	const adminSettled = () => adminTail;

	return { admin, apiIds, opening, saveAdmin, readAdmin, adminSettled, sitesCommand };
}
