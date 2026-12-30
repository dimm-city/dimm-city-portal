/**
 * The board's log and snapshot over a seat's socket: reading the commands after an id and the snapshot a page at a time, and the
 * host's snapshot upload (begin, parts, end), which replaces the commands it covers once it is installed in the table's write order.
 */

import { isElementId, isFiniteNumber } from './boardCommands.js';
import { authorize } from './callers.js';
import { frozenRefusal } from './codes.js';
import { reply } from './connection.js';
import { MAX_CLIENT_ID_LENGTH, MAX_JSON_DEPTH, PAGE_BYTES, TOKEN_KIND } from './limits.js';
import { refusal } from './limitsOption.js';
import { EMBEDDED, PROTECTED, fileOfSrc, namedFiles } from './pictures.js';
import { boardAt } from './scenes.js';
import { seatWait } from './seats.js';
import { costOf, countJsonNodes, entryCost, isPlainObject, jsonBytes } from './values.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./rateLimit.js').Rule} Rule */

/**
 * @param {{
 *   tables: ReturnType<typeof import('./tables.js').createTables>,
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   persistSnapshot: (session: SessionRecord) => void,
 *   inOrder: ReturnType<typeof import('./writers.js').createWriters>['inOrder'],
 *   files: { boardFiles: (session: SessionRecord) => Set<string>, takenFiles: (session: SessionRecord) => Set<string> },
 *   readRule: Rule|null
 * }} deps - `files`: the board's files and those an item or a participation holds (tableFiles.js); `readRule`: a seat's reads (`limits.reads`)
 */
export function createSnapshotHandlers({ tables, sockets, persistSnapshot, inOrder, files, readRule }) {
	const { boundOf, overTotal, maxLogBytes } = tables;
	const { context, wantsSnapshot, tellHostSnapshotWanted } = sockets;
	const { boardFiles, takenFiles } = files;
	/** The board a page reads: the table's, or the scene set aside the host's page looks at. @param {SessionRecord} session @param {import('socket.io').Socket} socket */
	const boardOfPage = (session, socket) => boardAt(session, socket.data.aside ?? session.sceneId, maxLogBytes) ?? session;

	/** @param {import('./connection.js').Connection} connection */
	return function registerSnapshots({ socket, on, callerOf }) {
		on('commandsSince', (sinceId, ack) => {
			const ctx = context(socket);
			const wait = ctx ? seatWait(ctx.player, 'read', readRule) : 0;
			if (wait) return reply(ack, refusal(wait));
			if (!ctx || !Number.isInteger(sinceId) || sinceId < 0) {
				return reply(ack, { commands: [], hasMore: false });
			}
			const { commands, commandSizes, snapshot } = boardOfPage(ctx.session, socket);
			const base = snapshot?.uptoId ?? 0;
			// What came before the snapshot is gone: the caller has to load the snapshot instead.
			if (sinceId < base) return reply(ack, { commands: [], hasMore: false, snapshot: { uptoId: base } });
			// The retained commands are the ids after `base`, one after the other.
			const start = sinceId - base;
			let end = start;
			let bytes = 0;
			while (end < commands.length && (end === start || bytes <= PAGE_BYTES)) {
				bytes += commandSizes[end];
				end += 1;
			}
			reply(ack, { commands: commands.slice(start, end), hasMore: end < commands.length });
		});

		on('snapshotPage', (payload, ack) => {
			const ctx = context(socket);
			const wait = ctx ? seatWait(ctx.player, 'read', readRule) : 0;
			if (wait) return reply(ack, refusal(wait));
			const snapshot = ctx && boardOfPage(ctx.session, socket).snapshot;
			const offset = payload?.offset;
			if (!snapshot || !Number.isSafeInteger(offset) || offset < 0 || offset >= snapshot.elements.length) {
				return reply(ack, { uptoId: snapshot?.uptoId ?? 0, elements: [], nextOffset: null });
			}
			let end = offset;
			let bytes = 0;
			while (end < snapshot.elements.length && (end === offset || bytes + snapshot.sizes[end] <= PAGE_BYTES)) {
				bytes += snapshot.sizes[end];
				end += 1;
			}
			reply(ack, {
				uptoId: snapshot.uptoId,
				elements: snapshot.elements.slice(offset, end),
				nextOffset: end < snapshot.elements.length ? end : null
			});
		});

		/**
		 * The host's snapshot upload: begin, parts, end. Each step is answered `{ ok: true }` or
		 * `{ ok: false, error, wanted }`; `wanted` says whether the session still wants a snapshot.
		 * @param {unknown} ack
		 * @returns {{ session: SessionRecord, refuse: (error: string) => void } | null} the host's session and a way to refuse,
		 *   or null when this socket is not a host (already refused)
		 */
		const uploader = (ack) => {
			const ctx = context(socket);
			const refuse = (/** @type {string} */ error, more = {}) =>
				reply(ack, { ok: false, error, ...more, wanted: ctx ? wantsSnapshot(ctx.session) : false });
			if (!ctx || authorize(callerOf(ctx), 'board.snapshot')) {
				refuse('Only the host can send a snapshot.');
				return null;
			}
			return { session: ctx.session, refuse };
		};

		on('snapshotBegin', (payload, ack) => {
			const up = uploader(ack);
			if (!up) return;
			const { session, refuse } = up;
			// A frozen sitting of an API table keeps its board as its export holds it.
			if (session.api && (session.paused || session.sittingEnded)) return refuse(frozenRefusal(session).error, { code: frozenRefusal(session).code });
			// What this page shows is another scene: its canvas is not the table's
			if (socket.data.aside) return refuse('No snapshot is wanted.');
			const mine = session.upload?.socket === socket;
			if (session.upload && !mine) return refuse('Another snapshot is being uploaded.');
			session.upload = null;
			if (!wantsSnapshot(session)) return refuse('No snapshot is wanted.');
			const base = session.snapshot?.uptoId ?? 0;
			const { uptoId, clientId, seq, count } = isPlainObject(payload) ? payload : /** @type {Record<string, any>} */ ({});
			if (!Number.isSafeInteger(uptoId) || uptoId < base || uptoId > session.lastId) {
				return refuse('That snapshot does not cover a command the log holds.');
			}
			if (typeof clientId !== 'string' || clientId.length < 1 || clientId.length > MAX_CLIENT_ID_LENGTH) {
				return refuse('Invalid client id.');
			}
			if (!Number.isSafeInteger(seq) || seq < 0 || !Number.isSafeInteger(count) || count < 0) {
				return refuse('Invalid snapshot.');
			}
			// The proof that the client's outbox was empty: the hub has processed exactly the commands the
			// client numbered, and none of those it accepted is newer than the snapshot claims to cover.
			const seen = session.host.sequences.get(clientId);
			if ((seen?.lastSeq ?? 0) !== seq || (seen?.lastCommandId ?? 0) > uptoId) {
				return refuse('The hub holds a command of this editor that the snapshot does not cover.');
			}
			session.upload = { socket, uptoId, clientId, count, elements: [], sizes: [], ids: new Set(), cost: 0 };
			reply(ack, { ok: true });
		});

		on('snapshotPart', (payload, ack) => {
			const up = uploader(ack);
			if (!up) return;
			const { session, refuse } = up;
			const upload = session.upload;
			if (!upload || upload.socket !== socket) return refuse('No snapshot upload is under way.');
			// Whatever is wrong with a part, the upload is over: it could never be completed.
			const fail = (/** @type {string} */ error) => {
				session.upload = null;
				return refuse(error);
			};
			const elements = payload?.elements;
			if (!Array.isArray(elements) || upload.elements.length + elements.length > upload.count) {
				return fail('Invalid snapshot part.');
			}
			for (const elem of elements) {
				if (!isPlainObject(elem) || !isElementId(elem.id) || typeof elem.name !== 'string' || !isFiniteNumber(elem.zIndex)) {
					return fail('Invalid snapshot element.');
				}
				if (upload.ids.has(elem.id)) return fail('Two snapshot elements share an id.');
				if (elem.name === TOKEN_KIND) {
					// A picture is a file of the table; a data URL is kept only for an element the table already holds (saved before), and
					// nothing else is a picture: an address would have every seat's browser fetch it.
					const src = elem.data?.src;
					const id = fileOfSrc(src);
					const kept = typeof src === 'string' && src.startsWith('data:image/') && session.elements.has(elem.id);
					if (id === null ? !kept : !session.files.has(id)) return fail(id === null ? EMBEDDED : `That picture is not a file of this table: ${id}.`);
				}
				const nodes = countJsonNodes(elem, MAX_JSON_DEPTH);
				if (nodes < 0) return fail('Invalid snapshot element.');
				const size = jsonBytes(elem);
				upload.cost += costOf(size, nodes);
				if (upload.cost > boundOf(session)) return fail('This table has reached its size limit; the snapshot is too large.');
				upload.ids.add(elem.id);
				upload.elements.push(elem);
				upload.sizes.push(size);
			}
			if (overTotal(session, 0)) return fail('This server has no room for this snapshot right now.');
			reply(ack, { ok: true });
		});

		on('snapshotEnd', (...args) => {
			// There is no payload: the ack is the first argument when the client sends none.
			const ack = args.find((arg) => typeof arg === 'function');
			const up = uploader(ack);
			if (!up) return;
			const { session, refuse } = up;
			const upload = session.upload;
			if (!upload || upload.socket !== socket) return refuse('No snapshot upload is under way.');
			session.upload = null;
			// Installed in the table's turn, after any write that is being stored: what it names is checked against the table it joins.
			inOrder(session, () => {
				if (session.api && (session.paused || session.sittingEnded)) return refuse(frozenRefusal(session).error, { code: frozenRefusal(session).code });
				if (upload.elements.length !== upload.count) return refuse('The snapshot is incomplete.');
				if (upload.uptoId < (session.snapshot?.uptoId ?? 0)) return refuse('A newer snapshot was saved meanwhile.');
				// The board's files and the protected files are disjoint: no element, however deep, brings a file an item or a participation names.
				const taken = takenFiles(session);
				const board = boardFiles(session);
				for (const elem of upload.elements) for (const f of namedFiles(elem, new Set())) if (taken.has(f) && !board.has(f)) return refuse(PROTECTED(f));
				// Everything is checked before anything changes. Nothing the hub already knows about an
				// element is changed or forgotten: an id it has no entry for is the host's.
				const base = session.snapshot?.uptoId ?? 0;
				const dropped = upload.uptoId - base;
				let cost = upload.cost;
				for (let i = dropped; i < session.commandCosts.length; i++) cost += session.commandCosts[i];
				let entries = 0;
				for (const id of session.elements.keys()) entries += entryCost(id);
				for (const id of upload.ids) if (!session.elements.has(id)) entries += entryCost(id);
				cost += entries;
				if (cost > boundOf(session)) {
					return refuse('This table has reached its size limit; the snapshot is too large.');
				}
				// A snapshot replaces what it covers: only what it adds to the log counts against the total.
				if (cost > session.logBytes && overTotal(session, cost - session.logBytes)) {
					return refuse('This server has no room for this snapshot right now.');
				}

				session.commands.splice(0, dropped);
				session.commandSizes.splice(0, dropped);
				session.commandCosts.splice(0, dropped);
				session.snapshot = { uptoId: upload.uptoId, elements: upload.elements, sizes: upload.sizes };
				session.logBytes = cost;
				if (cost <= maxLogBytes) delete session.bound;
				session.wanted = false;
				for (const p of session.players.values()) p.share = undefined;
				for (const id of upload.ids) {
					if (!session.elements.has(id)) session.elements.set(id, { owner: session.host.id, live: true });
				}
				persistSnapshot(session);
				// The uploader learns from the answer, not from an event that can overtake it; the host's other tabs get the event.
				const wanted = wantsSnapshot(session);
				reply(ack, { ok: true, wanted });
				if (wanted) tellHostSnapshotWanted(session, socket);
			});
		});
	};
}
