/**
 * The two feeds of a table over its sockets: dice rolls (through the table's rule set when it has one: every call guarded, nothing
 * stored until all have succeeded) and chat, public or private to named seats. Each is stored before it is shown.
 */

import { isFiniteNumber } from './boardCommands.js';
import { authorize } from './callers.js';
import { CODES } from './codes.js';
import { reply } from './connection.js';
import { parseDice } from './dice.js';
import { refusal } from './limitsOption.js';
import { MAX_CHAT_LENGTH, MAX_CHAT_MESSAGES, MAX_CLIENT_ID_LENGTH, MAX_DICE_ROLLS, MAX_DICE_THEME_JSON, MAX_RULESET_TEXT, MAX_STATE_JSON, RECORD_FULL } from './limits.js';
import { actorOf } from './records.js';
import { newOpaqueId, seatWait } from './seats.js';
import { countJsonNodes, isPlainObject, jsonBytes } from './values.js';
import { feedTime, isForSeat, recipientsOf, trimFeed } from './views.js';
import { randomInt } from 'crypto';

/** @typedef {import('./types.js').DiceRoll} DiceRoll */
/** @typedef {import('./types.js').ChatMessage} ChatMessage */
/** @typedef {import('./rateLimit.js').Rule} Rule */

/**
 * @param {{
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   inOrder: ReturnType<typeof import('./writers.js').createWriters>['inOrder'],
 *   store: ReturnType<typeof import('./writers.js').createWriters>['store'],
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   metaOf: ReturnType<typeof import('./writers.js').createWriters>['metaOf'],
 *   diceOf: (session: import('./types.js').SessionRecord) => import('./types.js').DiceRules|null,
 *   recordLine: ReturnType<typeof import('./writeOp.js').createWriteOp>['recordLine'],
 *   reductionsOnlyIn: ReturnType<typeof import('./writeOp.js').createWriteOp>['reductionsOnlyIn'],
 *   diceRule: Rule|null,
 *   chatRule: Rule|null
 * }} deps - `diceRule`, `chatRule`: the rate rules of a seat's rolls and messages (`limits.diceRolls`, `limits.chat`)
 */
export function createFeedHandlers({ sockets, inOrder, store, storage, metaOf, diceOf, recordLine, reductionsOnlyIn, diceRule, chatRule }) {
	const { context, sendWhere } = sockets;

	/** @param {import('./connection.js').Connection} connection */
	return function registerFeed({ socket, on, sendError, tooFast, callerOf }) {
		on('requestDiceRoll', (data) => {
			const ctx = context(socket);
			if (!ctx) return sendError('Not at a table.');
			const { session, player } = ctx;
			const wait = seatWait(player, 'dice', diceRule);
			if (wait) return tooFast('requestDiceRoll', wait);
			inOrder(session, () => {
				if (session.paused) return sendError('The session is paused.', { code: CODES.sittingPaused });
				if (session.api && session.sittingEnded) return sendError('That session has ended.', { code: CODES.sittingEnded });
				const asked = parseDice(data?.expression);
				if ('error' in asked) return sendError(asked.error);

				// With a ruleset, what is rolled is decided by it. Every call is guarded and nothing is
				// stored until all of them have succeeded, so a bad ruleset changes nothing.
				let rolled = asked;
				let note = '';
				/** @type {any} */
				let extra = null;
				let nextState = player.diceState;
				const rules = diceOf(session);
				// A rule set's roll is totalled by its `read`: a modifier is refused before it is asked, as no failure of it
				if (rules && asked.modifier) return sendError('A roll at this table takes no modifier.');
				if (rules) {
					try {
						const who = { host: player.host };
						const resolved = rules.resolve(asked.expression, structuredClone(player.diceState), who);
						if (!isPlainObject(resolved)) throw new Error('resolve returned no object');
						if (resolved.note !== undefined && typeof resolved.note !== 'string') {
							throw new Error('note is not a string');
						}
						note = resolved.note ?? '';
						if (note.length > MAX_RULESET_TEXT) throw new Error('note too long');
						const parsed = parseDice(resolved.expression);
						if ('error' in parsed) throw new Error(parsed.error);
						// A rule set's roll is totalled by its `read`: what it rolls is dice alone
						if (parsed.modifier) throw new Error('a rule set rolls no modifier');
						rolled = parsed;
					} catch (e) {
						console.error('Portal dice rules failed', e);
						return sendError('The dice rules could not roll that.');
					}
				}
				const values = [];
				for (let i = 0; i < rolled.count; i++) values.push(randomInt(1, rolled.sides + 1));
				// The result is what the 3D roller draws: the dice and their values. A modifier is the roll's own field.
				const result = `${rolled.count}d${rolled.sides}${rolled.expression.replace(/^[^{]*/, '')}@${values.join(',')}`;
				if (rules) {
					try {
						const who = { host: player.host };
						const summary = rules.read(result);
						if (!isPlainObject(summary) || typeof summary.name !== 'string') throw new Error('bad summary');
						if (!Array.isArray(summary.dice) || summary.dice.length > 50 || !summary.dice.every(isFiniteNumber)) {
							throw new Error('bad dice');
						}
						if (!isFiniteNumber(summary.kept)) throw new Error('bad kept');
						if (typeof summary.picked !== 'boolean') throw new Error('bad picked');
						for (const key of ['outcome', 'description']) {
							if (summary[key] !== undefined && (typeof summary[key] !== 'string' || summary[key].length > MAX_RULESET_TEXT)) {
								throw new Error(`bad ${key}`);
							}
						}
						if (summary.name.length > MAX_RULESET_TEXT) throw new Error('name too long');
						const newState = rules.after(
							{ ...summary, dice: [...summary.dice] },
							structuredClone(player.diceState),
							who
						);
						if (countJsonNodes(newState, 8) < 0 || jsonBytes(newState ?? null) > MAX_STATE_JSON) {
							throw new Error('bad state');
						}
						nextState = structuredClone(newState);
						const next = rules.label(structuredClone(nextState));
						if (typeof next !== 'string' || next.length > MAX_RULESET_TEXT) throw new Error('bad label');
						extra = {
							asked: asked.expression,
							name: summary.name,
							dice: [...summary.dice],
							kept: summary.kept,
							picked: summary.picked,
							outcome: summary.outcome ?? '',
							description: summary.description ?? '',
							note,
							next
						};
					} catch (e) {
						console.error('Portal dice rules failed', e);
						return sendError('The dice rules could not roll that.');
					}
				}

				let diceTheme = null;
				if (isPlainObject(data.diceTheme)) {
					try {
						if (jsonBytes(data.diceTheme) <= MAX_DICE_THEME_JSON) {
							diceTheme = data.diceTheme;
						}
					} catch {
						diceTheme = null;
					}
				}

				const to = recipientsOf(session, player, data?.to);
				if (to && 'error' in to) return sendError(to.error);
				/** @type {DiceRoll} */
				const roll = {
					sessionId: session.sessionId,
					playerId: player.id,
					playerName: player.name,
					expression: rolled.expression,
					result,
					...(rolled.modifier ? { modifier: rolled.modifier } : {}),
					diceTheme,
					at: feedTime(session),
					...(extra ?? {}),
					...(to ? { to } : {})
				};
				const diceRolls = trimFeed([...session.diceRolls, roll], MAX_DICE_ROLLS, session.players);
				// A public roll is in the sitting's record; a private one never is.
				const seq = session.seq + 1;
				let records = session.records;
				/** @type {string|null} */
				let line = null;
				if (session.api && !to) {
					const added = recordLine(session, records, { seq, op: newOpaqueId(), actor: actorOf(callerOf(ctx)), type: 'dice.roll', data: { expression: rolled.expression, result, ...(rolled.modifier ? { modifier: rolled.modifier } : {}) } });
					if (!added) {
						const flagged = reductionsOnlyIn(session, records);
						const full = () => sendError(RECORD_FULL, { code: CODES.recordFull });
						if (flagged === records) return full();
						return store(session, () => storage?.saveMeta(session.sessionId, metaOf(session, { records: flagged }), true), () => { session.records = flagged; full(); }, full);
					}
					({ line, records } = added);
				}
				return store(
					session,
					async () => {
						if (line) await storage?.appendRecord?.(session.sessionId, session.sittingId, [line]);
						await storage?.saveMeta(session.sessionId, metaOf(session, { diceRolls, records, ...(line ? { seq } : {}), players: [...session.players.values()].map((p) => (p === player ? { ...p, diceState: nextState } : p)) }), !!line);
					},
					() => {
						player.diceState = nextState;
						if (line) Object.assign(session, { seq, records });
						session.diceRolls = diceRolls;
						sendWhere(session, 'diceRollResult', roll, (seat) => isForSeat(seat, roll));
					},
					() => sendError('That roll could not be saved. Try again.')
				);
			});
		});

		on('sendChat', (data, ack) => {
			// A message with an ack is answered too, `{ ok: true }` once it is stored or `{ ok: false, error }`, so the sender's page
			// keeps the text of one that was refused. The error names the action, so a page that reads the answer does not say it twice.
			const refuse = (/** @type {string} */ message, /** @type {Record<string, any>} */ more = {}) => {
				sendError(message, { action: 'sendChat', ...more });
				reply(ack, { ok: false, error: message, ...more });
			};
			const ctx = context(socket);
			if (!ctx) return refuse('Not at a table.');
			const { session, player } = ctx;
			const wait = seatWait(player, 'chat', chatRule);
			if (wait) {
				tooFast('sendChat', wait);
				return reply(ack, refusal(wait));
			}
			inOrder(session, () => {
				// A message sent again (its answer was lost) is answered as it was, while the feed holds it.
				const op = data?.op;
				if (op && session.chat.some((m) => m.op === op && m.playerId === player.id)) return reply(ack, { ok: true });
				if (session.closed) return refuse('That table is closed.', { code: CODES.roomClosed });
				if (session.paused) return refuse('The session is paused.', { code: CODES.sittingPaused });
				const to = recipientsOf(session, player, data?.to);
				if (to && 'error' in to) return refuse(to.error);
				const text = typeof data?.text === 'string' ? data.text.trim() : '';
				if (text.length < 1 || text.length > MAX_CHAT_LENGTH) {
					return refuse(`A message is 1 to ${MAX_CHAT_LENGTH} characters.`);
				}
				if (typeof op !== 'string' || op.length < 1 || op.length > MAX_CLIENT_ID_LENGTH) return refuse('Invalid operation id.');
				/** @type {ChatMessage} */
				const message = {
					id: to ? newOpaqueId() : session.chatId + 1,
					playerId: player.id,
					playerName: player.name,
					text,
					at: feedTime(session),
					...(to ? { to } : {}),
					op
				};
				const { op: _op, ...shown } = message;
				const chat = trimFeed([...session.chat, message], MAX_CHAT_MESSAGES, session.players);
				const chatId = to ? session.chatId : /** @type {number} */ (message.id);
				return store(
					session,
					() => storage?.saveMeta(session.sessionId, metaOf(session, { chat, chatId }), false),
					() => {
						session.chat = chat;
						session.chatId = chatId;
						sendWhere(session, 'chatMessage', shown, (seat) => isForSeat(seat, message));
						reply(ack, { ok: true });
					},
					() => refuse('That message could not be saved. Try again.')
				);
			});
		});

		// A message goes for everyone who was sent it: its writer's own, or any the host was sent. What the hub noted itself stays.
		on('chatDelete', (data, ack) => {
			const refuse = (/** @type {string} */ error) => reply(ack, { ok: false, error });
			const ctx = context(socket);
			if (!ctx) return refuse('Not at a table.');
			const { session, player } = ctx;
			const wait = seatWait(player, 'chat', chatRule);
			if (wait) return reply(ack, refusal(wait));
			inOrder(session, () => {
				const message = session.chat.find((m) => m.id === data?.id && isForSeat(player, m));
				if (!message) return reply(ack, { ok: true });
				const denied = authorize(callerOf(ctx), 'chat.delete', { message });
				if (denied) return refuse(denied.error);
				const chat = session.chat.filter((m) => m !== message);
				return store(
					session,
					() => storage?.saveMeta(session.sessionId, metaOf(session, { chat }), true),
					() => {
						session.chat = chat;
						sendWhere(session, 'chatDeleted', { id: message.id }, (seat) => isForSeat(seat, message));
						reply(ack, { ok: true });
					},
					() => refuse('That message could not be deleted. Try again.')
				);
			});
		});
	};
}
