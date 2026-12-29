/**
 * The host's scenes over their socket: add one, show one (it becomes the table's board for everyone), rename one, delete one that is
 * not on the table. Each is stored before anyone is told.
 */

import { frozenRefusal } from './codes.js';
import { reply } from './connection.js';
import { refusal } from './limitsOption.js';
import { namedFiles } from './pictures.js';
import { boardOf, emptyBoard, MAX_SCENES, scenesCost, scenesView, takeBoard, withBoard } from './scenes.js';
import { newOpaqueId, seatWait, wantsToken } from './seats.js';
import { cleanName, isPlainObject } from './values.js';

const NO_SCENE = 'That scene is not at this table any more.';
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
 *   rule: import('./rateLimit.js').Rule|null
 * }} deps - `files`: whether anything names a file (tableFiles.js); `rule`: the host's command limit
 */
export function createSceneHandlers({ tables, sockets, writing, storage, files, rule }) {
	const { context, broadcastPlayers, sendWhere, socketsInRoom, wantsSnapshot, wantCompaction } = sockets;
	const { inOrder, store, metaOf, storeScene, queueFull, QUEUE_FULL } = writing;

	/** @param {import('./connection.js').Connection} connection */
	return function registerScenes({ socket, on }) {
		/**
		 * @param {string} event
		 * @param {(session: SessionRecord, payload: Record<string, any>, answer: (result: Record<string, any>) => void) => unknown} run
		 */
		const host = (event, run) =>
			on(event, (payload, ack) => {
				const ctx = context(socket);
				if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
				const { session, player } = ctx;
				if (!player.host) return reply(ack, { ok: false, error: 'Only the host can change the scenes.' });
				const wait = seatWait(player, 'api', rule);
				if (wait) return reply(ack, refusal(wait));
				if (queueFull(player)) return reply(ack, { ok: false, error: QUEUE_FULL, retryAfterMs: 1000 });
				inOrder(session, () => {
					// A frozen sitting's export must stay the bytes its record names, scenes included.
					if (session.paused || session.sittingEnded) return reply(ack, { ok: false, ...frozenRefusal(session) });
					return run(session, isPlainObject(payload) ? payload : {}, (result) => reply(ack, result));
				}, player);
			});

		/** @param {SessionRecord} session */
		const tellScenes = (session) => sendWhere(session, 'scenesUpdated', { sessionId: session.sessionId, scenes: scenesView(session) }, (seat) => seat.host);

		/**
		 * Store a changed list and tell the host's pages. @param {SessionRecord} session @param {Scene[]} scenes
		 * @param {(result: Record<string, any>) => void} answer @param {SessionRecord['files']} [kept] - the table's files, when some went with a scene
		 */
		const change = (session, scenes, answer, kept) =>
			store(
				session,
				() => storage?.saveMeta(session.sessionId, metaOf(session, { scenes, files: kept }), false),
				() => {
					session.scenes = scenes;
					if (kept) session.files = kept;
					tellScenes(session);
					answer({ ok: true });
				},
				() => answer({ ok: false, error: NOT_SAVED })
			);

		/**
		 * Put a scene of `scenes` on the table: the board there now is set aside in its own.
		 * @param {SessionRecord} session @param {Scene[]} scenes @param {string} id @param {(result: Record<string, any>) => void} answer
		 */
		function show(session, scenes, id, answer) {
			const wanted = scenes.find((s) => s.id === id);
			if (!wanted) return answer({ ok: false, error: NO_SCENE });
			if (id === session.sceneId) return answer({ ok: true, sceneId: id });
			const kept = { board: boardOf(session), cost: session.logBytes + session.fogBytes };
			const asides = scenes.map((s) => (s.id === session.sceneId ? { ...s, ...kept } : s.id === id ? { ...s, board: null, cost: 0 } : s));
			// The scenes set aside may cost together what one board may.
			if (scenesCost(asides) > Math.max(tables.maxLogBytes, tables.boundOf(session))) {
				wantCompaction([session], 0);
				return answer({ ok: false, error: 'This table\u2019s scenes have reached their size limit. Delete one you no longer need.' });
			}
			const next = withBoard(session, id, wanted.board ?? emptyBoard(), tables.maxLogBytes);
			return store(
				session,
				// The scene keeps its own document until its board is stored: see `restoreSession`.
				() => storeScene(session, next, asides.map((s) => (s.id === id ? wanted : s))),
				() => {
					takeBoard(session, next, asides);
					tellScenes(session);
					broadcastPlayers(session);
					for (const s of socketsInRoom(session.sessionId)) {
						const seat = session.players.get(s.data.playerId);
						if (!seat) continue;
						s.emit('sceneChanged', {
							sessionId: session.sessionId,
							sceneId: id,
							fog: session.fog.map((entry) => entry.op),
							tokenComponentId: seat.tokenComponentId,
							tokenWanted: wantsToken(session, seat),
							...(seat.host ? { snapshotWanted: wantsSnapshot(session) } : {})
						});
					}
					answer({ ok: true, sceneId: id });
				},
				() => answer({ ok: false, error: NOT_SAVED })
			);
		}

		// A new scene is empty, and the table goes to it: that is where the host makes it.
		host('sceneAdd', (session, payload, answer) => {
			const name = cleanName(payload.name);
			if (!name) return answer({ ok: false, error: 'A scene needs a name of 1 to 60 characters.' });
			if (session.scenes.length >= MAX_SCENES) return answer({ ok: false, error: `A table keeps at most ${MAX_SCENES} scenes. Delete one you no longer need.` });
			const id = newOpaqueId();
			return show(session, [...session.scenes, { id, name, board: null, cost: 0 }], id, answer);
		});

		host('sceneShow', (session, payload, answer) => show(session, session.scenes, payload.id, answer));

		host('sceneRename', (session, payload, answer) => {
			const name = cleanName(payload.name);
			if (!name) return answer({ ok: false, error: 'A scene needs a name of 1 to 60 characters.' });
			if (!session.scenes.some((s) => s.id === payload.id)) return answer({ ok: false, error: NO_SCENE });
			return change(session, session.scenes.map((s) => (s.id === payload.id ? { ...s, name } : s)), answer);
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
					if (result.ok) for (const f of freed) files.dropBytes(session, f);
					answer(result);
				},
				kept
			);
		});
	};
}
