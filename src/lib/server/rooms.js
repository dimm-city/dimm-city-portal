/**
 * A table's life through the API: opening one, importing one, changing its name or settings, deleting it, and how a caller sees a
 * table and the list of tables. A table's settings are stored (in the writers' order) before they are said.
 */

import { cleanFogOp } from './boardCommands.js';
import { authorize } from './callers.js';
import { CODES } from './codes.js';
import { itemFor } from './items.js';
import { CONTRACT, DAY_MS, MAX_AUTO_DAYS, MAX_FOG_OPS, RESERVE_MISSING, SETTING_NAMES } from './limits.js';
import { freezeHeader, reserveMissing, sha256 } from './records.js';
import { readExport } from './roomExport.js';
import { newestPin, pinKey, ruleSetFor } from './rulesets.js';
import { FIRST_SCENE, firstScenes } from './scenes.js';
import { newPlayer, newSecret } from './seats.js';
import { targetFor } from './targets.js';
import { cleanName, fail, hashSecret, isPlainObject } from './values.js';
import { stateOf, viewer } from './views.js';
import { randomBytes } from 'crypto';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./callers.js').Caller} Caller */

/**
 * @param {{
 *   writing: ReturnType<typeof import('./writers.js').createWriters>,
 *   adminState: ReturnType<typeof import('./admin.js').createAdmin>,
 *   roomStorage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>,
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   io: import('socket.io').Server,
 *   sessions: Map<string, SessionRecord>,
 *   restore: (sessionId: string, stored: any) => SessionRecord,
 *   peekSession: (sessionId: string) => Promise<import('./loader.js').TableState|null>,
 *   exportDoc: ReturnType<typeof import('./sittings.js').createSittings>['exportDoc'],
 *   personRooms: ReturnType<typeof import('./tablePeople.js').createTablePeople>['personRooms'],
 *   ruleSets: ReturnType<typeof import('./rulesets.js').installRuleSets>,
 *   defaults: { autoEndDays: number|null, autoDeleteDays: number|null, privateForGuests: boolean }
 * }} deps - `defaults`: what a table opened without its own settings is given (dispatch.js asks again a command for an id another request is opening)
 */
export function createRooms({ writing, adminState, roomStorage, sockets, io, sessions, restore, peekSession, exportDoc, personRooms, ruleSets, defaults }) {
	const { inOrder, store, metaOf, trackWriter, persistSnapshot, writers } = writing;
	const { admin, apiIds, opening, saveAdmin } = adminState;
	const { storage, fileBytes, keepsRecords } = roomStorage;
	const { destroySession, hasBoundSockets } = sockets;
	const { autoEndDays, autoDeleteDays, privateForGuests } = defaults;

	/** Store a change to the table's own settings, then say so. Resolves false when it could not be stored. @param {SessionRecord} session @param {Record<string, any>} [change] - none: the whole table */
	const commitMeta = (session, change) =>
		new Promise((resolve) =>
			inOrder(session, () => store(session, () => storage?.saveMeta(session.sessionId, metaOf(session, change), true), () => resolve(true), () => resolve(false)))
		);

	/** @param {Record<string, any>} p @returns {{ error: string, status?: number }|{ name?: string, invites?: boolean, autoEndDays?: number|null, autoDeleteDays?: number|null, privateForGuests?: boolean, ruleSetName?: string|null }} */
	function roomSettings(p) {
		const out = /** @type {{ name?: string, invites?: boolean, autoEndDays?: number|null, autoDeleteDays?: number|null, privateForGuests?: boolean, ruleSetName?: string|null }} */ ({});
		if (p.name !== undefined) {
			const name = cleanName(p.name);
			if (!name) return { error: 'A name of 1 to 60 characters is required.' };
			out.name = name;
		}
		if (p.settings !== undefined) {
			const s = p.settings;
			const days = (/** @type {unknown} */ v) => v === undefined || v === null || (Number.isInteger(v) && /** @type {number} */ (v) >= 1 && /** @type {number} */ (v) <= MAX_AUTO_DAYS);
			const bool = (/** @type {unknown} */ v) => v === undefined || typeof v === 'boolean';
			const contract = (/** @type {unknown} */ v) => v === undefined || (Number.isSafeInteger(v) && /** @type {number} */ (v) >= 1);
			if (!isPlainObject(s) || !bool(s.invites) || !bool(s.privateForGuests) || !days(s.autoEndDays) || !days(s.autoDeleteDays) || !contract(s.contract) || Object.keys(s).some((k) => !['contract', 'ruleset', ...SETTING_NAMES].includes(k))) {
				return { error: 'Settings are { invites, privateForGuests: true or false, autoEndDays, autoDeleteDays: whole days or null, ruleset: a rule set\u2019s name or null, contract: a whole number }.' };
			}
			if (s.ruleset !== undefined && s.ruleset !== null && !(typeof s.ruleset === 'string' && newestPin(ruleSets, s.ruleset))) {
				return { error: 'This Portal does not have that rule set.', status: 409 };
			}
			if (s.ruleset !== undefined) out.ruleSetName = s.ruleset;
			// The contract is a requirement checked now, not a setting kept: a table that needs more than this Portal has is refused.
			if (s.contract > CONTRACT) return { error: `That table needs contract version ${s.contract}; this Portal keeps version ${CONTRACT}.`, status: 409 };
			for (const k of SETTING_NAMES) if (s[k] !== undefined) /** @type {any} */ (out)[k] = s[k];
		}
		return out;
	}

	/** Open a table through the API. @param {Caller} caller @param {Record<string, any>} p */
	async function openRoom(caller, p) {
		const settings = roomSettings(p);
		if ('error' in settings) return fail(settings.status ?? 400, settings.error);
		const hostName = p.hostName === undefined ? 'Host' : cleanName(p.hostName);
		if (!hostName) return fail(400, 'A name of 1 to 60 characters is required.');
		const host = newPlayer(hostName, true, null, newSecret(), { id: 'host' });
		/** @type {SessionRecord} */
		const session = {
			sessionId: p.room,
			sittingId: '',
			generationId: '',
			paused: false,
			sittingEnded: true,
			api: true,
			owner: caller.kind === 'site' ? caller.site : null,
			invites: settings.invites ?? true,
			autoEndDays: settings.autoEndDays === undefined ? autoEndDays : settings.autoEndDays,
			autoDeleteDays: settings.autoDeleteDays === undefined ? (caller.kind === 'site' ? null : autoDeleteDays) : settings.autoDeleteDays,
			privateForGuests: settings.privateForGuests ?? privateForGuests,
			activeAt: Date.now(),
			targets: new Map(),
			gifts: null,
			epochs: new Map([['host', 1]]),
			locked: false,
			removed: [],
			epoch: randomBytes(12).toString('base64url'),
			name: settings.name ?? p.room,
			scene: 0,
			scenes: firstScenes(),
			sceneId: FIRST_SCENE,
			host,
			players: new Map([[host.id, host]]),
			diceRolls: [],
			chat: [],
			chatId: 0,
			items: new Map(),
			itemsGone: new Set(),
			itemOps: new Map(),
			seq: 0,
			records: new Map(),
			ruleset: null,
			ruleSetName: settings.ruleSetName ?? null,
			turns: null,
			files: new Map(),
			closed: null,
			commands: [],
			commandSizes: [],
			commandCosts: [],
			lastId: 0,
			logBytes: 0,
			snapshot: null,
			upload: null,
			elements: new Map(),
			fog: [],
			fogBytes: 0,
			emptyTimer: null,
			wanted: false
		};
		return admit(session, caller);
	}

	/**
	 * Make a table that has just been built exist: stored first, then listed, then found. Nobody finds it until it is
	 * stored: a command for its id meanwhile waits for the open (`fetchSession`).
	 * @param {SessionRecord} session @param {Caller} caller @param {() => Promise<void>} [prepare] - stored first (an import's files)
	 */
	async function admit(session, caller, prepare) {
		const id = session.sessionId;
		/** @type {() => void} */
		let opened = () => {};
		opening.set(id, new Promise((resolve) => (opened = resolve)));
		apiIds.add(id);
		trackWriter(session);
		try {
			await prepare?.();
			if (await commitMeta(session)) {
				admin.rooms.set(id, { owner: session.owner, name: session.name });
				try {
					await saveAdmin();
					sessions.set(id, session);
					persistSnapshot(session);
					return roomView(session, caller);
				} catch (e) {
					console.error('Portal could not save its tables', e);
					admin.rooms.delete(id);
					await storage?.remove(id).catch(() => {});
				}
			}
			writers.delete(id);
			return fail(503, 'That could not be saved. Try again.');
		} catch (e) {
			console.error('Portal could not open a table', e);
			writers.delete(id);
			await storage?.remove(id).catch(() => {});
			return fail(503, 'That could not be saved. Try again.');
		} finally {
			apiIds.delete(id);
			opening.delete(id);
			opened();
		}
	}

	/**
	 * Open a table from a room export (`PUT …/export`): the site's, as it stood at a Pause or an End, on this Portal or another.
	 * A paused one is paused here, in the same generation, until the site resumes it; the seats get new secrets.
	 * @param {Caller} caller @param {Record<string, any>} p
	 */
	async function importRoom(caller, p) {
		if (!keepsRecords || !fileBytes) return fail(501, 'This Portal\u2019s storage cannot keep a sitting\u2019s record and files.');
		const { room, name, settings, ...document } = p;
		const read = readExport(document);
		if ('error' in read) return fail(400, read.error);
		const given = roomSettings({ name, settings });
		if ('error' in given) return fail(given.status ?? 400, given.error);
		const { doc } = read;
		/** @type {{ fog: Record<string, any>[] }[]} */
		const fogged = [doc, ...doc.scenes.flatMap((/** @type {import('./types.js').Scene} */ s) => s.board ?? [])];
		for (const board of fogged) {
			const fog = board.fog.map(cleanFogOp).filter((op) => op !== null);
			if (fog.length !== board.fog.length || fog.length > MAX_FOG_OPS) return fail(400, 'That is not a room export: its fog.');
			board.fog = fog;
		}
		const paused = doc.state === 'paused';
		// A paused room is imported only with room in its record for every reduction it still needs (an ended one is never resumed).
		if (paused && reserveMissing({ count: doc.record.lines.length, lines: doc.record.lines }, { targets: doc.targets, seats: doc.seats.length - 1, items: doc.items })) return fail(409, RESERVE_MISSING, { code: CODES.reserveMissing });
		const meta = {
			name: given.name ?? room,
			hostId: 'host',
			sittingId: doc.sitting,
			sittingEnded: !paused,
			generation: doc.generation,
			paused,
			api: true,
			owner: caller.kind === 'site' ? caller.site : null,
			invites: given.invites ?? true,
			autoEndDays: given.autoEndDays === undefined ? autoEndDays : given.autoEndDays,
			autoDeleteDays: given.autoDeleteDays === undefined ? (caller.kind === 'site' ? null : autoDeleteDays) : given.autoDeleteDays,
			privateForGuests: given.privateForGuests ?? privateForGuests,
			activeAt: Date.now(),
			// The board is the export's: it carries no scene number, so its seats are asked for a token at the next Load scene
			scene: 0,
			scenes: doc.scenes,
			sceneId: doc.sceneId,
			targets: doc.targets,
			gifts: doc.gifts,
			epochs: doc.epochs,
			// An imported table is the API's: its seats are the caller's to make, so it has no lock and no removed people.
			locked: false,
			removed: [],
			players: doc.seats.map((/** @type {any} */ q) => ({ id: q.id, incarnation: q.incarnation, name: q.name, host: q.host, secretHash: hashSecret(newSecret()), userId: null, diceState: '' })),
			diceRolls: [],
			chat: [],
			chatId: 0,
			items: doc.items,
			itemsGone: doc.itemsGone,
			itemOps: [],
			fog: doc.fog,
			seq: doc.seq,
			records: paused ? [[doc.sitting, { state: 'paused', count: doc.record.lines.length, generations: doc.record.generations, header: null, seats: doc.seats, ...(doc.record.reductionsOnly ? { reductionsOnly: true } : {}) }]] : [],
			ruleset: doc.ruleset,
			ruleSetName: given.ruleSetName ?? null,
			files: [...read.files].map(([id, f]) => [id, { type: f.type, size: f.bytes.length, sha256: sha256(f.bytes) }]),
			closed: null
		};
		let session;
		try {
			session = restore(room, { meta, snapshot: { ...doc.board, sequences: [] }, record: paused ? doc.record.lines : null });
		} catch (e) {
			console.error('Portal could not read a room export', e);
			return fail(400, 'That is not a room export this Portal can open.');
		}
		return admit(session, caller, async () => {
			for (const [id, f] of read.files) await fileBytes.put(room, id, f.bytes);
			if (!paused) return;
			await storage?.appendRecord?.(room, doc.sitting, doc.record.lines);
			// The record's header is made again here, for the room as it now stands: its export digest pairs with this Portal's own export.
			const rec = /** @type {SittingRecord} */ (session.records.get(doc.sitting));
			const header = freezeHeader(rec, {
				op: doc.pause.op,
				room,
				sitting: doc.sitting,
				generation: doc.generation,
				state: 'paused',
				at: doc.pause.at,
				finalSeq: doc.seq,
				exportDigest: sha256(await exportDoc(session, 'paused', rec, doc.pause)),
				ruleset: doc.ruleset,
				targets: session.targets.values()
			});
			session.records.set(doc.sitting, { ...rec, header });
		});
	}

	/**
	 * Change a table's name or settings. The host changes the name and the rule set of a table opened in the browser; every other
	 * setting, and an API table's, is the operator's or the site's.
	 * @param {SessionRecord} session @param {Caller} caller @param {Record<string, any>} p
	 */
	async function updateRoom(session, caller, p) {
		if (session.closed) return fail(409, 'That table is closed.', { code: CODES.roomClosed });
		if (caller.kind === 'seat' && (session.api || Object.keys(p.settings ?? {}).some((k) => k !== 'ruleset'))) return fail(403, 'Only the name and the rule set of a table opened in the browser are its host\u2019s to change.');
		const settings = roomSettings(p);
		if ('error' in settings) return fail(settings.status ?? 400, settings.error);
		const { name, ruleSetName, ...kept } = settings;
		/** @type {Partial<SessionRecord>} */
		const change = { ...kept, ...(name === undefined ? {} : { name }) };
		// A browser's table has the one sitting: it plays by the rule set at once. Its characters are made for the one it has.
		if (session.api) Object.assign(change, ruleSetName === undefined ? {} : { ruleSetName });
		else if (ruleSetName !== undefined && ruleSetName !== (session.ruleset?.name ?? null)) {
			if ([...session.targets.values()].some((t) => t.state === 'present')) return fail(409, 'The characters at this table are made for its rule set. Remove them first.', { field: 'ruleset' });
			change.ruleset = ruleSetName === null ? null : newestPin(ruleSets, ruleSetName);
		}
		if (!(await commitMeta(session, change))) return fail(503, 'That change could not be saved. Try again.');
		Object.assign(session, change);
		if (change.ruleset !== undefined) for (const q of session.players.values()) q.diceState = '';
		io.to(session.sessionId).emit('tableChanged', { sessionId: session.sessionId, name: session.name, ruleset: ruleSetFor(session.ruleset ? ruleSets.get(pinKey(session.ruleset)) : undefined, !!session.api) });
		if (session.api && admin.rooms.has(session.sessionId)) {
			admin.rooms.set(session.sessionId, { owner: session.owner, name: session.name });
			await saveAdmin().catch((e) => console.error('Portal could not save its tables', e));
		}
		return roomView(session, caller);
	}

	/** What a delete answers, the first time and on a repeat. @param {string} id */
	const deleted = (id) => ({ ok: true, room: id, deleted: true });

	/** Remove a table and everything in it. Its id is never used again. @param {SessionRecord} session */
	async function deleteRoom(session) {
		const id = session.sessionId;
		// Until its files are removed, an API table's storage key is still its own.
		if (session.api) apiIds.add(id);
		admin.gone.set(id, session.owner);
		admin.rooms.delete(id);
		if (session.closed) admin.receipts.set(id, session.closed);
		try {
			await saveAdmin();
		} catch (e) {
			console.error('Portal could not save its tables', e);
			admin.gone.delete(id);
			admin.receipts.delete(id);
			if (session.api) admin.rooms.set(id, { owner: session.owner, name: session.name });
			apiIds.delete(id);
			return fail(503, 'That could not be done right now. Try again in a moment.');
		}
		return new Promise((resolve) =>
			destroySession(session, () => {
				apiIds.delete(id);
				// Storage removed the table's folder; a Portal with no storage holds the files in memory.
				if (!storage) for (const file of session.files.keys()) fileBytes?.drop(id, file);
				resolve(deleted(id));
			})
		);
	}

	/** When a stored table is deleted if nobody plays at it (the sweep of PortalServer.js), or null. @param {SessionRecord} session */
	const deletesAt = (session) =>
		storage && session.autoDeleteDays ? new Date((hasBoundSockets(session) ? Date.now() : session.activeAt) + session.autoDeleteDays * DAY_MS).toISOString() : null;

	/**
	 * The table as one caller may see it: staff (a site or an operator, who are no seat) see what the host does and the participations that have left, a seat what its audiences allow. `compact` leaves out what
	 * grows with a sitting and no access decision needs: the items, and each participation's sheet and basics.
	 * @param {SessionRecord} session @param {Caller} caller @param {boolean} [compact]
	 */
	function roomView(session, caller, compact = false) {
		const seat = (caller.kind === 'seat' && session.players.get(caller.seat)) || session.host;
		const who = viewer(seat, caller.kind === 'seat' ? caller.person : null, caller.kind !== 'seat');
		const staff = seat.host;
		// A closed table is its state and its receipt: nothing of the sitting it discarded.
		if (session.closed) return { ok: true, room: session.sessionId, name: session.name, state: 'closed', receipt: session.closed };
		return {
			ok: true,
			room: session.sessionId,
			name: session.name,
			state: stateOf(session),
			// Whether a site runs this table: its sittings are started by that site alone (the screens offer no Start).
			managed: session.owner !== null,
			// Whether the table stays when its session ends: one opened in the browser goes with it.
			kept: !!session.api,
			// Whether this Portal stores its tables: with no storage one goes when the Portal stops.
			stored: !!storage,
			// For the list of a seat's tables: when anything of this one was last stored, the last seat leaving included. Whoever is there now is in `seats`.
			...(caller.kind === 'seat' ? { active: new Date(session.activeAt).toISOString() } : {}),
			deletes: deletesAt(session),
			ruleset: session.ruleset,
			sitting: session.sittingId || null,
			generation: session.generationId || null,
			settings: { invites: session.invites, privateForGuests: session.privateForGuests, autoEndDays: session.autoEndDays, autoDeleteDays: session.autoDeleteDays, ruleset: session.api ? session.ruleSetName : (session.ruleset?.name ?? null) },
			// Its host has locked it: nobody new joins by its link.
			...(session.locked ? { locked: true } : {}),
			seats: [...session.players.values()].map((p) => ({ id: p.id, name: p.name, host: p.host, connected: p.connections > 0, ...(p.host ? {} : { colour: p.colour }), ...(staff ? { incarnation: p.incarnation } : {}) })),
			...(compact ? {} : { items: [...session.items.values()].map((item) => itemFor(seat, item)).filter((item) => item !== null) }),
			...(compact && staff ? { retiredSeats: retiredSeats(session), hostRemovedSeats: hostRemovedSeats(session) } : {}),
			...(compact || !staff ? {} : { gifts: session.gifts ?? [] }),
			targets: [...session.targets.values()]
				.map((target) => targetFor(who, target))
				.filter((target) => target !== null)
				.map((target) => (compact ? lean(target) : target))
		};
	}

	/**
	 * The seats taken away, from the seat epochs and the live seats: for each id, the last incarnation that has ended (every one
	 * before it has ended too). A seat removed before anything was registered for it is here as well. @param {SessionRecord} session
	 */
	const retiredSeats = (session) =>
		[...session.epochs].flatMap(([id, epoch]) => {
			const live = session.players.get(id);
			const incarnation = live ? live.incarnation - 1 : epoch;
			return incarnation >= 1 ? [{ id, incarnation }] : [];
		});

	/**
	 * The seats the host removed (the Players panel's Remove) in this sitting, from its record's `seat.delete` lines whose actor is
	 * the host, not a site or the operator: for each id, the last incarnation the host removed. A seat that may delete a seat is the
	 * host's (`callers.js`), and a person is one only as a table's host, as `decideSeat` takes a Remove to be the host's. The lines are
	 * the record's, so this holds through a restart, a Pause and a Resume. @param {SessionRecord} session
	 */
	function hostRemovedSeats(session) {
		/** @type {Map<string, number>} */
		const removed = new Map();
		for (const line of session.records.get(session.sittingId)?.lines ?? []) {
			if (!line.includes('"type":"seat.delete"')) continue;
			const { type, actor, data } = JSON.parse(line);
			if (type === 'seat.delete' && ('seat' in actor || actor.caller === 'person')) removed.set(data.seat, data.incarnation);
		}
		return [...removed].map(([id, incarnation]) => ({ id, incarnation }));
	}

	/** A participation without its sheet and basics. @param {Record<string, any>} target */
	const lean = ({ sheet: _sheet, basics: _basics, ...rest }) => rest;

	/**
	 * What the operator's list says of a table: where it stands, who has a seat and is there, and when it was last used.
	 * @param {import('./loader.js').TableState} table
	 */
	const standing = (table) => {
		const seats = [...table.players.values()].map(({ name, host, connections }) => ({ name, host, connected: !!connections }));
		return { state: stateOf(table), seats, active: new Date(seats.some((s) => s.connected) ? Date.now() : table.activeAt).toISOString() };
	};

	/** @param {Caller} caller */
	async function roomsList(caller) {
		const denied = authorize(caller, 'rooms.list');
		if (denied) return fail(denied.status, denied.error);
		if (caller.kind === 'person') return personRooms(caller.person);
		const listed = [...admin.rooms].filter(([, r]) => caller.kind === 'operator' || (caller.kind === 'site' && r.owner === caller.site));
		// Each with where it stands, so a screen needs no read of each table; one that cannot be read now has no state. Read one at a
		// time from what is stored (`peekSession`): the list loads no table and holds no more than one read at once.
		const rooms = [];
		for (const [room, r] of listed) {
			const session = await peekSession(room).catch(() => null);
			if (caller.kind === 'operator') rooms.push({ room, name: r.name, ...(session ? standing(session) : {}), owner: r.owner });
			else rooms.push({ room, name: r.name, ...(session ? { state: stateOf(session) } : {}) });
		}
		if (caller.kind !== 'operator') return { ok: true, rooms };
		// The operator sees every table: the ones a browser opened too, with no owner. One in memory is read there; a stored one from its
		// metadata alone, so the list loads no table (a loaded table is held, and the sweep would keep it).
		const live = [...sessions.values()].filter((s) => !s.api);
		for (const s of live) rooms.push({ room: s.sessionId, name: s.name, ...standing(s), owner: null });
		const inMemory = new Set(live.map((s) => s.sessionId));
		for (const m of (await storage?.browserTables?.()) ?? []) {
			if (!inMemory.has(m.id)) rooms.push({ room: m.id, name: m.name, ...standing(/** @type {any} */ (m)), owner: null });
		}
		return { ok: true, rooms };
	}

	return { commitMeta, openRoom, importRoom, updateRoom, deleteRoom, deleted, roomView, roomsList };
}
