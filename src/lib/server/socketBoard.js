/**
 * A seat's changes to the board, over its socket: a board command (checked, stored, then shown to the table and answered, in the
 * table's write order, each seat numbering its own commands per client id) and the host's fog. Neither is an API command: they are
 * the board's own log, which the host's snapshot compacts (socketSnapshots.js). The host's may be for a scene set aside (scenes.js):
 * the same checks, stored in that scene's document and shown to the host's pages that look at it. And what somebody points at, which
 * is shown and kept nowhere.
 */

import { addToLog, applyAccepted, cleanFogOp, interpret, isFiniteNumber, replay, returned, takingOff, tokenKey } from './boardCommands.js';
import { authorize } from './callers.js';
import { CODES, endedCode, frozenRefusal } from './codes.js';
import { reply } from './connection.js';
import { MAX_CLIENT_ID_LENGTH, MAX_CLIENT_IDS_PER_SEAT, MAX_FOG_OPS, MAX_JSON_DEPTH, MAX_PLAYER_COMMAND_JSON } from './limits.js';
import { refusal } from './limitsOption.js';
import { pictureRefusal } from './pictures.js';
import { MAX_FOG_JSON } from './roomExport.js';
import { asideWith, boardAt, NO_SCENE, SCENES_FULL, scenesCost, withCommand } from './scenes.js';
import { seatWait, shareOf, wantsToken } from './seats.js';
import { costOf, countJsonNodes, digestOf, fogCost, isPlainObject, jsonBytes } from './values.js';

const NOT_SAVED = 'That change could not be saved. Try again.';
const FOG_FULL = 'The fog has reached its size limit. Clear the fog to start again.';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').Command} Command */
/** @typedef {import('./rateLimit.js').Rule} Rule */

/**
 * @param {{
 *   tables: ReturnType<typeof import('./tables.js').createTables>,
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   writing: ReturnType<typeof import('./writers.js').createWriters>,
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   files: { boardFiles: (session: SessionRecord) => Set<string>, takenFiles: (session: SessionRecord) => Set<string> },
 *   rules: { hostCommands: Rule|null, playerCommands: Rule|null, playerShare: number, fog: Rule|null, chat: Rule|null },
 *   maxCommands: number
 * }} deps - `files`: the board's files and those an item or a participation holds (tableFiles.js); `rules`: the seats' rate rules and a
 *   player's share of the log (the `limits` option); `maxCommands`: what a log holds
 */
export function createBoardHandlers({ tables, sockets, writing, storage, files, rules, maxCommands }) {
	const { boundOf, overTotal, sharing, maxLogBytes } = tables;
	const { context, wantCompaction, wantsSnapshot, broadcastPlayers, tellHostSnapshotWanted, socketsInRoom, pagesAt } = sockets;
	const { inOrder, store, queueFull, QUEUE_FULL, persist, persistMeta, metaOf } = writing;
	const { boardFiles, takenFiles } = files;

	/**
	 * Store a scene set aside as it is after a change (`scenes`, from `asideWith`), then do `then`.
	 * @param {SessionRecord} session @param {SessionRecord} board @param {() => void} then @param {() => void} failed
	 */
	function storeAside(session, board, then, failed) {
		const scenes = asideWith(session, board);
		return store(
			session,
			() => storage?.saveMeta(session.sessionId, metaOf(session, { scenes }), false),
			() => {
				session.scenes = scenes;
				then();
			},
			failed
		);
	}

	/** @param {import('./connection.js').Connection} connection */
	return function registerBoard({ socket, on, sendError, tooFast, callerOf }) {
		on('postCommand', (payload, ack) => {
			const ctx = context(socket);
			if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
			const { session, player } = ctx;
			// A player always learns their token from the hub's decision, accepted or refused.
			const withToken = (/** @type {Record<string, any>} */ result) =>
				player.host ? result : { ...result, tokenComponentId: player.tokenComponentId ?? null };
			if (!isPlainObject(payload)) return reply(ack, withToken({ ok: false, error: 'Invalid command.' }));
			const { data, clientId, seq } = payload;
			if (typeof clientId !== 'string' || clientId.length < 1 || clientId.length > MAX_CLIENT_ID_LENGTH) {
				return reply(ack, withToken({ ok: false, error: 'Invalid client id.' }));
			}
			if (!Number.isSafeInteger(seq) || seq < 1) {
				return reply(ack, withToken({ ok: false, error: 'Invalid sequence number.' }));
			}
			if (typeof payload.sitting !== 'string' || typeof payload.generation !== 'string' || typeof payload.sceneId !== 'string') {
				return reply(ack, withToken({ ok: false, error: 'A command names its sitting, generation and scene.' }));
			}
			// Each seat numbers its commands per client id. Client ids are public, so one table per
			// session would let any member use up the host's next number.
			// The rest runs in the session's write order, so a number that is repeated while the first
			// try is still being stored finds its answer, and ids follow one another.
			if (queueFull(player)) return reply(ack, withToken({ ok: false, error: QUEUE_FULL, retryAfterMs: 1000 }));
			const digest = digestOf(data);
			inOrder(session, () => {
				const seen = player.sequences.get(clientId);
				if (seen) {
					player.sequences.delete(clientId);
					player.sequences.set(clientId, seen); // most recently used goes last
				}
				if (seen && seq === seen.lastSeq) {
					// A repeat: the same change gets its answer again, another change under this id is refused.
					return reply(
						ack,
						withToken(seen.digest === digest ? seen.lastAnswer : { ok: false, error: 'That operation id was already used for a different change.' })
					);
				}
				if (seq !== (seen ? seen.lastSeq + 1 : 1)) {
					return reply(ack, withToken({ ok: false, error: 'Out of sequence.', resync: true }));
				}
				// From here the number is used, whatever the answer is.
				const answer = (/** @type {Record<string, any>} */ result) => {
					player.sequences.delete(clientId);
					player.sequences.set(clientId, {
						lastSeq: seq,
						lastAnswer: result,
						lastCommandId: result.ok ? result.id : (seen?.lastCommandId ?? 0),
						digest
					});
					if (player.sequences.size > MAX_CLIENT_IDS_PER_SEAT) {
						player.sequences.delete(player.sequences.keys().next().value);
					}
					return reply(ack, withToken(result));
				};
				// A command names its sitting and generation; one for another sitting, an old generation, or a
				// sitting that is ended or paused changes nothing.
				if (session.sittingEnded || payload.sitting !== session.sittingId) {
					return answer({ ok: false, error: 'That session has ended.', code: endedCode(session, payload.sitting) });
				}
				if (session.paused) return answer({ ok: false, error: 'The session is paused.', code: CODES.sittingPaused });
				if (payload.generation !== session.generationId) {
					return answer({ ok: false, error: 'That generation is over: the table was resumed.', code: CODES.staleGeneration });
				}
				// A player's for a scene the host has since set aside is not this board's; the host's goes to the scene it names.
				if (!player.host && payload.sceneId !== session.sceneId) return answer({ ok: false, error: 'The table has moved to another scene.' });
				const board = boardAt(session, payload.sceneId, maxLogBytes);
				if (!board) return answer({ ok: false, error: NO_SCENE });
				const wait = seatWait(player, 'command', player.host ? rules.hostCommands : rules.playerCommands);
				if (wait) return answer(refusal(wait));
				if (!isPlainObject(data) || typeof data.commandType !== 'string') {
					return answer({ ok: false, error: 'Invalid command.' });
				}

				const nodes = countJsonNodes(data, MAX_JSON_DEPTH);
				if (nodes < 0) {
					return answer({ ok: false, error: 'Invalid command.' });
				}
				if (!player.host && jsonBytes(data) > MAX_PLAYER_COMMAND_JSON) {
					return answer({ ok: false, error: 'That command is too large.' });
				}

				const judged = interpret(board, player, data);
				if (!judged.ok) return answer({ ok: false, error: judged.error });
				const onBoard = boardFiles(board);
				const unfiled = pictureRefusal(data, session.files, takenFiles(session), onBoard, player.host ? undefined : (id) => onBoard.has(id) || session.files.get(id)?.by !== undefined);
				if (unfiled) return answer({ ok: false, error: unfiled });

				/** @type {Command} */
				const command = { id: board.lastId + 1, playerId: player.id, clientId, seq, data };
				const size = jsonBytes(command);
				// Parsed data costs far more memory than its JSON length when it is many tiny nodes.
				const cost = costOf(size, nodes);
				// An undo of the host's may put the token of somebody who was removed on the board again: it is taken off at once
				const ghosts = returned(board, judged.effects);
				const after = ghosts.length ? takingOff({ ...board, lastId: command.id }, ghosts) : null;
				/** Tell the pages; the one that sent the command has made that itself. */
				const tell = () => {
					pagesAt(session, board.sceneId, socket).emit('newCommand', command);
					if (after) pagesAt(session, board.sceneId).emit('newCommand', after);
				};
				if (board !== session) {
					if (board.commands.length >= maxCommands || scenesCost(session.scenes) + cost > Math.max(maxLogBytes, boundOf(session))) return answer({ ok: false, error: SCENES_FULL });
					if (overTotal(session, cost)) return answer({ ok: false, error: 'This server has no room for more changes right now.' });
					const next = withCommand(board, command, { size, cost });
					return storeAside(
						session,
						after ? withCommand(next, after) : next,
						() => {
							tell();
							answer({ ok: true, id: command.id });
						},
						() => answer({ ok: false, error: NOT_SAVED })
					);
				}
				if (session.commands.length >= maxCommands) {
					wantCompaction([session], cost);
					return answer({
						ok: false,
						error: 'This table has reached its command limit; no more changes can be saved.'
					});
				}
				if (session.logBytes + cost > boundOf(session)) {
					wantCompaction([session], cost);
					return answer({
						ok: false,
						error: 'This table has reached its size limit; no more changes can be saved.'
					});
				}
				const full = overTotal(session, cost);
				if (full) {
					wantCompaction(sharing(session, full), cost);
					return answer({ ok: false, error: 'This server has no room for more changes right now.' });
				}
				const share = player.host ? null : shareOf(session, player);
				if (share && (share.count >= maxCommands * rules.playerShare || share.cost + cost > maxLogBytes * rules.playerShare)) {
					wantCompaction([session], cost);
					return answer({
						ok: false,
						error: "You have used your share of this session's history. It is freed when the host's canvas is next compacted."
					});
				}

				const tokensBefore = tokenKey(session);
				// Stored first: only then is the command shown to the table and the sender told.
				return store(
					session,
					async () => {
						await storage?.appendCommand(session.sessionId, command);
						if (after) await storage?.appendCommand(session.sessionId, after);
					},
					() => {
						const wanted = wantsSnapshot(session);
						addToLog(session, command, { size, cost });
						if (share) {
							share.count += 1;
							share.cost += cost;
						}
						try {
							tell();
						} catch (e) {
							console.error('Portal broadcast failed', e);
						}
						applyAccepted(session, player, judged);
						if (after) {
							addToLog(session, after);
							replay(session, session.host, after);
						}
						// A token placed is this seat's for the scene: one the host removes later is not asked for again (M16)
						if (!player.host && player.tokenComponentId !== null && player.tokenScene !== session.scene) {
							player.tokenScene = session.scene;
							persistMeta(session);
						}
						answer({ ok: true, id: command.id });
						persist(session);
						if (tokenKey(session) !== tokensBefore) broadcastPlayers(session);
						if (!wanted && wantsSnapshot(session)) tellHostSnapshotWanted(session);
					},
					() => answer({ ok: false, error: NOT_SAVED })
				);
			}, player);
		});

		/**
		 * The host changes the fog of the scene the page looks at; every page that shows it, this one included, is told once it is stored.
		 * @param {string} event
		 * @param {(board: SessionRecord, payload: unknown) => { error: string } | { change: Record<string, any>, fog: { op: Record<string, any>, size: number }[], fogBytes: number }} apply - decides; changes nothing
		 */
		const onFog = (event, apply) =>
			on(event, (...args) => {
				const ack = args.at(-1); // fogUndo and fogClear carry no payload, so the ack comes first
				const ctx = context(socket);
				if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
				const denied = authorize(callerOf(ctx), 'board.fog');
				if (denied) return reply(ack, { ok: false, error: denied.error });
				const wait = seatWait(ctx.player, 'fog', rules.fog);
				if (wait) return reply(ack, refusal(wait));
				if (queueFull(ctx.player)) return reply(ack, { ok: false, error: QUEUE_FULL, retryAfterMs: 1000 });
				const { session } = ctx;
				const sceneId = socket.data.aside ?? session.sceneId;
				inOrder(session, () => {
					// A frozen sitting's export must stay the bytes its record names: an API table's fog waits for the Resume too.
					if (session.paused || (session.api && session.sittingEnded)) return reply(ack, { ok: false, ...frozenRefusal(session) });
					const board = boardAt(session, sceneId, maxLogBytes);
					if (!board) return reply(ack, { ok: false, error: NO_SCENE });
					const result = apply(board, args[0]);
					if ('error' in result) return reply(ack, { ok: false, error: result.error });
					const { change, fog, fogBytes } = result;
					const told = () => {
						pagesAt(session, sceneId).emit('fogChanged', change);
						reply(ack, { ok: true });
					};
					const failed = () => reply(ack, { ok: false, error: NOT_SAVED });
					if (board !== session) return storeAside(session, { ...board, fog, fogBytes }, told, failed);
					return store(
						session,
						() => storage?.saveMeta(session.sessionId, metaOf(session, { fog }), false),
						() => {
							Object.assign(session, { fog, fogBytes });
							told();
						},
						failed
					);
				}, ctx.player);
			});

		// A place somebody points at, or the way from one to another: told to the other pages at that scene and kept nowhere
		on('point', (data) => {
			const ctx = context(socket);
			if (!ctx) return sendError('Not at a table.');
			const { session, player } = ctx;
			const wait = seatWait(player, 'point', rules.chat);
			if (wait) return tooFast('point', wait);
			if (session.paused || (session.api && session.sittingEnded)) return sendError(frozenRefusal(session).error);
			const place = (/** @type {unknown} */ at) => (Array.isArray(at) && at.length === 2 && at.every(isFiniteNumber) ? at : null);
			const [from, to] = [place(data?.from), place(data?.to)];
			if (!from || !to) return sendError('That is no place on the board.');
			pagesAt(session, socket.data.aside ?? session.sceneId, socket).emit('pointed', { playerId: player.id, playerName: player.name, from, to });
		});

		onFog('fogAdd', (board, payload) => {
			const op = cleanFogOp(payload);
			if (!op) return { error: 'That is not a fog operation.' };
			const size = jsonBytes(op);
			if (board.fog.length >= MAX_FOG_OPS || board.fogBytes + fogCost(size) > MAX_FOG_JSON) {
				return { error: FOG_FULL };
			}
			return { change: { type: 'add', op }, fog: [...board.fog, { op, size }], fogBytes: board.fogBytes + fogCost(size) };
		});

		// A scene's fog in one write: the list in place of the board's, whole or not at all.
		onFog('fogLoad', (_board, payload) => {
			const given = /** @type {any} */ (payload)?.ops;
			if (!Array.isArray(given)) return { error: 'That is not a list of fog operations.' };
			if (given.length > MAX_FOG_OPS) return { error: FOG_FULL };
			const fog = [];
			let fogBytes = 0;
			for (const entry of given) {
				const op = cleanFogOp(entry);
				if (!op) return { error: 'That is not a fog operation.' };
				const size = jsonBytes(op);
				fogBytes += fogCost(size);
				if (fogBytes > MAX_FOG_JSON) return { error: FOG_FULL };
				fog.push({ op, size });
			}
			return { change: { type: 'load', ops: fog.map((e) => e.op) }, fog, fogBytes };
		});

		onFog('fogUndo', (board) => {
			const last = board.fog.at(-1);
			if (!last) return { error: 'There is no fog to undo.' };
			return { change: { type: 'undo' }, fog: board.fog.slice(0, -1), fogBytes: board.fogBytes - fogCost(last.size) };
		});

		onFog('fogClear', () => ({ change: { type: 'clear' }, fog: [], fogBytes: 0 }));

		// The host has loaded a scene: the next scene number, and each seat at the table with no token is asked for one (M16)
		on('sceneLoaded', (...args) => {
			const ack = args.at(-1);
			const ctx = context(socket);
			if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
			const denied = authorize(callerOf(ctx), 'board.load-scene');
			if (denied) return reply(ack, { ok: false, error: denied.error });
			const wait = seatWait(ctx.player, 'api', rules.hostCommands);
			if (wait) return reply(ack, refusal(wait));
			const { session } = ctx;
			// One set aside asks nobody: they are asked when it is shown
			if (socket.data.aside) return reply(ack, { ok: true });
			inOrder(session, () => {
				session.scene += 1;
				persistMeta(session);
				for (const s of socketsInRoom(session.sessionId)) {
					const seat = session.players.get(s.data.playerId);
					if (seat && wantsToken(session, seat)) s.emit('tokenWanted', { scene: session.scene });
				}
				reply(ack, { ok: true, scene: session.scene });
			});
		});
	};
}
