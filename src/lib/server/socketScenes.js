/**
 * The host's scenes over their socket: add one, look at one alone (the host's page shows it, and what the host draws there no player is
 * sent), show one (it becomes the table's board for everyone), rename one, give one notes, delete one that is not on the table. Each change is stored
 * before anyone is told.
 */

import { CODES, frozenRefusal } from './codes.js';
import { authorize } from './callers.js';
import { reply } from './connection.js';
import { refusal } from './limitsOption.js';
import { RECORD_FULL } from './limits.js';
import { namedFiles } from './pictures.js';
import { actorOf } from './records.js';
import { boardAt, boardOf, emptyBoard, freeName, MAX_SCENE_NOTES, MAX_SCENES, NO_SCENE, SCENES_FULL, scenesCost, scenesView, takeBoard, withBoard } from './scenes.js';
import { newOpaqueId, seatWait, wantsToken } from './seats.js';
import { cleanName, isPlainObject } from './values.js';

const NOT_SAVED = 'That change could not be saved. Try again.';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').Scene} Scene */

/**
 * @param {{
 *   tables: ReturnType<typeof import('./tables.js').createTables>,
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   writing: ReturnType<typeof import('./writers.js').createWriters>,
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   files: Pick<ReturnType<typeof import('./tableFiles.js').createTableFiles>, 'named' | 'dropBytes'>,
 *   rule: import('./rateLimit.js').Rule|null,
 *   recordLine: ReturnType<typeof import('./writeOp.js').createWriteOp>['recordLine'],
 *   reductionsOnlyIn: ReturnType<typeof import('./writeOp.js').createWriteOp>['reductionsOnlyIn']
 * }} deps - `files`: whether anything names a file (tableFiles.js); `rule`: the host's command limit; `recordLine` and `reductionsOnlyIn`: the sitting's record (writeOp.js)
 */
export function createSceneHandlers({ tables, sockets, writing, storage, files, rule, recordLine, reductionsOnlyIn }) {
	const { context, broadcastPlayers, sendWhere, socketsInRoom, lookAt, wantsSnapshot, wantCompaction } = sockets;
	const { inOrder, store, metaOf, storeScene, queueFull, QUEUE_FULL } = writing;

	/** @param {import('./connection.js').Connection} connection */
	return function registerScenes({ socket, on, callerOf }) {
		/**
		 * @param {string} event
		 * @param {(session: SessionRecord, payload: Record<string, any>, answer: (result: Record<string, any>) => void) => unknown} run
		 * @param {boolean} [reads] - it changes nothing, so a frozen sitting allows it
		 */
		const host = (event, run, reads = false) =>
			on(event, (payload, ack) => {
				const ctx = context(socket);
				if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
				const { session, player } = ctx;
				const denied = authorize(callerOf(ctx), 'scenes.manage');
				if (denied) return reply(ack, { ok: false, error: denied.error });
				const wait = seatWait(player, 'api', rule);
				if (wait) return reply(ack, refusal(wait));
				if (queueFull(player)) return reply(ack, { ok: false, error: QUEUE_FULL, retryAfterMs: 1000 });
				inOrder(session, () => {
					// A frozen sitting's export must stay the bytes its record names, scenes included.
					if (!reads && (session.paused || session.sittingEnded)) return reply(ack, { ok: false, ...frozenRefusal(session) });
					return run(session, isPlainObject(payload) ? payload : {}, (result) => reply(ack, result));
				}, player);
			});

		/** @param {SessionRecord} session */
		const tellScenes = (session) => sendWhere(session, 'scenesUpdated', { sessionId: session.sessionId, scenes: scenesView(session), onTable: session.sceneId }, (seat) => seat.host);

		/**
		 * Have a page show a scene: the one on the table, or for the host one set aside. @param {SessionRecord} session
		 * @param {import('socket.io').Socket} s @param {string} [id]
		 */
		function send(session, s, id = session.sceneId) {
			const seat = session.players.get(s.data.playerId);
			const board = boardAt(session, id, tables.maxLogBytes);
			if (!seat || !board) return;
			const aside = board !== session;
			lookAt(s, aside ? id : undefined);
			s.emit('sceneChanged', {
				sessionId: session.sessionId,
				sceneId: id,
				fog: board.fog.map((entry) => entry.op),
				tokenComponentId: aside ? null : seat.tokenComponentId,
				tokenWanted: !aside && wantsToken(session, seat),
				...(seat.host ? { onTable: session.sceneId, snapshotWanted: !aside && wantsSnapshot(session) } : {}),
				// The roster names the players' tokens on the table; on a scene set aside they are others
				...(aside ? { playerTokens: [...board.players.values()].flatMap((p) => p.tokenComponentId ?? []) } : {})
			});
		}

		/**
		 * Store a changed list and tell the host's pages. @param {SessionRecord} session @param {Scene[]} scenes
		 * @param {(result: Record<string, any>) => void} answer @param {{ kept?: SessionRecord['files'], more?: Record<string, any> }} [also] - `kept`: the
		 *   table's files, when some went with a scene; `more`: what the answer says besides
		 */
		const change = (session, scenes, answer, { kept, more } = {}) =>
			store(
				session,
				() => storage?.saveMeta(session.sessionId, metaOf(session, { scenes, files: kept }), false),
				() => {
					session.scenes = scenes;
					if (kept) session.files = kept;
					tellScenes(session);
					answer({ ok: true, ...more });
				},
				() => answer({ ok: false, error: NOT_SAVED })
			);

		/**
		 * Put a scene on the table: the board there now is set aside in its own.
		 * @param {SessionRecord} session @param {string} id @param {(result: Record<string, any>) => void} answer
		 */
		function show(session, id, answer) {
			const { scenes } = session;
			const wanted = scenes.find((s) => s.id === id);
			if (!wanted) return answer({ ok: false, error: NO_SCENE });
			if (id === session.sceneId) {
				if (socket.data.aside) send(session, socket);
				return answer({ ok: true, sceneId: id });
			}
			const kept = { board: boardOf(session), cost: session.logBytes + session.fogBytes };
			const asides = scenes.map((s) => (s.id === session.sceneId ? { ...s, ...kept } : s.id === id ? { ...s, board: null, cost: 0 } : s));
			// The scenes set aside may cost together what one board may.
			if (scenesCost(asides) > Math.max(tables.maxLogBytes, tables.boundOf(session))) {
				wantCompaction([session], 0);
				return answer({ ok: false, error: SCENES_FULL });
			}
			const next = withBoard(session, id, wanted.board ?? emptyBoard(), tables.maxLogBytes);
			// A table that keeps a record writes the scene shown into it, by its id, in the write that shows it.
			const seq = session.seq + 1;
			let recorded;
			if (session.api) {
				const ctx = /** @type {NonNullable<ReturnType<typeof context>>} */ (context(socket));
				const added = recordLine(session, session.records, { seq, op: newOpaqueId(), actor: actorOf(callerOf(ctx)), type: 'scene.show', data: { scene: id } });
				if (!added) {
					const full = () => answer({ ok: false, error: RECORD_FULL, code: CODES.recordFull });
					const flagged = reductionsOnlyIn(session, session.records);
					if (flagged === session.records) return full();
					return store(session, () => storage?.saveMeta(session.sessionId, metaOf(session, { records: flagged }), true), () => { session.records = flagged; full(); }, full);
				}
				recorded = { line: added.line, seq, records: added.records };
			}
			return store(
				session,
				// The scene keeps its own document until its board is stored: see `restoreSession`.
				() => storeScene(session, next, asides.map((s) => (s.id === id ? wanted : s)), recorded),
				() => {
					takeBoard(session, next, asides);
					if (recorded) Object.assign(session, { seq: recorded.seq, records: recorded.records });
					broadcastPlayers(session);
					// Another page of the host's that looks at a scene set aside stays there
					for (const s of socketsInRoom(session.sessionId)) if (!s.data.aside || s.data.aside === id || s === socket) send(session, s);
					tellScenes(session);
					answer({ ok: true, sceneId: id });
				},
				() => answer({ ok: false, error: NOT_SAVED })
			);
		}

		// A new scene is empty, and set aside until the host shows it.
		host('sceneAdd', (session, payload, answer) => {
			const name = cleanName(payload.name);
			if (!name) return answer({ ok: false, error: 'A scene needs a name of 1 to 60 characters.' });
			if (session.scenes.length >= MAX_SCENES) return answer({ ok: false, error: `A table keeps at most ${MAX_SCENES} scenes. Delete one you no longer need.` });
			const id = newOpaqueId();
			return change(session, [...session.scenes, { id, name: freeName(session.scenes, name), notes: '', board: null, cost: 0 }], answer, { more: { sceneId: id } });
		});

		// This page of the host's shows a scene, the one on the table or not, and nobody else's does.
		host(
			'sceneOpen',
			(session, payload, answer) => {
				if (!session.scenes.some((s) => s.id === payload.id)) return answer({ ok: false, error: NO_SCENE });
				send(session, socket, payload.id);
				answer({ ok: true, sceneId: payload.id });
			},
			true
		);

		host('sceneShow', (session, payload, answer) => show(session, payload.id, answer));

		host('sceneRename', (session, payload, answer) => {
			const name = cleanName(payload.name);
			if (!name) return answer({ ok: false, error: 'A scene needs a name of 1 to 60 characters.' });
			if (!session.scenes.some((s) => s.id === payload.id)) return answer({ ok: false, error: NO_SCENE });
			if (session.scenes.some((s) => s.id !== payload.id && s.name === name)) return answer({ ok: false, error: 'Another scene has that name.' });
			return change(session, session.scenes.map((s) => (s.id === payload.id ? { ...s, name } : s)), answer);
		});

		// Only the host is sent them (`scenesView`).
		host('sceneNotes', (session, payload, answer) => {
			if (typeof payload.notes !== 'string' || payload.notes.length > MAX_SCENE_NOTES) return answer({ ok: false, error: `Notes are at most ${MAX_SCENE_NOTES} characters.` });
			if (!session.scenes.some((s) => s.id === payload.id)) return answer({ ok: false, error: NO_SCENE });
			return change(session, session.scenes.map((s) => (s.id === payload.id ? { ...s, notes: payload.notes } : s)), answer);
		});

		// Its pictures go with it, unless something else at the table names them.
		host('sceneDelete', (session, payload, answer) => {
			const gone = session.scenes.find((s) => s.id === payload.id);
			if (!gone) return answer({ ok: false, error: NO_SCENE });
			if (gone.id === session.sceneId) return answer({ ok: false, error: 'That scene is on the table. Go to another one first.' });
			const scenes = session.scenes.filter((s) => s !== gone);
			const rest = { ...session, scenes };
			const freed = [...namedFiles([gone.board?.elements, gone.board?.commands], new Set())].filter((f) => session.files.get(f)?.by !== undefined && !files.named(rest, f));
			const kept = new Map(session.files);
			for (const f of freed) kept.delete(f);
			return change(
				session,
				scenes,
				(result) => {
					if (result.ok) {
						for (const f of freed) files.dropBytes(session, f);
						// The host's pages that looked at it are back at the table
						for (const s of socketsInRoom(session.sessionId)) if (s.data.aside === gone.id) send(session, s);
					}
					answer(result);
				},
				{ kept }
			);
		});
	};
}
