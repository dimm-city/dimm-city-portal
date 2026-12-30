/**
 * What a command on the board does and what a player may do to it: a js-draw command reduced to its effects, a token element and a
 * fog operation checked, and the rule for a player's own token against the table's element ownership. Pure functions.
 */

import { FILE_SRC } from './pictures.js';
import { MAX_COMMAND_DEPTH, MAX_DESCRIPTION_LENGTH, MAX_ELEMENT_ID_LENGTH, MAX_FOG_POINTS, MAX_JSON_DEPTH, MAX_LOAD_SAVE_DATA_JSON, MAX_UNION_COMMANDS, MAX_Z_INDEX, TOKEN_KIND } from './limits.js';
import { costOf, countJsonNodes, isPlainObject, jsonBytes } from './values.js';

/** @typedef {import('./types.js').Effect} Effect */
/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */

/** The owner of what was a seat's that has since been removed. No seat has this id: a seat added again under the old one owns nothing of it. */
const NOBODY = '';

/** @param {unknown} v */
export const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
/** @param {unknown} v */
const isZIndex = (v) => isFiniteNumber(v) && Math.abs(/** @type {number} */ (v)) <= MAX_Z_INDEX;
/** @param {unknown} v */
const isMatrix = (v) => Array.isArray(v) && v.length === 9 && v.every(isFiniteNumber);
/** Whether a transform (3 rows of 3) only moves: it neither turns nor sizes. @param {number[]} m */
const onlyMoves = (m) => [m[0] - 1, m[1], m[3], m[4] - 1, m[6], m[7], m[8] - 1].every((off) => Math.abs(off) < 1e-6);
/** @param {unknown} v */
export const isElementId = (v) => typeof v === 'string' && v.length >= 1 && v.length <= MAX_ELEMENT_ID_LENGTH;

/**
 * Whether a serialized element is something js-draw can load and the hub will let a player
 * place: an image component with a picture (a file of the table, or a data URL saved before), positive size and a 9 number transform.
 * @param {any} elem
 */
function isPlayerElement(elem) {
	if (!isPlainObject(elem) || elem.name !== TOKEN_KIND) return false;
	if (!isElementId(elem.id) || !isZIndex(elem.zIndex)) return false;
	const d = elem.data;
	if (!isPlainObject(d)) return false;
	// A picture saved before pictures were files is a data URL, read as it is; a new one is a file (`pictureRefusal`, when a command is accepted).
	if (typeof d.src !== 'string' || !(d.src.startsWith('data:image/') || FILE_SRC.test(d.src))) return false;
	if (!isFiniteNumber(d.width) || d.width <= 0 || !isFiniteNumber(d.height) || d.height <= 0) {
		return false;
	}
	if (d.label !== undefined && typeof d.label !== 'string') return false;
	const lsd = elem.loadSaveData;
	if (lsd !== undefined) {
		if (!isPlainObject(lsd) || jsonBytes(lsd) > MAX_LOAD_SAVE_DATA_JSON) return false;
	}
	return isMatrix(d.transform);
}

/**
 * A fog operation as the hub keeps it: `cover`, or a `paint` or `erase` stroke with a width and points.
 * Anything else, extra fields included, is dropped or refused.
 * @param {unknown} op
 * @returns {Record<string, any>|null} the clean operation, or null when `op` is not one
 */
export function cleanFogOp(op) {
	if (!isPlainObject(op)) return null;
	if (op.op === 'cover') return { op: 'cover' };
	if (op.op !== 'paint' && op.op !== 'erase') return null;
	const { width, points } = op;
	if (!isFiniteNumber(width) || width <= 0) return null;
	if (!Array.isArray(points) || points.length > MAX_FOG_POINTS) return null;
	for (const p of points) {
		if (!Array.isArray(p) || p.length !== 2 || !isFiniteNumber(p[0]) || !isFiniteNumber(p[1])) return null;
	}
	return { op: op.op, width, points: points.map((p) => [p[0], p[1]]) };
}

/**
 * Reduce a serialized js-draw command to an ordered list of effects.
 * With `strict`, also enforce the shape rules for players: anything js-draw would choke on, or
 * could loop on, is not reducible.
 * @param {unknown} cmd
 * @param {number} depth
 * @param {Effect[] & { bad?: boolean }} out - `bad` is set when the command must be refused
 *   whoever sent it (a union that would make js-draw loop forever)
 * @param {boolean} strict
 * @returns {boolean} false when the command is not reducible
 */
function collectEffects(cmd, depth, out, strict) {
	if (depth > MAX_COMMAND_DEPTH) return false;
	if (!isPlainObject(cmd) || typeof cmd.commandType !== 'string') return false;
	const data = cmd.data;

	switch (cmd.commandType) {
		case 'add-element': {
			const elem = data?.elemData;
			if (!isPlainObject(elem) || typeof elem.id !== 'string' || typeof elem.name !== 'string') {
				return false;
			}
			if (strict && !isPlayerElement(elem)) return false;
			out.push({ op: 'add', ids: [elem.id], kinds: [elem.name] });
			return true;
		}
		case 'erase': {
			if (!Array.isArray(data)) return false;
			const ids = [];
			const kinds = [];
			for (const elem of data) {
				if (!strict && typeof elem === 'string') {
					// js-draw's erase also accepts bare id strings; only the host may use them.
					ids.push(elem);
					kinds.push('');
					continue;
				}
				if (!isPlainObject(elem) || typeof elem.id !== 'string' || typeof elem.name !== 'string') {
					return false;
				}
				if (strict && !isPlayerElement(elem)) return false;
				ids.push(elem.id);
				kinds.push(elem.name);
			}
			out.push({ op: 'erase', ids, kinds });
			return true;
		}
		case 'transform-element': {
			if (!isPlainObject(data) || typeof data.id !== 'string') return false;
			if (strict) {
				if (!isElementId(data.id) || !isMatrix(data.transfm) || !isZIndex(data.targetZIndex)) {
					return false;
				}
				if (data.origZIndex != null && !isZIndex(data.origZIndex)) return false;
			}
			out.push({ op: 'transform', ids: [data.id], kinds: [], moves: strict && onlyMoves(data.transfm) });
			return true;
		}
		case 'selection-tool-transform': {
			if (!isPlainObject(data) || !Array.isArray(data.elems)) return false;
			if (!data.elems.every((id) => typeof id === 'string')) return false;
			if (strict) {
				if (!data.elems.every(isElementId)) return false;
				if (data.elems.length !== 1) return false;
				if (!isMatrix(data.transform) || !isZIndex(data.deltaZIndex)) return false;
				const center = data.selectionCenter;
				// js-draw reads null as absent.
				if (center != null && !(Array.isArray(center) && center.length <= 3 && center.every(isFiniteNumber))) {
					return false;
				}
			}
			out.push({ op: 'transform', ids: [...data.elems], kinds: [], moves: strict && onlyMoves(data.transform) });
			return true;
		}
		case 'union': {
			if (!isPlainObject(data) || !Array.isArray(data.data)) return false;
			const chunk = data.applyChunkSize;
			if (chunk !== undefined && !(Number.isInteger(chunk) && chunk > 0)) {
				out.bad = true;
				return false;
			}
			if (strict) {
				if (data.data.length < 1 || data.data.length > MAX_UNION_COMMANDS) return false;
				const desc = data.description;
				if (desc !== undefined && (typeof desc !== 'string' || desc.length > MAX_DESCRIPTION_LENGTH)) {
					return false;
				}
			}
			for (const inner of data.data) {
				// For the host an unreadable part is skipped; the readable parts are still tracked.
				if (!collectEffects(inner, depth + 1, out, strict) && strict) return false;
			}
			return true;
		}
		case 'inverse': {
			/** @type {Effect[]} */
			const inner = [];
			if (!collectEffects(data, depth + 1, inner, strict) && strict) return false;
			if (/** @type {any} */ (inner).bad) out.bad = true;
			for (let i = inner.length - 1; i >= 0; i--) {
				const effect = inner[i];
				const op = effect.op === 'add' ? 'erase' : effect.op === 'erase' ? 'add' : effect.op;
				out.push({ ...effect, op });
			}
			return true;
		}
		default:
			return false;
	}
}

/**
 * Decide whether a non-host may post a command, against the session's element ownership.
 * Does not change anything; the caller applies the returned `elements` changes on acceptance.
 * @param {unknown} command
 * @param {Effect[]} effects - receives the command's effects
 * @param {string} playerId
 * @param {string|null} tokenComponentId - the player's current token
 * @param {Map<string, { owner: string, live: boolean }>} elements
 * @returns {{ ok: true, tokenComponentId: string|null, changes: Map<string, { owner: string, live: boolean }> } | { ok: false, error: string }}
 */
function checkPlayerCommand(command, effects, playerId, tokenComponentId, elements) {
	if (!collectEffects(command, 0, effects, true) || effects.length === 0) {
		return { ok: false, error: 'Players cannot post this kind of command.' };
	}
	/** @type {Map<string, { owner: string, live: boolean }>} */
	const changes = new Map();
	const known = (/** @type {string} */ id) => changes.get(id) ?? elements.get(id);
	let token = tokenComponentId;
	// A token has its size as it is placed or takes the place of another; from then on it is the host's to change
	const places = effects.some((effect) => effect.op !== 'transform');
	for (const effect of effects) {
		if (effect.op === 'add') {
			if (effect.ids.length !== 1 || effect.kinds[0] !== TOKEN_KIND) {
				return { ok: false, error: 'Players can only add their own token.' };
			}
			if (token !== null) {
				return { ok: false, error: 'You already have a token.' };
			}
			const id = effect.ids[0];
			const existing = known(id);
			if (existing && (existing.owner !== playerId || existing.live)) {
				return { ok: false, error: 'That element already exists.' };
			}
			changes.set(id, { owner: playerId, live: true });
			token = id;
		} else if (effect.op === 'erase') {
			if (token === null || effect.ids.length !== 1 || effect.ids[0] !== token) {
				return { ok: false, error: 'Players can only remove their own token.' };
			}
			changes.set(token, { owner: playerId, live: false });
			token = null;
		} else {
			if (token === null || effect.ids.length === 0 || !effect.ids.every((id) => id === token) || !(places || effect.moves)) {
				return { ok: false, error: 'Players can only move their own token.' };
			}
		}
	}
	return { ok: true, tokenComponentId: token, changes };
}

/**
 * Update element ownership and player tokens from an accepted host command.
 * @param {SessionRecord} session
 * @param {Effect[]} effects
 */
function trackHostEffects(session, effects) {
	for (const effect of effects) {
		if (effect.op === 'add') {
			for (const id of effect.ids) {
				const prior = session.elements.get(id);
				session.elements.set(id, { owner: prior?.owner ?? session.host.id, live: true });
				const owner = prior && session.players.get(prior.owner);
				if (owner && !owner.host && owner.tokenComponentId === null) owner.tokenComponentId = id;
			}
		} else if (effect.op === 'erase') {
			for (const id of effect.ids) {
				const prior = session.elements.get(id);
				session.elements.set(id, { owner: prior?.owner ?? session.host.id, live: false });
				for (const p of session.players.values()) {
					if (!p.host && p.tokenComponentId === id) p.tokenComponentId = null;
				}
			}
		}
	}
}

/**
 * Decide what a command does to element ownership and to the seats' tokens, without changing
 * anything. Playing and loading from storage both ask this.
 * @param {SessionRecord} session
 * @param {PlayerRecord} player - who posted it
 * @param {Record<string, any>} data
 * @returns {{ ok: true, effects: Effect[], verdict: Extract<ReturnType<typeof checkPlayerCommand>, { ok: true }>|null } | { ok: false, error: string }}
 */
export function interpret(session, player, data) {
	/** @type {Effect[] & { bad?: boolean }} */
	const effects = [];
	if (player.host) {
		// Host commands are never refused for their content, but are tracked when readable.
		collectEffects(data, 0, effects, false);
		if (effects.bad) return { ok: false, error: 'Invalid command.' };
		return { ok: true, effects, verdict: null };
	}
	const verdict = checkPlayerCommand(data, effects, player.id, player.tokenComponentId, session.elements);
	return verdict.ok ? { ok: true, effects, verdict } : verdict;
}

/**
 * A command of the hub's own, in the host's name: `clientId` is '', which no page has. It takes elements off a board.
 * @param {SessionRecord} board @param {string[]} ids @param {string} [seat] - the one that is removed with them
 * @returns {import('./types.js').Command}
 */
export const takingOff = (board, ids, seat) => ({ id: board.lastId + 1, playerId: board.host.id, clientId: '', seq: 1, ...(seat === undefined ? {} : { seat }), data: { commandType: 'erase', data: ids } });

/**
 * What a removed seat's tokens leave a board by, and what makes them nobody's; null where the seat never had one.
 * @param {SessionRecord} board @param {string} seat
 */
export function departure(board, seat) {
	const own = [...board.elements].filter(([, e]) => e.owner === seat);
	return own.length ? takingOff(board, own.filter(([, e]) => e.live).map(([id]) => id), seat) : null;
}

/** What seats that are gone had on a board is nobody's. @param {SessionRecord} board @param {(owner: string) => boolean} gone */
export function disown(board, gone) {
	for (const [id, { owner, live }] of board.elements) if (gone(owner)) board.elements.set(id, { owner: NOBODY, live });
}

/** The tokens of removed seats that a command puts on the board again: an undo of the host's. @param {SessionRecord} board @param {Effect[]} effects */
export const returned = (board, effects) => effects.filter((effect) => effect.op === 'add').flatMap((effect) => effect.ids).filter((id) => board.elements.get(id)?.owner === NOBODY);

/**
 * Apply what `interpret` said about an accepted command. Playing and loading from storage both call this.
 * @param {SessionRecord} session
 * @param {PlayerRecord} player
 * @param {Extract<ReturnType<typeof interpret>, { ok: true }>} judged
 */
export function applyAccepted(session, player, { effects, verdict }) {
	if (!verdict) return trackHostEffects(session, effects);
	for (const [id, state] of verdict.changes) {
		const prior = session.elements.get(id);
		session.elements.set(id, { owner: prior?.owner ?? state.owner, live: state.live });
	}
	player.tokenComponentId = verdict.tokenComponentId;
}

/**
 * What an accepted command does, once more: one read from storage, and the hub's own (`takingOff`).
 * @param {SessionRecord} session @param {PlayerRecord} author @param {import('./types.js').Command} command
 */
export function replay(session, author, { data, seat }) {
	const judged = interpret(session, author, data);
	if (judged.ok) applyAccepted(session, author, judged);
	if (seat !== undefined) disown(session, (owner) => owner === seat);
}

/**
 * Put a command at the end of a board's log.
 * @param {SessionRecord} session @param {import('./types.js').Command} command @param {{ size: number, cost: number }} [counted] - when it was counted already
 */
export function addToLog(session, command, counted) {
	const size = counted?.size ?? jsonBytes(command);
	const cost = counted?.cost ?? costOf(size, countJsonNodes(command.data, MAX_JSON_DEPTH));
	session.commands.push(command);
	session.commandSizes.push(size);
	session.commandCosts.push(cost);
	session.logBytes += cost;
	session.lastId = command.id;
}

/**
 * Every non-host's token id, as one comparable string.
 * @param {SessionRecord} session
 */
export function tokenKey(session) {
	return JSON.stringify([...session.players.values()].map((p) => (p.host ? null : p.tokenComponentId)));
}
