/**
 * The API commands a seat sends over its socket: each runs through `api`, the one way in (`authorize`, then `writeOp`), as the
 * seat's caller, and the ack gets what it answered. The browser's Pause, Resume and End, its pictures, items, corrections and actions.
 */

import { reply } from './connection.js';
import { refusal } from './limitsOption.js';
import { newOpaqueId, seatWait } from './seats.js';
import { isPlainObject } from './values.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./callers.js').Caller} Caller */

/** What a socket's ack carries: the answer without the HTTP status. @param {Record<string, any>} result */
const wire = ({ status: _status, ...answer }) => answer;

/**
 * @param {{
 *   api: (command: string, caller: Caller, params: Record<string, any>) => Promise<Record<string, any>>,
 *   context: (socket: import('socket.io').Socket) => { session: SessionRecord, player: PlayerRecord }|null,
 *   show: (session: SessionRecord, caller: Caller, target: unknown) => Record<string, any>,
 *   hide: (session: SessionRecord, caller: Caller, target: unknown) => Record<string, any>,
 *   rules: { hostCommands: import('./rateLimit.js').Rule|null, playerCommands: import('./rateLimit.js').Rule|null }
 * }} deps - `api`: the hub's one entry; `context`: the seat a socket is bound to (roomSockets.js); `show`: a player's one-time
 *   Show of their own sheet (`showTarget`, roomSockets.js), held to the seat's command limit as every API command is (`writeOp`)
 */
export function createCommandHandlers({ api, context, show, hide, rules }) {
	/** @param {import('./connection.js').Connection} connection */
	return function registerCommands({ socket, on, callerOf }) {
		/**
		 * Run a command for this socket's seat through `api`, the one code path, and answer the ack with what it answered.
		 * @param {string} event
		 * @param {string} name
		 * @param {(payload: Record<string, any>, session: SessionRecord) => Record<string, any>} [shape] - what the event's payload becomes
		 * @param {(answer: Record<string, any>) => Record<string, any>} [short] - what the ack carries of an answer
		 */
		const through = (event, name, shape = (payload) => payload, short = (answer) => answer) =>
			on(event, (...args) => {
				const ack = args.at(-1); // an event with no payload has the ack first
				const ctx = context(socket);
				if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
				const payload = isPlainObject(args[0]) ? args[0] : {};
				api(name, callerOf(ctx), { ...shape(payload, ctx.session), room: ctx.session.sessionId }).then((answer) => reply(ack, short(wire(answer))));
			});

		// The browser's Pause, Resume and End carry no operation id or generation yet: the hub makes them, so a repeat is not recognised.
		/** @param {'paused'|'active'|'ended'} state */
		const sitting = (state) => (/** @type {Record<string, any>} */ payload, /** @type {SessionRecord} */ session) => ({
			op: typeof payload.op === 'string' ? payload.op : newOpaqueId(),
			sitting: session.sittingId,
			generation: typeof payload.generation === 'string' ? payload.generation : session.generationId,
			state
		});
		/** The browser's ack for a sitting change: the sitting, the generation, whether it is paused. @param {Record<string, any>} a */
		const shortSitting = (a) => (a.ok === false ? a : { ok: true, sitting: a.sitting, generation: a.generation, paused: a.state === 'paused' });
		through('pauseSitting', 'sittings.change', sitting('paused'), shortSitting);
		through('resumeSitting', 'sittings.change', sitting('active'), shortSitting);
		through('endSession', 'sittings.change', sitting('ended'), shortSitting);

		// The host changes items; the commands name their operation, sitting and generation (see `writeOp`).
		// A picture is a file: put by one command (the browser sends the bytes) and read, for one seat, as the table's audiences allow.
		through('filePut', 'files.put', (payload, session) => ({
			op: typeof payload.op === 'string' ? payload.op : newOpaqueId(),
			sitting: session.sittingId,
			generation: session.generationId,
			file: payload.file,
			type: payload.type,
			...(payload.board === true ? { board: true } : {}),
			bytes: payload.bytes instanceof ArrayBuffer ? Buffer.from(payload.bytes) : payload.bytes
		}));
		through('fileGet', 'files.get', (payload) => ({ file: payload.file }));
		through('itemPut', 'items.put');
		through('itemAudience', 'items.audience');
		through('itemUpdate', 'items.update');
		through('itemDelete', 'items.delete');
		// The host gives one of the sitting's prepared gifts to a present participation.
		through('giftGive', 'gifts.give');
		// The host takes a player's seat away, or makes a new link to it (the Players panel).
		through('seatDelete', 'seats.delete');
		through('seatInvite', 'seats.invite');
		// A browser's table: the host lets a person they removed back in, and locks or unlocks the table.
		through('seatReadmit', 'seats.readmit');
		through('tableLock', 'rooms.lock');
		// A player shows their own sheet, once, to the seats connected now: not a command of the API, nothing is stored.
		on('targetShow', (payload, ack) => {
			const ctx = context(socket);
			if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
			const wait = seatWait(ctx.player, 'api', ctx.player.host ? rules.hostCommands : rules.playerCommands);
			if (wait) return reply(ack, refusal(wait));
			reply(ack, show(ctx.session, callerOf(ctx), isPlainObject(payload) ? payload.target : undefined));
		});
		// The owner hides a sheet they showed: the other seats drop it at once.
		on('targetHide', (payload, ack) => {
			const ctx = context(socket);
			if (!ctx) return reply(ack, { ok: false, error: 'Not at a table.' });
			const wait = seatWait(ctx.player, 'api', ctx.player.host ? rules.hostCommands : rules.playerCommands);
			if (wait) return reply(ack, refusal(wait));
			reply(ack, hide(ctx.session, callerOf(ctx), isPlainObject(payload) ? payload.target : undefined));
		});
		// A table opened in the browser: its people write their characters and take them away.
		through('targetPut', 'targets.put');
		through('targetDelete', 'targets.delete');
		// A seat's owner corrects a tracked value of a participation of its own; the host of a browser's table, anyone's.
		through('valuesCorrect', 'values.correct');
		// A seat takes an action of the table's rule set on a participation; the rule set says who may and computes the result.
		through('actionUse', 'actions.use');
	};
}
