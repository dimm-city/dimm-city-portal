/**
 * The one gate. Every command, from a socket's handler, a function call or an HTTP request, comes here (through the hub's `api`):
 * the caller is checked against the table as it stands (a seat taken away is nobody, a person acts as their seat), `authorize`
 * (callers.js) decides whether they may, and a write goes through `writeOp`, which stores before it confirms. This file only routes:
 * what each command does is in the module it names.
 */

import { authorize, ID_PATTERN, NO_CALLER } from './callers.js';
import { sha256 } from './records.js';
import { seatWait } from './seats.js';
import { refusal } from './limitsOption.js';
import { fail } from './values.js';
import { eventsFor } from './views.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./callers.js').Caller} Caller */
/** @typedef {(command: string, caller: Caller, p: Record<string, any>) => Promise<Record<string, any>>} Command */

/**
 * @param {{
 *   admin: ReturnType<typeof import('./admin.js').createAdmin>['admin'],
 *   tables: ReturnType<typeof import('./tables.js').createTables>,
 *   opening: ReturnType<typeof import('./admin.js').createAdmin>['opening'],
 *   fetchSession: (sessionId: string) => Promise<SessionRecord|null>,
 *   sitesCommand: Command,
 *   accountCommand: Command,
 *   rooms: ReturnType<typeof import('./rooms.js').createRooms>,
 *   people: ReturnType<typeof import('./tablePeople.js').createTablePeople>,
 *   decisions: ReturnType<typeof import('./decisions.js').createDecisions>,
 *   sittings: ReturnType<typeof import('./sittings.js').createSittings>,
 *   files: { readFile: ReturnType<typeof import('./tableFiles.js').createTableFiles>['readFile'], decideFile: ReturnType<typeof import('./tableFiles.js').createTableFiles>['decideFile'], fileBytes: unknown },
 *   writeOp: ReturnType<typeof import('./writeOp.js').createWriteOp>['writeOp'],
 *   destroySession: (session: SessionRecord, done?: () => void) => void,
 *   readRule: import('./rateLimit.js').Rule|null
 * }} deps - `opening`: the tables being opened (a request for one of their ids is asked again once it is open); `fileBytes`: null
 *   when the storage cannot keep files; `readRule`: a seat's reads (`limits.reads`)
 * @returns {Command}
 */
export function createDispatch({ admin, tables, opening, fetchSession, sitesCommand, accountCommand, rooms, people, decisions, sittings, files, writeOp, destroySession, readRule }) {
	const { sessions } = tables;
	const { roomsList, openRoom, importRoom, updateRoom, deleteRoom, deleted, roomView } = rooms;
	const { personSeat, roomAbout } = people;
	const { decideDoor, decideSeat, decideItems, correctable, decideTargets, actionWho, decideActionOp, decideGifts, decideGive } = decisions;
	const { decideStart, decideSitting, decideClose, decideAck, readRecord, exportRoom } = sittings;
	const { readFile, decideFile, fileBytes } = files;

	/**
	 * What a change of who sits at a table names (`writeOp`'s `fence`): while play stands still, paused or between sittings, the seats of a
	 * table no site runs can be changed all the same. A site that runs one has its record as it was frozen.
	 * @param {SessionRecord} session
	 */
	const seatFence = (session) => (session.owner ? 'active' : session.sittingEnded ? 'none' : session.paused ? 'any' : 'active');

	/** @param {string} command @param {Caller} caller @param {Record<string, any>} p */
	async function dispatch(command, caller, p) {
		if (command === 'rooms.list') return roomsList(caller);
		if (command.startsWith('sites.')) return sitesCommand(command, caller, p);
		if (command.startsWith('account.') || command.startsWith('creators.') || command.startsWith('providers.')) return accountCommand(command, caller, p);
		const room = p.room;
		if (typeof room !== 'string' || !ID_PATTERN.test(room)) {
			const denied = authorize(caller, command);
			if (denied) return fail(denied.status, denied.error);
			return command === 'rooms.put' ? fail(400, 'A table id is 1 to 64 letters, digits, - or _.') : fail(404, 'No such table.');
		}
		const session = await fetchSession(room);
		if (!session) {
			const gone = admin.gone.has(room);
			const opens = command === 'rooms.put' || command === 'rooms.import';
			const denied = authorize(caller, command, opens ? {} : { room: gone ? { id: room, owner: admin.gone.get(room) ?? null } : null });
			if (denied) return fail(denied.status, denied.error);
			// A repeated delete answers as the first did, and so does a repeated close, with its receipt.
			if (gone && command === 'rooms.delete') return deleted(room);
			if (gone && command === 'rooms.close' && admin.receipts.has(room)) return admin.receipts.get(room) ?? fail(410, 'That table id was used and is gone.');
			if (gone) return fail(410, 'That table id was used and is gone; it cannot be used again.');
			// Another request for the id got here first while this one looked: it is that table's now.
			if (opening.has(room) || sessions.has(room)) return dispatch(command, caller, p);
			return command === 'rooms.import' ? importRoom(caller, p) : openRoom(caller, p);
		}
		// A seat that has been taken away, or replaced, is nobody.
		if (caller.kind === 'seat' && caller.room === room) {
			const seat = session.players.get(caller.seat);
			// And a table closed from outside sends no seat anything, an invite link's included.
			if (!seat || seat.incarnation !== caller.incarnation || session.closed) caller = NO_CALLER;
		}
		// A signed-in person is placed at the table (`authorize` says whether they may), and from there acts as the seat that is theirs.
		// Where that table sends no seat anything (closed), they are nobody, as a seat is.
		const seat = caller.kind === 'person' ? personSeat(session, caller.person) : null;
		if (caller.kind === 'person' && seat && session.closed) caller = NO_CALLER;
		// A command that is about a seat's own participation is asked of the seat the person is.
		const asked = seat && caller.kind === 'person' && (command === 'values.correct' || command === 'actions.use') ? seat : caller;
		const denied = authorize(asked, command, {
			room: roomAbout(session),
			...(command === 'values.correct' || command === 'actions.use' ? { target: correctable(session, asked, p.target) } : {}),
			...(command === 'actions.use' ? { who: actionWho(session, p.action) } : {}),
			...(command === 'sittings.change' ? { state: p.state } : {})
		});
		if (denied) return fail(denied.status, denied.error);
		if (caller.kind === 'person') caller = seat ?? NO_CALLER;
		switch (command) {
			case 'rooms.get': {
				const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
				const wait = seat ? seatWait(seat, 'read', readRule) : 0;
				if (wait) return { ...refusal(wait), status: 429 };
				// `?view=access`: the same read without items, sheets and basics, for a caller deciding access.
				if (p.view !== undefined && p.view !== 'access') return fail(400, 'A room is read whole, or with view=access.');
				return roomView(session, caller, p.view === 'access');
			}
			case 'rooms.put':
				return updateRoom(session, caller, p);
			case 'events.read': {
				const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
				const wait = seat ? seatWait(seat, 'read', readRule) : 0;
				if (wait) return { ...refusal(wait), status: 429 };
				return eventsFor(session, seat, p.after);
			}
			case 'rooms.delete':
				return deleteRoom(session);
			case 'rooms.close':
				return writeOp(session, caller, command, 'close', p, 'none', () => decideClose(session, p));
			case 'rooms.import':
				return fail(409, 'That table id is in use.');
			case 'rooms.export':
				return exportRoom(session, p);
			case 'records.header':
			case 'records.operations':
				return readRecord(session, command, p);
			case 'sittings.ack':
				return writeOp(session, caller, command, 'ack', p, 'none', () => decideAck(session, p));
			case 'files.get':
				return readFile(session, caller, p);
			case 'files.put':
			case 'files.delete': {
				if (!fileBytes) return fail(501, 'This storage cannot keep files.');
				const { bytes, ...rest } = p;
				if (command === 'files.put' && !Buffer.isBuffer(bytes)) return fail(400, 'A file is sent as its bytes.');
				const named = command === 'files.put' ? { ...rest, size: bytes.length, sha256: sha256(bytes) } : rest;
				return writeOp(session, caller, command, command, named, 'active', () => decideFile(session, command === 'files.put' ? 'put' : 'delete', p, caller));
			}
			case 'actions.use':
				return writeOp(session, caller, command, 'target.action', p, 'active', () => decideActionOp(session, caller, p));
			case 'sittings.start':
				return writeOp(session, caller, command, 'start', p, 'none', () => decideStart(session, p));
			case 'sittings.change':
				// A browser's table ends at once, ahead of what waits to be stored: what is queued behind it is refused.
				if (p.state === 'ended' && !session.api && !session.sittingEnded && p.sitting === session.sittingId) {
					const { answer } = /** @type {{ answer: Record<string, any> }} */ (await decideSitting(session, p));
					return new Promise((resolve) => destroySession(session, () => resolve(answer)));
				}
				return writeOp(session, caller, command, 'sitting', p, 'any', () => decideSitting(session, p));
			case 'seats.put':
				return writeOp(session, caller, command, 'seat.put', p, seatFence(session), () => decideSeat(session, 'put', p));
			case 'seats.delete':
				return writeOp(session, caller, command, 'seat.delete', p, seatFence(session), () => decideSeat(session, 'delete', p, caller));
			case 'seats.readmit':
				return writeOp(session, caller, command, 'readmit', p, 'none', () => decideDoor(session, 'readmit', p));
			case 'rooms.lock':
				return writeOp(session, caller, command, 'lock', p, 'none', () => decideDoor(session, 'lock', p));
			case 'seats.invite':
				// Between sittings (before the first Start, after an End) a link names no sitting: the host is handed one before play.
				return writeOp(session, caller, command, 'seat.invite', p, session.sittingEnded ? 'none' : seatFence(session), () => decideSeat(session, 'invite', p));
			case 'items.put':
			case 'items.audience':
			case 'items.update':
			case 'items.delete': {
				const kind = /** @type {'put'|'audience'|'update'|'delete'} */ (command.slice(6));
				return writeOp(session, caller, command, kind, p, 'active', () => decideItems(session, kind, p, caller));
			}
			case 'gifts.put':
				return writeOp(session, caller, command, 'gifts.put', p, 'active', () => decideGifts(session, p));
			case 'gifts.give':
				return writeOp(session, caller, command, 'gift.give', p, 'active', () => decideGive(session, p, caller));
			case 'targets.put':
			case 'targets.delete':
			case 'targets.audience':
			case 'values.correct': {
				const kind = /** @type {'put'|'delete'|'audience'|'correct'} */ (command === 'values.correct' ? 'correct' : command.slice(8));
				return writeOp(session, caller, command, `target.${kind}`, p, 'active', () => decideTargets(session, kind, p, caller));
			}
			default:
				return fail(404, 'No such command.');
		}
	}

	return dispatch;
}
