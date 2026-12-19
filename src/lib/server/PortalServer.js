/**
 * The Portal hub: sessions, players, the shared command log and dice, over Socket.IO.
 * All state lives inside `createPortalServer`, so two hubs in one process are independent.
 */

export { createFileStorage } from './fileStorage.js';

import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import { takeToken, forgetFull } from './rateLimit.js';
import { boundUnread } from './unreadBound.js';
import { decideGive, decideItem, itemFor, MAX_ITEM_JSON, MAX_ITEM_OPS } from './items.js';
import { decideTarget, mayRead, targetFiles, targetFor, MAX_SHEET_JSON } from './targets.js';
import { CODES } from './codes.js';
import { actorOf, answerOf, append, asks, freezeHeader, hidesItem, kept, narrowsTarget, newRecord, operationsText, opsOf, receiptOf, reserveMissing, restrictsNothing, resumed, sha256, storedLines, takes } from './records.js';
import { FILE_ID_PATTERN, PICTURE_REFUSAL, TABLE_FILES_REFUSAL, playersFilesRefusal, MAX_FILES, MAX_PLAYER_FILES, MAX_PLAYERS_FILES, MAX_PLAYERS_FILE_BYTES, MAX_TABLE_FILE_BYTES, isPicture, itemFiles, boardNamesRefusal, mayReadFile, protectedFiles, retiredFiles } from './files.js';
import { EMBEDDED, FILE_SRC, PROTECTED, fileOfSrc, namedFiles, pictureRefusal } from './pictures.js';
import { MAX_FOG_JSON, MAX_GENERATIONS, MAX_SEAT_IDS, exportText, importLimit, readExport } from './roomExport.js';
import { decideAction, installRuleSets, newestPin, pinKey, ruleSetFor } from './rulesets.js';
import { authorize, ID_PATTERN, NO_CALLER, owns } from './callers.js';
import { ticketIssuer, ticketSecret, verifySeatTicket } from './token.js';
import { createApiHandler } from './http.js';
import { createSignIns } from './signins.js';
import { accountCommands } from './accounts/commands.js';
import { PERSON_COOKIE, createAccountRoutes } from './accounts/routes.js';
import { readCookie } from './accounts/oauth.js';
import { createAccounts } from './accounts/service.js';
import { MAX_TABLES, PERSON_ID } from './accounts/people.js';

/** @typedef {import('./rateLimit.js').Rule} Rule */
/** @typedef {import('./rateLimit.js').Bucket} Bucket */
/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./targets.js').Target} Target */
/** @typedef {import('./callers.js').Caller} Caller */
/** @typedef {import('./records.js').SittingRecord} SittingRecord */

/**
 * @typedef {Object} PlayerRecord
 * @property {string} id
 * @property {string} name
 * @property {boolean} host
 * @property {number} incarnation - 1 when the seat is made; a seat taken away and added again has the next one, so nothing said of the old seat holds for the new
 * @property {string} secretHash - SHA-256 of the seat's secret, hex; the secret itself is never kept
 * @property {string|null} userId - the site's user id (see `authenticate`); never sent to a client
 * @property {string|null} tokenComponentId
 * @property {number} connections
 * @property {Map<string, { lastSeq: number, lastAnswer: Record<string, any>, lastCommandId: number, digest: string }>} sequences - per client id: the last `seq` (the operation id) processed, its answer, the id of the last command accepted from that client id (0 when none) and a digest of what it asked, oldest use first. Stored with the change, so a repeat is answered the same after a restart
 * @property {unknown} diceState - the ruleset's state for this seat (opaque; '' when there is none)
 * @property {Map<string, Bucket>} [buckets] - this seat's rate limits, by event; made when first used
 * @property {{ count: number, cost: number }} [share] - this seat's commands in the retained log; counted when first needed
 * @property {number} [waiting] - this seat's commands, pauses and resumes queued behind the session's writes (`inOrder`)
 */

/**
 * @typedef {Object} Command
 * @property {number} id
 * @property {string} playerId
 * @property {string} clientId
 * @property {number} seq
 * @property {Object} data
 */

/**
 * @typedef {Object} DiceRoll
 * @property {string} sessionId
 * @property {string} playerId
 * @property {string} playerName
 * @property {string} expression
 * @property {string} result
 * @property {Object|null} diceTheme
 * @property {number} at
 * Dice rules only (the `dice` of the table's rule set):
 * @property {string} [asked]
 * @property {string} [name]
 * @property {number[]} [dice]
 * @property {number} [kept]
 * @property {boolean} [picked]
 * @property {string} [outcome]
 * @property {string} [description]
 * @property {string} [note]
 * @property {string} [next]
 * @property {string[]} [to] - a private roll: the seats that get it, the roller among them
 */

/**
 * @typedef {Object} ChatMessage
 * @property {number|string} id - a public message's counts up from 1 (so a seat sees no gaps); a private one's is an opaque string
 * @property {string} playerId
 * @property {string} playerName
 * @property {string} text
 * @property {number} at
 * @property {string[]} [to] - a private message: the seats that get it, the sender among them
 */

/**
 * @typedef {Object} SessionRecord
 * @property {string} sessionId
 * @property {string} sittingId - the sitting this session is playing: made with the session, stored with it
 * @property {string} generationId - the stretch of the sitting now being played: new at Start and at every Resume, an opaque id the hub makes; stored with the session
 * @property {boolean} paused - a paused sitting accepts no more play; its generation is frozen
 * @property {boolean} sittingEnded - set when the sitting ends (`endSession`, the host leaving); a command queued for it is refused
 * @property {string} epoch - random, chosen each time the session is created or loaded into memory; a client that sees it change knows the hub restarted
 * @property {string} name
 * @property {PlayerRecord} host
 * @property {Map<string, PlayerRecord>} players - every player including the host, by id
 * @property {DiceRoll[]} diceRolls - what `trimFeed` keeps: each seat's most recent MAX_DICE_ROLLS
 * @property {ChatMessage[]} chat - what `trimFeed` keeps: each seat's most recent MAX_CHAT_MESSAGES
 * @property {number} chatId - the id of the last public message; public ids are never reused
 * @property {Map<string, Item>} items - what the host has put on the table, by id
 * @property {Set<string>} itemsGone - ids deleted: remembered for good, so a delayed Show or update cannot bring one back
 * @property {Map<string, { digest: string, answer?: Record<string, any> }>} itemOps - the last accepted operations (items, seats, participations, sittings) by operation id, oldest first, stored with the change: a repeat gets its answer, which for one the sitting's record holds is made from its line (`answerOf`) and not kept here
 * @property {Map<string, Target>} targets - the participations of this sitting by id, the ones that left included: an id is never used again
 * @property {Map<string, number>} epochs - the last incarnation each seat id had, for ids taken away
 * @property {number} seq - the room-wide number the last accepted write took (a recorded operation's `seq`; it skips the writes the record does not hold)
 * @property {Map<string, SittingRecord>} records - the record of each sitting still kept: an acknowledged one keeps its header alone, a closed one's is gone
 * @property {{ name: string, version: string }|null} ruleset - the rule set pinned for the sitting (fixed at Start)
 * @property {string|null} ruleSetName - the rule set the table has chosen (a setting): the next Start pins its newest installed version
 * @property {Map<string, { type: string, size: number, sha256: string, by?: string }>} files - the files at the table; the bytes are in storage
 * @property {Record<string, any>|null} closed - the receipt, when the table was closed from outside: it accepts nothing more
 * @property {boolean} api - opened through the API: it stays when a sitting ends and is the site's to delete
 * @property {string|null} owner - the site that opened it (null: the operator, or a browser)
 * @property {boolean} invites - invite links work (an API table's are off for ticket-only tables)
 * @property {number|null} autoEndDays - days with no activity after which the sitting ends by itself (null: never)
 * @property {number|null} autoDeleteDays - days with no change after which the table is deleted by itself (null: never)
 * @property {boolean} privateForGuests - private messages and rolls work for guests at this table
 * @property {number} activeAt - the table's last activity (ms): the last time anything of it was stored, a seat leaving included; stored
 * @property {Command[]} commands - the retained commands: ids `snapshot.uptoId + 1` and up, in order
 * @property {number[]} commandSizes - JSON length of each retained command, same order as `commands`
 * @property {number[]} commandCosts - cost of each retained command, same order as `commands`
 * @property {number} lastId - the id of the last command accepted; ids are never reused
 * @property {{ snapshot: SessionRecord['snapshot'], upto: number, files: Set<string> }} [boardFiles] - the files the board names, read as far as `upto` (`boardFiles`)
 * @property {number} [bound] - what `logBytes` may reach when it is not `maxLogBytes`: a board stored over it (`restore`)
 * @property {number} logBytes - what `maxLogBytes` limits: the snapshot's cost, the retained commands' cost and a charge for every ownership entry as of the last compaction, plus the cost of each command accepted since
 * @property {{ uptoId: number, elements: Record<string, any>[], sizes: number[] }|null} snapshot - the canvas as it stood after command `uptoId`
 * @property {{ socket: import('socket.io').Socket, uptoId: number, clientId: string, count: number, elements: Record<string, any>[], sizes: number[], ids: Set<string>, cost: number }|null} upload - the snapshot being uploaded
 * @property {Map<string, { owner: string, live: boolean }>} elements - every element id seen
 * @property {{ op: Record<string, any>, size: number }[]} fog - the fog operations in order, with each one's JSON length
 * @property {number} fogBytes - JSON length of the list: the operations' sizes plus a comma for each
 * @property {ReturnType<typeof setTimeout>|null} emptyTimer
 * @property {boolean} wanted - a refused command made the session want a snapshot; the next snapshot clears it
 * @property {string} [address] - the client address that created the session (see `limits.address`); absent for a session made some other way, which counts for no address
 */

/** What a session id must look like; it is a storage key and a directory name. */
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/;
/** The longest a table may be left alone before it is ended or deleted by itself: ten years of days. */
const MAX_AUTO_DAYS = 3650;
const SETTING_NAMES = ['invites', 'privateForGuests', 'autoEndDays', 'autoDeleteDays'];
/**
 * The contract version this Portal keeps (design section 8): a table opened, changed or imported with `settings.contract` above
 * it needs a feature this Portal lacks, and is refused before anyone joins. `GET /portal` answers it.
 */
export const CONTRACT = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_EMPTY_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_MAX_COMMANDS = 10000;
const DEFAULT_COMPACT_AFTER_COMMANDS = 2000;
/** Charged against `maxLogBytes` for every element id the hub remembers, on top of the id's length. */
const ENTRY_COST = 64;
/** A load that has not settled after this long is answered as failed, and the next request loads again. */
const LOAD_TIMEOUT_MS = 10000;
/** How long after a failed removal from storage it is tried again. */
const REMOVE_RETRY_MS = 30000;
const MAX_NAME_LENGTH = 60;
const MAX_USER_ID_LENGTH = 128;
const MAX_CLIENT_ID_LENGTH = 64;
/** How many client ids a seat remembers sequence numbers for; the least recently used goes first. */
const MAX_CLIENT_IDS_PER_SEAT = 16;
const RESERVE_MISSING = 'The sitting\u2019s record has no room left for the reductions the table still needs: end the sitting (or close the table), it cannot be resumed.';
const RECORD_FULL = 'This sitting\u2019s record is full: end the sitting.';
/** How many of a seat's commands, pauses and resumes may wait for the session's writes; beyond it they are refused at once. */
const MAX_WAITING_PER_SEAT = 16;
const MAX_DICE_ROLLS = 50;
const MAX_CHAT_MESSAGES = 100;
const MAX_CHAT_LENGTH = 500;
const MAX_DICE_THEME_JSON = 2048;
const MAX_COMMAND_DEPTH = 8;
const MAX_JSON_DEPTH = 64;
const DEFAULT_MAX_LOG_BYTES = 16 * 1024 * 1024;
const MAX_PLAYERS = 64;
/** What a person whose list of tables is full is told when they open or join one more. */
const LIST_FULL = `You have as many tables as one person may keep (${MAX_TABLES}). Ask the operator to delete the ones you no longer need.`;
/** The most seats one `account.claim` names. */
const MAX_CLAIMS = 50;
const MAX_PLAYER_COMMAND_JSON = 1000000;
const PAGE_BYTES = 8 * 1024 * 1024;
const MAX_ELEMENT_ID_LENGTH = 128;
const MAX_Z_INDEX = 1e9;
const MAX_UNION_COMMANDS = 8;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_LOAD_SAVE_DATA_JSON = 256;
/**
 * Charged per node on top of the JSON length. Measured: JSON.parse output kept alive costs 15 to 37
 * bytes more than its JSON for a node in a small array or object or a short string, and up to 61 for
 * an empty object (V8 gives it room for four properties). 64 covers every shape measured.
 */
const NODE_COST = 64;
/**
 * The `limits` option's defaults. A rule is a token bucket: `burst` uses at once, then `perSecond` more each second.
 * Anything set to `Infinity` is off.
 */
export const DEFAULT_LIMITS = {
	connections: 2000,
	sessions: 200,
	totalLogBytes: 1024 * 1024 * 1024,
	unreadBytes: 64 * 1024 * 1024,
	totalUnreadBytes: 1024 * 1024 * 1024,
	addressShare: 0.25,
	playerShare: 0.25,
	createSession: { burst: 10, perSecond: 10 / 3600 },
	joinSession: { burst: 30, perSecond: 0.5 },
	hostCommands: { burst: 600, perSecond: 100 },
	playerCommands: { burst: 60, perSecond: 20 },
	reads: { burst: 100, perSecond: 20 },
	diceRolls: { burst: 10, perSecond: 1 },
	chat: { burst: 10, perSecond: 0.5 },
	fog: { burst: 2002, perSecond: 100 }
};
const MAX_FOG_OPS = 1000;
const MAX_FOG_POINTS = 2000;
const MAX_RULESET_TEXT = 200;
const MAX_STATE_JSON = 1000;
const TOKEN_KIND = 'image-component';
const DICE_PATTERN = /^(\d{1,3})d(\d{1,4})((?:\{[a-z]{1,16}\}){0,4})$/i;

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlainObject(value) {
	if (value === null || typeof value !== 'object') return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/**
 * @param {unknown} value
 * @returns {string|null} the trimmed name, or null when it is not a valid name
 */
function cleanName(value) {
	if (typeof value !== 'string') return null;
	const name = value.trim();
	return name.length >= 1 && name.length <= MAX_NAME_LENGTH ? name : null;
}

/**
 * What a command or a snapshot element costs against `maxLogBytes`: its JSON's UTF-8 bytes and a charge per node.
 * @param {number} size
 * @param {number} nodes
 */
const costOf = (size, nodes) => size + NODE_COST * nodes;
/** What an ownership entry costs against `maxLogBytes`. @param {string} id */
const entryCost = (id) => jsonBytes(id) + ENTRY_COST;
/** The UTF-8 bytes of a value's JSON: what the board costs is what its export writes (`roomExport.js`, `importLimit`). @param {unknown} v */
const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v));
/** What a fog operation of JSON length `size` adds to `fogBytes`: its length and a comma. @param {number} size */
const fogCost = (size) => size + 1;

/** @param {string} secret */
const hashSecret = (secret) => createHash('sha256').update(secret).digest('hex');

/** What a command asked, as a short digest: an operation id used again for something else is told apart. @param {unknown} data */
function digestOf(data) {
	try {
		return createHash('sha256').update(JSON.stringify(data) ?? '').digest('base64url');
	} catch {
		return '';
	}
}

/**
 * @param {unknown} given
 * @param {string} expectedHash
 */
function secretMatches(given, expectedHash) {
	if (typeof given !== 'string') return false;
	const a = createHash('sha256').update(given).digest();
	const b = Buffer.from(expectedHash, 'hex');
	return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * True when `value` is JSON-safe all the way down (null, booleans, finite numbers, strings,
 * arrays, plain objects) and at most `maxDepth` levels deep. Iterative, so depth cannot overflow
 * the stack.
 * @param {unknown} value
 * @param {number} maxDepth
 * @returns {number} the number of nodes (every array, object, string, number, boolean and null),
 *   or -1 when the value is not JSON-safe
 */
function countJsonNodes(value, maxDepth) {
	let nodes = 0;
	/** @type {[unknown, number][]} */
	const stack = [[value, 1]];
	while (stack.length) {
		const [v, depth] = /** @type {[unknown, number]} */ (stack.pop());
		nodes += 1;
		if (v === null || typeof v === 'boolean' || typeof v === 'string') continue;
		if (typeof v === 'number') {
			if (!Number.isFinite(v)) return -1;
			continue;
		}
		if (depth > maxDepth) return -1;
		if (Array.isArray(v)) {
			for (const item of v) stack.push([item, depth + 1]);
		} else if (isPlainObject(v)) {
			for (const key of Object.keys(v)) stack.push([v[key], depth + 1]);
		} else {
			return -1;
		}
	}
	return nodes;
}

/** @param {unknown} v */
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
/** @param {unknown} v */
const isZIndex = (v) => isFiniteNumber(v) && Math.abs(/** @type {number} */ (v)) <= MAX_Z_INDEX;
/** @param {unknown} v */
const isMatrix = (v) => Array.isArray(v) && v.length === 9 && v.every(isFiniteNumber);
/** @param {unknown} v */
const isElementId = (v) => typeof v === 'string' && v.length >= 1 && v.length <= MAX_ELEMENT_ID_LENGTH;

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
		if (!isPlainObject(lsd) || JSON.stringify(lsd).length > MAX_LOAD_SAVE_DATA_JSON) return false;
	}
	return isMatrix(d.transform);
}

/**
 * A fog operation as the hub keeps it: `cover`, or a `paint` or `erase` stroke with a width and points.
 * Anything else, extra fields included, is dropped or refused.
 * @param {unknown} op
 * @returns {Record<string, any>|null} the clean operation, or null when `op` is not one
 */
function cleanFogOp(op) {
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
 * @typedef {{ op: 'add'|'erase'|'transform', ids: string[], kinds: string[] }} Effect
 */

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
			out.push({ op: 'transform', ids: [data.id], kinds: [] });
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
			out.push({ op: 'transform', ids: [...data.elems], kinds: [] });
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
			if (token === null || effect.ids.length === 0 || !effect.ids.every((id) => id === token)) {
				return { ok: false, error: 'Players can only move their own token.' };
			}
		}
	}
	return { ok: true, tokenComponentId: token, changes };
}

/**
 * A rule set's dice: pure functions the hub calls on every roll at a table that plays by it (docs/rulesets.md).
 * @typedef {Object} DiceRules
 * @property {(asked: string, state: any, who: { host: boolean }) => { expression: string, note?: string }} resolve
 * @property {(result: string) => { name: string, dice: number[], kept: number, picked: boolean, outcome?: string, description?: string }} read
 * @property {(summary: any, state: any, who: { host: boolean }) => any} after
 * @property {(state: any) => string} label
 */

/**
 * Parse and cap-check a dice expression.
 * @param {unknown} text
 * @returns {{ expression: string, count: number, sides: number } | { error: string }}
 */
function parseDice(text) {
	const match = typeof text === 'string' ? DICE_PATTERN.exec(text) : null;
	if (!match) return { error: 'Invalid dice expression.' };
	const count = parseInt(match[1], 10);
	const sides = parseInt(match[2], 10);
	if (count < 1 || count > 50 || sides < 2 || sides > 1000) {
		return { error: 'Dice count must be 1 to 50 and sides 2 to 1000.' };
	}
	return { expression: `${count}d${sides}${match[3].toLowerCase()}`, count, sides };
}

/**
 * The `limits` option with its defaults: a number or a rule per field, `null` for a rule that is off.
 * @param {unknown} option
 */
function resolveLimits(option) {
	if (option !== undefined && option !== false && !isPlainObject(option)) {
		throw new TypeError('createPortalServer: limits must be an object or false');
	}
	const given = /** @type {Record<string, any>} */ (option || {});
	/** @type {Record<string, any>} */
	const out = { address: given.address === undefined ? (/** @type {any} */ handshake) => handshake.address : given.address };
	if (typeof out.address !== 'function') throw new TypeError('createPortalServer: limits.address must be a function');
	for (const [key, def] of Object.entries(DEFAULT_LIMITS)) {
		const value = given[key] === undefined ? def : given[key];
		if (typeof def === 'number') {
			if (typeof value !== 'number' || !(value > 0)) throw new TypeError(`createPortalServer: limits.${key} must be a number above 0`);
			out[key] = option === false ? Infinity : value;
			continue;
		}
		if (value !== Infinity && !isPlainObject(value)) throw new TypeError(`createPortalServer: limits.${key} must be { burst, perSecond } or Infinity`);
		const rule = value === Infinity ? null : { ...def, ...value };
		if (rule && !(typeof rule.burst === 'number' && typeof rule.perSecond === 'number' && rule.burst >= 1 && rule.perSecond > 0)) {
			throw new TypeError(`createPortalServer: limits.${key} needs a burst of at least 1 and a perSecond above 0, both numbers`);
		}
		out[key] = option === false || !rule || rule.burst === Infinity || rule.perSecond === Infinity ? null : rule;
	}
	return /** @type {{ address: (handshake: any) => unknown, connections: number, sessions: number, totalLogBytes: number, unreadBytes: number, totalUnreadBytes: number, addressShare: number, playerShare: number, createSession: Rule|null, joinSession: Rule|null, hostCommands: Rule|null, playerCommands: Rule|null, reads: Rule|null, diceRolls: Rule|null, chat: Rule|null, fog: Rule|null }} */ (out);
}

/** @param {number} ms */
const slowDown = (ms) => `Too many requests. Try again in ${Math.ceil(ms / 1000)} s.`;
/** What an ack says to a request over a rate limit. @param {number} ms */
const refusal = (ms) => ({ ok: false, error: slowDown(ms), retryAfterMs: ms });

/**
 * Where sessions are kept so they survive a restart (see docs/server-example.md). `meta` is everything
 * about a session but its canvas; `snapshot` also carries the ownership map as it stood when the
 * snapshot was installed (`owners`, `ownersUptoId`, `tokens`); `commands` are the accepted commands.
 * @typedef {Object} Storage
 * @property {(sessionId: string) => Promise<{ meta: Record<string, any>, snapshot: Record<string, any>|null, commands: Command[] }|null>} load
 * @property {(sessionId: string, meta: Record<string, any>) => Promise<void>} saveMeta - replaces the whole metadata object
 * @property {(sessionId: string, command: Command) => Promise<void>} appendCommand
 * @property {(sessionId: string, snapshot: Record<string, any>) => Promise<void>} saveSnapshot - replaces the snapshot; stored commands with ids up to `snapshot.uptoId` may go
 * @property {(sessionId: string) => Promise<void>} remove
 * @property {(isHeld: (sessionId: string) => boolean) => void} [setHeld] - optional; given once, when the hub is made: a storage that deletes sessions by itself leaves alone every id `isHeld` says is held (in memory or being loaded)
 */

/**
 * Create the hub and attach it to a Socket.IO server.
 * @param {import('socket.io').Server} io
 * @param {{ privateForGuests?: boolean, autoEndDays?: number|null, autoDeleteDays?: number|null, emptySessionTtlMs?: number, maxCommands?: number, maxLogBytes?: number, compactAfterCommands?: number, ruleSets?: import('./rulesets.js').RuleSet[], allowedOrigins?: string[], authenticate?: (handshake: { headers: any, auth: any, query: any, address: string }) => unknown, guestsCanCreate?: boolean, whoMayOpen?: 'anyone'|'sites'|'people', accounts?: { clients?: Record<string, any> }, limits?: false | Record<string, any>, storage?: Storage }} [options]
 */
export function createPortalServer(io, options = {}) {
	const emptySessionTtlMs = options.emptySessionTtlMs ?? DEFAULT_EMPTY_SESSION_TTL_MS;
	const maxCommands = options.maxCommands ?? DEFAULT_MAX_COMMANDS;
	const compactAfterCommands = options.compactAfterCommands ?? DEFAULT_COMPACT_AFTER_COMMANDS;
	const maxLogBytes = options.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES;
	/** The rule sets this Portal has, by `name@version`: a table chooses one by name, a sitting pins it at Start and keeps it. */
	const ruleSets = installRuleSets(options.ruleSets);
	/** The rule set a table's sitting is pinned to, when this Portal has it. @param {SessionRecord} session */
	const ruleSetOf = (session) => (session.ruleset ? ruleSets.get(pinKey(session.ruleset)) : undefined);
	/** The dice rules of the table's rule set: none, for a table with no rule set (it rolls what it is asked). @param {SessionRecord} session @returns {DiceRules|null} */
	const diceOf = (session) => /** @type {any} */ (ruleSetOf(session)?.dice ?? null);
	const given = options.storage;
	if (
		given !== undefined &&
		(!given || ['load', 'saveMeta', 'appendCommand', 'saveSnapshot', 'remove'].some((k) => typeof given[k] !== 'function'))
	) {
		throw new TypeError(
			'createPortalServer: storage must be an object with load, saveMeta, appendCommand, saveSnapshot and remove functions'
		);
	}
	/**
	 * A table's id in storage: a browser's table keeps its own 16 characters; a table opened through the API (any id a site
	 * chose, 16 characters long or not) is a hash of its id with a prefix, so no id a site chooses can name another table's files.
	 * @param {string} id
	 */
	const keyOf = (id) => (admin.rooms.has(id) || apiIds.has(id) ? createHash('sha256').update(`api:${id}`).digest('base64url').slice(0, 16) : id);
	const storage = given && {
		load: (/** @type {string} */ id) => given.load(keyOf(id)),
		saveMeta: (/** @type {string} */ id, /** @type {Record<string, any>} */ meta) => given.saveMeta(keyOf(id), meta),
		appendCommand: (/** @type {string} */ id, /** @type {Command} */ command) => given.appendCommand(keyOf(id), command),
		saveSnapshot: (/** @type {string} */ id, /** @type {Record<string, any>} */ snapshot) => given.saveSnapshot(keyOf(id), snapshot),
		// Optional: a storage that cannot keep files refuses them.
		saveFile: given.saveFile && ((/** @type {string} */ id, /** @type {string} */ file, /** @type {Buffer} */ bytes) => given.saveFile(keyOf(id), file, bytes)),
		loadFile: given.loadFile && ((/** @type {string} */ id, /** @type {string} */ file) => given.loadFile(keyOf(id), file)),
		removeFile: given.removeFile && ((/** @type {string} */ id, /** @type {string} */ file) => given.removeFile(keyOf(id), file)),
		// Optional: a storage that cannot keep a sitting's record starts no sitting of an API table.
		appendRecord: given.appendRecord && ((/** @type {string} */ id, /** @type {string} */ sitting, /** @type {string[]} */ lines) => given.appendRecord(keyOf(id), sitting, lines)),
		loadRecord: given.loadRecord && ((/** @type {string} */ id, /** @type {string} */ sitting) => given.loadRecord(keyOf(id), sitting)),
		removeRecord: given.removeRecord && ((/** @type {string} */ id, /** @type {string} */ sitting) => given.removeRecord(keyOf(id), sitting)),
		remove: (/** @type {string} */ id) => given.remove(keyOf(id)),
		// Optional, and kept apart from the tables: the operator key, the sites, the ids that are gone for good.
		loadAdmin: given.loadAdmin?.bind(given),
		saveAdmin: given.saveAdmin?.bind(given),
		// Optional: the screens' sign-ins; without them a restart signs them out.
		loadSignIns: given.loadSignIns?.bind(given),
		saveSignIns: given.saveSignIns?.bind(given),
		setHeld: given.setHeld ? (/** @type {(id: string) => boolean} */ held) => given.setHeld(held) : undefined
	};
	/** Everyone's sign-ins, the operator's and the people's, in one file of the data folder (in memory without storage). */
	const signIns = createSignIns({ store: storage?.loadSignIns && storage.saveSignIns ? { load: storage.loadSignIns, save: storage.saveSignIns } : null });
	/** The bytes of a table's files: in storage, or in memory when there is no storage; null for a storage that cannot keep them. @type {{ put: (room: string, id: string, bytes: Buffer) => Promise<void>, get: (room: string, id: string) => Promise<Buffer|null>, drop: (room: string, id: string) => Promise<void> }|null} */
	const fileBytes = !storage
		? (() => {
				/** @type {Map<string, Buffer>} */
				const held = new Map();
				return {
					put: async (room, id, bytes) => void held.set(`${room}/${id}`, bytes),
					get: async (room, id) => held.get(`${room}/${id}`) ?? null,
					drop: async (room, id) => void held.delete(`${room}/${id}`)
				};
			})()
		: storage.saveFile && storage.loadFile && storage.removeFile
			? { put: storage.saveFile, get: storage.loadFile, drop: storage.removeFile }
			: null;
	/** Whether a sitting's record can be kept: always in memory, and by a storage that has the record calls. */
	const keepsRecords = !storage || !!(storage.appendRecord && storage.loadRecord && storage.removeRecord);
	const allowedOrigins = options.allowedOrigins;
	if (
		allowedOrigins !== undefined &&
		(!Array.isArray(allowedOrigins) || allowedOrigins.some((o) => typeof o !== 'string'))
	) {
		throw new TypeError('createPortalServer: allowedOrigins must be an array of origin strings');
	}
	if (options.whoMayOpen !== undefined && !['anyone', 'sites', 'people'].includes(options.whoMayOpen)) {
		throw new TypeError("createPortalServer: whoMayOpen must be 'anyone', 'sites' or 'people'");
	}
	// Section 8's defaults for a table opened without them: a sitting with no activity ends after 30 days, and a table the Portal
	// opened (not a site) is deleted after 30 days with no change. `null` turns each off.
	const autoEndDays = options.autoEndDays === undefined ? 30 : options.autoEndDays;
	const autoDeleteDays = options.autoDeleteDays === undefined ? 30 : options.autoDeleteDays;
	for (const days of [autoEndDays, autoDeleteDays]) {
		if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= MAX_AUTO_DAYS)) throw new TypeError('createPortalServer: autoEndDays and autoDeleteDays are whole days or null');
	}
	const authenticate = options.authenticate;
	if (authenticate !== undefined && typeof authenticate !== 'function') {
		throw new TypeError('createPortalServer: authenticate must be a function');
	}
	// A connection recovered by Socket.IO skips `io.use` unless `skipMiddlewares` is false, so it would
	// act without the hook having seen it. Socket.IO has no way to forget a stored session, so refuse
	// the combination here instead of closing such sockets later.
	if (authenticate && /** @type {any} */ (io)._opts?.connectionStateRecovery?.skipMiddlewares) {
		throw new Error(
			"createPortalServer: with authenticate, Socket.IO's connectionStateRecovery needs skipMiddlewares: false, because a recovered connection would skip the hook"
		);
	}

	const lim = resolveLimits(options.limits);

	// Engine.IO connections, counted when the handshake request arrives: before Socket.IO's connect, and
	// whatever the transport. An engine without `use` (or no engine yet) is left unbounded.
	const engine = /** @type {any} */ (io).engine;
	if (lim.connections !== Infinity && typeof engine?.use === 'function') {
		/** The address of each open connection's handshake request, until it closes. @type {Map<string, number>} */
		const connectionsByAddress = new Map();
		/** @type {WeakMap<object, string>} */
		const handshakeAddress = new WeakMap();
		// The same fields as a Socket.IO handshake, without the `auth` that does not exist yet.
		const addressOfRequest = (/** @type {any} */ req) =>
			addressOf(/** @type {any} */ ({ handshake: { headers: req.headers, address: req.socket?.remoteAddress, query: req._query } }));
		engine.use((/** @type {any} */ req, /** @type {any} */ _res, /** @type {(e?: Error) => void} */ next) => {
			// Requests of a connection that exists (polling, the upgrade) are not new.
			if (req._query?.sid) return next();
			const address = addressOfRequest(req);
			handshakeAddress.set(req, address);
			const perAddress = lim.connections * lim.addressShare;
			if (engine.clientsCount >= lim.connections || (connectionsByAddress.get(address) ?? 0) >= perAddress) {
				return next(new Error('Too many connections'));
			}
			next();
		});
		engine.on('connection', (/** @type {any} */ conn) => {
			const address = handshakeAddress.get(conn.request) ?? addressOfRequest(conn.request);
			connectionsByAddress.set(address, (connectionsByAddress.get(address) ?? 0) + 1);
			conn.once('close', () => {
				const left = (connectionsByAddress.get(address) ?? 1) - 1;
				if (left > 0) connectionsByAddress.set(address, left);
				else connectionsByAddress.delete(address);
			});
		});
	}
	// What the hub holds for a connection that does not read (see unreadBound.js). No engine: nothing to bound.
	boundUnread(/** @type {any} */ (io).engine, { unreadBytes: lim.unreadBytes, totalUnreadBytes: lim.totalUnreadBytes });

	/** @type {Map<string, SessionRecord>} */
	const sessions = new Map();
	// Rate-limit buckets per client address, for `createSession` and `joinSession`.
	/** @type {Map<string, Bucket>} */
	const createBuckets = new Map();
	/** @type {Map<string, Bucket>} */
	const joinBuckets = new Map();

	// Origin first, then the site's hook. Registered only when an option asks for it, so a hub
	// with neither option behaves exactly as before. The messages are short and say nothing about why.
	// What the hook said about each socket. Kept here, not on `socket.data`, which a site's own
	// middleware may write to.
	/** @type {WeakMap<object, { id: string, name: string, canCreate: boolean, person?: string }>} */
	const users = new WeakMap();
	/**
	 * Accounts on a standalone Portal (accounts/service.js): null until the data folder is read. A Portal whose people a site signs in
	 * (`authenticate`) has none of its own, and one with no data folder cannot keep any.
	 * @type {Awaited<ReturnType<typeof createAccounts>>|null}
	 */
	let accounts = null;
	const accountsFolder = authenticate ? undefined : /** @type {any} */ (given)?.directory;
	/**
	 * Whether a seat is held back from whoever has only its secret: it belongs to a site's user (with the hook) or to a person of this
	 * Portal (an id of `PERSON_ID`'s shape). Read from the seat alone, so a file of people that cannot be read gives nobody a bound seat
	 * back; a seat a site's user had is given back by its secret once the hook is gone, as before.
	 * @param {PlayerRecord} player
	 */
	const isBound = (player) => !!player.userId && (!!authenticate || PERSON_ID.test(player.userId));

	if (allowedOrigins || authenticate) {
		io.use(async (socket, next) => {
			try {
				const handshake = socket.handshake;
				const origin = handshake?.headers?.origin;
				// No Origin header: a same-origin GET, or a client that is not a browser. Accepted.
				// JSONP polling (`j` in the query) is not: a <script src> on any site sends a GET with no
				// Origin and can read the answer, so the rule above would let that site in.
				if (
					allowedOrigins &&
					((origin !== undefined && !allowedOrigins.includes(origin)) ||
						handshake.query?.j !== undefined)
				) {
					return next(new Error('Origin not allowed'));
				}
				if (authenticate) {
					const { headers, auth, query, address } = handshake;
					const result = /** @type {any} */ (await authenticate({ headers, auth, query, address }));
					// `{ guest: true }`: no user. The connection is handled as on a hub without the hook.
					if (result?.guest === true) return next();
					const name = cleanName(result?.name);
					const id = result?.id;
					const canCreate = result?.canCreate === undefined ? true : result.canCreate;
					if (
						!result ||
						typeof id !== 'string' ||
						id.length < 1 ||
						id.length > MAX_USER_ID_LENGTH ||
						!name ||
						typeof canCreate !== 'boolean'
					) {
						return next(new Error('Authentication failed'));
					}
					users.set(socket, { id, name, canCreate });
				}
				next();
			} catch {
				// Touch nothing about `e`: its text may carry a credential, and a hostile value can throw
				// when read, which would escape this middleware and take the process down.
				console.error('Portal connection check failed');
				next(new Error('Authentication failed'));
			}
		});
	}

	// A signed-in person's connection: the session cookie names them, as `authenticate` names a site's user. Their id, and the name
	// they have now, are what seats are bound by. A connection from another origin is a guest: the cookie is for this Portal's own page.
	if (typeof accountsFolder === 'string') {
		io.use(async (socket, next) => {
			try {
				const { headers } = socket.handshake;
				const token = readCookie(headers?.cookie, PERSON_COOKIE);
				if (!token) return next();
				const origin = headers.origin;
				if (origin !== undefined && (() => { try { return new URL(origin).host; } catch { return null; } })() !== headers.host) return next();
				await ready;
				const found = await accounts?.sessionOf(token);
				if (found) users.set(socket, { id: found.person.id, name: found.person.name, canCreate: true, person: found.key });
			} catch {
				console.error('Portal sign-in check failed');
			}
			next();
		});
	}

	/**
	 * The dice rules' label for a state, '' when the table has none or they misbehave.
	 * @param {SessionRecord} session
	 * @param {unknown} state
	 */
	function safeLabel(session, state) {
		try {
			const text = diceOf(session)?.label(structuredClone(state));
			return typeof text === 'string' && text.length <= MAX_RULESET_TEXT ? text : '';
		} catch {
			return '';
		}
	}

	/** @param {boolean} host */
	function limits(host) {
		const max = /** @type {any} */ (io.engine)?.opts?.maxHttpBufferSize ?? 1e6;
		const bytes = Math.max(0, max - 16384);
		return { maxCommandBytes: host ? bytes : Math.min(bytes, MAX_PLAYER_COMMAND_JSON) };
	}

	/** @param {PlayerRecord} p */
	function publicPlayer(p) {
		return {
			id: p.id,
			name: p.name,
			connected: p.connections > 0,
			tokenComponentId: p.host ? null : p.tokenComponentId
		};
	}

	/** @param {SessionRecord} session */
	function playersView(session) {
		return {
			host: publicPlayer(session.host),
			players: [...session.players.values()].filter((p) => !p.host).map(publicPlayer)
		};
	}

	/** Whether a private message or roll is for this seat; one with no list is for everyone. @param {{ id: string }} seat @param {{ to?: string[] }} thing */
	const isForSeat = (seat, thing) => !thing.to || thing.to.includes(seat.id);

	/**
	 * The time of a new message or roll: now, and later than any the table holds, so that each has a number of its own in the
	 * events feed (`eventsFor`) that counts nothing a reader was not shown. @param {SessionRecord} session
	 */
	const feedTime = (session) => Math.max(Date.now(), (session.chat.at(-1)?.at ?? 0) + 1, (session.diceRolls.at(-1)?.at ?? 0) + 1);

	/**
	 * `GET /rooms/{room}/events?after=n`: what was said and rolled at the table, oldest first, as this reader may see it, by the
	 * one rule the socket feed follows (`isForSeat`): a seat gets the public ones and the private ones it is in; the operator and a
	 * site, who hold no seat, the public ones. An event's `id` is its time in ms, unique at the table: a reader learns nothing
	 * from the numbers it is not sent. What the table holds is what a seat that joins is sent (the last 100 messages, 50 rolls).
	 * @param {SessionRecord} session @param {PlayerRecord|undefined} seat @param {unknown} after
	 */
	function eventsFor(session, seat, after = 0) {
		const from = typeof after === 'string' && /^\d{1,16}$/.test(after) ? Number(after) : after;
		if (!Number.isSafeInteger(from) || /** @type {number} */ (from) < 0) return fail(400, 'after is a whole number.');
		const shown = (/** @type {{ to?: string[], at: number }} */ e) => (seat ? isForSeat(seat, e) : !e.to) && e.at > /** @type {number} */ (from);
		const head = (/** @type {ChatMessage|DiceRoll} */ e, /** @type {string} */ type) => ({ id: e.at, at: new Date(e.at).toISOString(), type, seat: e.playerId, name: e.playerName });
		const events = [
			...session.chat.filter(shown).map((m) => ({ ...head(m, 'chat'), data: { text: m.text, ...(m.to ? { to: m.to } : {}) } })),
			...session.diceRolls.filter(shown).map((r) => {
				const { sessionId: _s, playerId: _p, playerName: _n, at: _a, diceTheme: _d, ...data } = r;
				return { ...head(r, 'roll'), data };
			})
		].sort((a, b) => a.id - b.id);
		return { ok: true, room: session.sessionId, events };
	}

	/**
	 * What a feed keeps: exactly what some seat's last `max` would show it. A public entry is kept while it
	 * is among the last `max` public ones (a seat that joins later sees those); a private one while it is
	 * among the last `max` its sender or a recipient at the table may see. So private talk never takes the
	 * place of what another seat would see, and nobody can count it from what they are sent.
	 * @template {{ to?: string[] }} T
	 * @param {T[]} feed - oldest first
	 * @param {number} max
	 * @param {Map<string, PlayerRecord>} seats
	 * @returns {T[]}
	 */
	function trimFeed(feed, max, seats) {
		let publicNewer = 0;
		/** @type {Map<string, number>} */
		const privateNewer = new Map();
		const kept = [];
		for (let i = feed.length - 1; i >= 0; i--) {
			const entry = feed[i];
			if (!entry.to) {
				if (publicNewer < max) kept.push(entry);
				publicNewer += 1;
				continue;
			}
			if (entry.to.some((id) => seats.has(id) && publicNewer + (privateNewer.get(id) ?? 0) < max)) kept.push(entry);
			for (const id of entry.to) privateNewer.set(id, (privateNewer.get(id) ?? 0) + 1);
		}
		return kept.reverse();
	}

	/**
	 * Who reads, for `itemFor` and `targetFor`: a seat, as the person its ticket named (null without one).
	 * @param {PlayerRecord} seat
	 * @param {string|null} [person]
	 */
	const viewer = (seat, person = null) => ({ id: seat.id, host: seat.host, incarnation: seat.incarnation, person: person ?? null });

	/**
	 * What a seat is sent of the table's state: its history is what it was shown, nothing more.
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} seat
	 * @param {string|null} [person] - the person the seat's ticket named
	 */
	function sessionState(session, seat, person = null) {
		return {
			sessionId: session.sessionId,
			sitting: session.sittingId,
			generation: session.generationId,
			paused: session.paused,
			name: session.name,
			...playersView(session),
			diceRolls: session.diceRolls.filter((r) => isForSeat(seat, r)).slice(-MAX_DICE_ROLLS),
			chat: session.chat.filter((m) => isForSeat(seat, m)).slice(-MAX_CHAT_MESSAGES),
			items: [...session.items.values()].map((item) => itemFor(seat, item)).filter((item) => item !== null),
			targets: [...session.targets.values()].map((target) => targetFor(viewer(seat, person), target)).filter((target) => target !== null),
			ruleset: ruleSetFor(ruleSetOf(session)),
			fog: session.fog.map((entry) => entry.op)
		};
	}

	/**
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 * @param {boolean} rejoined
	 * @param {string} [secret] - only when the seat was just made
	 * @param {string|null} [person] - the person the seat's ticket named
	 */
	function joinPayload(session, player, rejoined, secret, person = null) {
		return {
			...sessionState(session, player, person),
			epoch: session.epoch,
			now: Date.now(),
			player: {
				id: player.id,
				name: player.name,
				host: player.host,
				tokenComponentId: player.tokenComponentId,
				...(diceOf(session) ? { diceNext: safeLabel(session, player.diceState) } : {})
			},
			...(secret ? { secret } : {}),
			rejoined,
			limits: limits(player.host),
			...(player.host && wantsSnapshot(session) ? { snapshotWanted: true } : {})
		};
	}

	/**
	 * A session wants the host to send a snapshot while it holds more retained commands than `compactAfterCommands`,
	 * or after a command was refused because something it counts toward is full (`wantCompaction`).
	 * @param {SessionRecord} session
	 */
	function wantsSnapshot(session) {
		return session.wanted || session.commands.length > compactAfterCommands;
	}

	/**
	 * A command that cost `cost` was refused because something is full: each of `sessions` that counts toward it
	 * and holds retained commands that cost at least as much wants a snapshot, and its host is told. Less retained
	 * than the command's own cost, a compaction could not make room for it.
	 * @param {Iterable<SessionRecord>} sessions
	 * @param {number} cost
	 */
	function wantCompaction(sessions, cost) {
		for (const s of sessions) {
			if (wantsSnapshot(s)) continue;
			let retained = 0;
			for (const c of s.commandCosts) retained += c;
			if (retained < cost) continue;
			s.wanted = true;
			tellHostSnapshotWanted(s);
		}
	}

	/**
	 * @param {SessionRecord} session
	 * @param {import('socket.io').Socket} [except] - a socket that is told some other way
	 */
	function tellHostSnapshotWanted(session, except) {
		for (const s of socketsInRoom(session.sessionId)) {
			if (s !== except && s.data.playerId === session.host.id) s.emit('snapshotWanted', { sessionId: session.sessionId });
		}
	}

	/** @param {SessionRecord} session */
	function broadcastPlayers(session) {
		io.to(session.sessionId).emit('playersUpdated', {
			sessionId: session.sessionId,
			...playersView(session)
		});
	}

	/**
	 * Send an event to the sockets of the seats `wanted` picks, and to no one else.
	 * @param {SessionRecord} session
	 * @param {string} event
	 * @param {unknown} payload
	 * @param {(seat: PlayerRecord) => boolean} wanted
	 */
	function sendWhere(session, event, payload, wanted) {
		for (const s of socketsInRoom(session.sessionId)) {
			const seat = session.players.get(s.data.playerId);
			if (seat && wanted(seat)) s.emit(event, payload);
		}
	}

	/**
	 * Tell each seat what an item change is to it, through `itemFor` alone: the item as it now stands
	 * for a seat whose view of it changed, its removal for a seat that saw it and may not now, nothing for
	 * the rest (a seat whose view is as it was is not told that something it cannot see changed).
	 * @param {SessionRecord} session
	 * @param {Item|null} before
	 * @param {Item|null} after
	 */
	function tellItem(session, before, after) {
		tellView(session, itemFor, 'itemChanged', 'itemRemoved', before, after);
	}

	/**
	 * Tell each seat what a participation change is to it, as `tellItem` does: through `targetFor` alone. A seat
	 * that loses the copy and the totals (the audience narrowed, the participation left) is sent the smaller view.
	 * @param {SessionRecord} session
	 * @param {Target|null} before
	 * @param {Target|null} after
	 */
	function tellTarget(session, before, after) {
		tellView(session, targetFor, 'targetChanged', 'targetRemoved', before, after);
	}

	/**
	 * @param {SessionRecord} session
	 * @param {(seat: PlayerRecord, thing: any) => any} view - what a seat is sent of a thing, or null
	 * @param {string} changed
	 * @param {string} removed
	 * @param {any} before
	 * @param {any} after
	 */
	function tellView(session, view, changed, removed, before, after) {
		for (const s of socketsInRoom(session.sessionId)) {
			const seat = session.players.get(s.data.playerId);
			if (!seat) continue;
			const who = viewer(seat, s.data.person);
			const now = view(who, after);
			const then = view(who, before);
			if (now && JSON.stringify(now) !== JSON.stringify(then)) s.emit(changed, now);
			else if (!now && then) s.emit(removed, { id: then.id });
		}
	}

	/**
	 * The recipients of a private message or roll: the sender and the seats named. `undefined` when it is public.
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} sender
	 * @param {unknown} value
	 * @returns {string[]|undefined|{ error: string }}
	 */
	function recipientsOf(session, sender, value) {
		if (value === undefined || value === null) return undefined;
		const named = /** @type {string[]} */ (value);
		if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PLAYERS || named.some((id) => typeof id !== 'string' || !session.players.has(id))) {
			return { error: 'Those are not seats at this table.' };
		}
		const to = [...new Set([sender.id, ...named])];
		// A guest is a seat with no site user; the setting turns private messages and rolls off for them.
		if (!session.privateForGuests && to.some((id) => !session.players.get(id)?.userId)) {
			return { error: 'Private messages and rolls are off for guests.' };
		}
		return to;
	}

	/** @param {SessionRecord} session */
	function hasBoundSockets(session) {
		for (const p of session.players.values()) if (p.connections > 0) return true;
		return false;
	}

	/** @param {SessionRecord} session */
	function cancelEmptyTimer(session) {
		if (session.emptyTimer) clearTimeout(session.emptyTimer);
		session.emptyTimer = null;
	}

	/** @param {SessionRecord} session */
	function startEmptyTimerIfNeeded(session) {
		// Without storage a table the API opened has nowhere to come back from: it stays until it is deleted.
		if (session.emptyTimer || hasBoundSockets(session) || (session.api && !storage)) return;
		session.emptyTimer = setTimeout(() => {
			session.emptyTimer = null;
			if (sessions.get(session.sessionId) !== session) return;
			// With storage the session is only unloaded, and only once everything it has is stored.
			const w = writers.get(session.sessionId);
			if (w && (w.running || w.busy || w.meta || w.snapshot)) {
				persist(session);
				startEmptyTimerIfNeeded(session);
				return;
			}
			sessions.delete(session.sessionId);
			writers.delete(session.sessionId);
		}, emptySessionTtlMs);
		session.emptyTimer.unref();
	}

	/**
	 * Sockets currently in a session's room.
	 * @param {string} sessionId
	 */
	function socketsInRoom(sessionId) {
		const ids = io.sockets.adapter.rooms.get(sessionId);
		if (!ids) return [];
		return [...ids].map((id) => io.sockets.sockets.get(id)).filter((s) => s !== undefined);
	}

	/** @param {import('socket.io').Socket} socket */
	function unbind(socket) {
		const sessionId = socket.data.sessionId;
		if (sessionId) socket.leave(sessionId);
		delete socket.data.sessionId;
		delete socket.data.playerId;
		delete socket.data.incarnation;
		delete socket.data.person;
		delete socket.data.ticket;
	}

	/**
	 * Bind a socket to a player record. The only place that sets who a socket is.
	 * @param {import('socket.io').Socket} socket
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 */
	function bind(socket, session, player) {
		socket.data.sessionId = session.sessionId;
		socket.data.playerId = player.id;
		socket.data.incarnation = player.incarnation;
		const user = users.get(socket);
		// The seat follows the name the site has for the user now.
		if (user && player.userId === user.id && player.name !== user.name) {
			player.name = user.name;
			persistMeta(session);
		}
		player.connections += 1;
		cancelEmptyTimer(session);
		socket.join(session.sessionId);
	}

	/**
	 * @param {SessionRecord} session
	 * @param {() => void} [done] - called once the end is stored
	 */
	function destroySession(session, done) {
		cancelEmptyTimer(session);
		session.sittingEnded = true;
		sessions.delete(session.sessionId);
		// The table, and the host, are told once the end is stored: a restart before that finds the sitting still going.
		persistRemoval(session, () => {
			io.to(session.sessionId).emit('sessionEnded', { sessionId: session.sessionId });
			for (const s of socketsInRoom(session.sessionId)) unbind(s);
			done?.();
		});
	}

	/**
	 * Disconnect a socket from its seat at once, telling it why (`event`). Its seat counts one connection fewer.
	 * @param {SessionRecord} session
	 * @param {import('socket.io').Socket} s
	 * @param {string} event
	 */
	function dropSocket(session, s, event) {
		const player = session.players.get(s.data.playerId);
		s.emit(event, { sessionId: session.sessionId });
		unbind(s);
		if (player) player.connections = Math.max(0, player.connections - 1);
		s.disconnect(true);
	}

	/**
	 * A ticket is checked when it is presented. What makes it no longer good closes the door behind it too: the sockets it
	 * let in (of one site, or of any) are disconnected, and come back with a fresh ticket.
	 * @param {SessionRecord} session
	 * @param {string} [site]
	 */
	function dropTicketSockets(session, site) {
		let dropped = false;
		for (const s of socketsInRoom(session.sessionId)) {
			if (!s.data.ticket || (site !== undefined && s.data.ticket !== site)) continue;
			dropSocket(session, s, 'ticketEnded');
			dropped = true;
		}
		if (!dropped) return;
		broadcastPlayers(session);
		startEmptyTimerIfNeeded(session);
	}

	/**
	 * The session and player a socket is bound to, or null.
	 * @param {import('socket.io').Socket} socket
	 */
	function context(socket) {
		const sessionId = socket.data.sessionId;
		if (typeof sessionId !== 'string') return null;
		const session = sessions.get(sessionId);
		const player = session?.players.get(socket.data.playerId);
		// A seat taken away and added again is another incarnation: a socket of the old one is nobody.
		if (!session || !player || player.incarnation !== socket.data.incarnation) {
			unbind(socket);
			return null;
		}
		return { session, player };
	}

	function newSessionId() {
		for (;;) {
			const id = randomBytes(12).toString('base64url');
			if (!sessions.has(id)) return id;
		}
	}

	const newSecret = () => randomBytes(24).toString('base64url');
	/** An opaque id: a sitting's, a generation's. */
	const newOpaqueId = () => randomBytes(12).toString('base64url');

	/**
	 * @param {string} name
	 * @param {boolean} host
	 * @param {string|null} userId
	 * @param {string} secret - given to the client once; only its hash is kept
	 * @param {{ id?: string, incarnation?: number }} [seat] - an id and incarnation chosen by the API
	 * @returns {PlayerRecord}
	 */
	function newPlayer(name, host, userId, secret, seat = {}) {
		return {
			id: seat.id ?? randomUUID(),
			incarnation: seat.incarnation ?? 1,
			name,
			host,
			secretHash: hashSecret(secret),
			userId,
			tokenComponentId: null,
			diceState: '',
			connections: 0,
			sequences: new Map()
		};
	}

	/**
	 * @param {unknown} fn
	 * @param {unknown} value
	 */
	function reply(fn, value) {
		if (typeof fn !== 'function') return;
		try {
			fn(value);
		} catch (e) {
			console.error('Portal ack failed', e);
		}
	}

	/**
	 * Use one of a seat's tokens for `name`. The buckets live on the seat, so a new socket does not refill them.
	 * @param {PlayerRecord} player
	 * @param {string} name
	 * @param {Rule|null} rule
	 * @returns {number} 0 when allowed, else the milliseconds to wait
	 */
	function seatWait(player, name, rule) {
		return rule ? takeToken((player.buckets ??= new Map()), name, rule) : 0;
	}

	/**
	 * The client address of a connection, as `limits.address` says; a throw falls back to the connection's own.
	 * @param {import('socket.io').Socket} socket
	 */
	function addressOf(socket) {
		try {
			return String(lim.address(socket.handshake));
		} catch {
			return String(socket.handshake?.address);
		}
	}

	/**
	 * @param {Map<string, Bucket>} buckets
	 * @param {Rule|null} rule
	 * @param {string} address
	 * @returns {number} 0 when allowed, else the milliseconds to wait
	 */
	function addressWait(buckets, rule, address) {
		if (!rule) return 0;
		forgetFull(buckets, rule);
		return takeToken(buckets, address, rule);
	}

	/** What a session counts for in the total: its log, and how far an upload under way would take it above that. @param {SessionRecord} s */
	const logCost = (s) => s.logBytes + (s.upload ? Math.max(0, s.upload.cost - s.logBytes) : 0);

	/**
	 * Whether `extra` more bytes in `session` would take every session's log, or those of the address that
	 * created it, past the total (`'total'`) or the address's share of it (`'address'`).
	 * @param {SessionRecord} session
	 * @param {number} extra
	 * @returns {'total'|'address'|null}
	 */
	function overTotal(session, extra) {
		if (lim.totalLogBytes === Infinity) return null;
		let total = extra;
		let mine = extra;
		for (const s of sessions.values()) {
			total += logCost(s);
			if (session.address !== undefined && s.address === session.address) mine += logCost(s);
		}
		if (total > lim.totalLogBytes) return 'total';
		return session.address !== undefined && mine > lim.totalLogBytes * lim.addressShare ? 'address' : null;
	}

	/** @param {string} address */
	function sessionsOf(address) {
		let n = 0;
		for (const s of sessions.values()) if (s.address === address) n += 1;
		return n;
	}

	/**
	 * How much of the retained log a seat's commands take; counted when first needed, and again after a compaction.
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 */
	function shareOf(session, player) {
		if (!player.share) {
			let count = 0;
			let cost = 0;
			for (let i = 0; i < session.commands.length; i++) {
				if (session.commands[i].playerId === player.id) {
					count += 1;
					cost += session.commandCosts[i];
				}
			}
			player.share = { count, cost };
		}
		return player.share;
	}

	/**
	 * The seat a site user has in a session, if any.
	 * @param {SessionRecord} session
	 * @param {string} userId
	 */
	function seatOf(session, userId) {
		for (const p of session.players.values()) if (p.userId === userId) return p;
		return undefined;
	}

	/** Sockets whose handshake rejoin is waiting for a load; the ones among them whose user pressed Leave meanwhile. @type {WeakSet<object>} */
	const rejoining = new WeakSet();
	/** @type {WeakSet<object>} */
	const leftWhileLoading = new WeakSet();

	/**
	 * Leaves pressed by a page that was not in the session (the load failed, or had not ended), kept until
	 * the session is next loaded: who left, and what they can show for the seat.
	 * @type {Map<string, { playerId?: string, secret?: string, userId?: string }[]>}
	 */
	const pendingLeaves = new Map();

	/**
	 * A leave from a socket that is in no session: it is applied to the seat its handshake names when the
	 * session is there and the credentials check out, else when it is next loaded.
	 * @param {import('socket.io').Socket} socket
	 */
	function leaveLater(socket) {
		const auth = socket.handshake?.auth;
		if (!isPlainObject(auth) || typeof auth.sessionId !== 'string' || !SESSION_ID_PATTERN.test(auth.sessionId)) return;
		const intent = { playerId: auth.playerId, secret: auth.secret, userId: users.get(socket)?.id };
		const live = sessions.get(auth.sessionId);
		if (live) return applyLeave(live, intent);
		// With no storage no load will come to apply it.
		if (!storage || ended.has(auth.sessionId)) return;
		const list = pendingLeaves.get(auth.sessionId) ?? [];
		if (list.length < MAX_PLAYERS) list.push(intent);
		pendingLeaves.set(auth.sessionId, list);
		// Few and short-lived, but not unbounded: the oldest session's go first.
		if (pendingLeaves.size > 500) pendingLeaves.delete(pendingLeaves.keys().next().value);
	}

	/**
	 * @param {SessionRecord} session
	 * @param {{ playerId?: string, secret?: string, userId?: string }} intent
	 */
	function applyLeave(session, intent) {
		const mine = intent.userId ? seatOf(session, intent.userId) : undefined;
		// With the hook a user has only their own seat; a signed-in person with none here may leave a guest seat they hold the secret of.
		const held = !mine && !(intent.userId && authenticate) && typeof intent.playerId === 'string' ? session.players.get(intent.playerId) : undefined;
		if (mine) leave(null, session, mine, true);
		else if (held && !isBound(held) && secretMatches(intent.secret, held.secretHash)) leave(null, session, held, false);
	}

	/**
	 * A seat is left: a player's goes for good (with a hook it stays), the host's ends the session.
	 * @param {import('socket.io').Socket|null} socket - null: a leave told to the hub by a socket that is gone
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 * @param {boolean} [keepSeat] - with a hook the seat stays
	 * @param {() => void} [done] - called once the end is stored, or what is pending for the session has been tried
	 */
	function leave(socket, session, player, keepSeat = !!socket && !!player.userId && users.get(socket)?.id === player.userId, done) {
		// A table the API opened is the site's: its seats are the site's to add and take away, and it ends when the site deletes it.
		if (player.host && !session.api) return destroySession(session, done);

		// With a hook the seat stays, so the user finds it again; without one it is gone for good.
		if (!keepSeat && !session.api) {
			session.epochs.set(player.id, player.incarnation);
			session.players.delete(player.id);
			persistMeta(session);
		}
		for (const s of socketsInRoom(session.sessionId)) {
			if (s.data.playerId !== player.id) continue;
			// Other tabs of the leaver must not sit on a dead canvas.
			if (s !== socket) s.emit('rejoinFailed', { sessionId: session.sessionId });
			unbind(s);
		}
		player.connections = 0;
		broadcastPlayers(session);
		startEmptyTimerIfNeeded(session);
		const w = writers.get(session.sessionId);
		if (done) w ? w.tail.then(done) : done();
	}

	/** @param {import('socket.io').Socket} socket */
	function tryRejoin(socket) {
		const auth = socket.handshake?.auth;
		if (isPlainObject(auth) && typeof auth.ticket === 'string') return tryTicket(socket, auth.ticket);
		if (!isPlainObject(auth) || typeof auth.sessionId !== 'string' || auth.sessionId === '') return;
		rejoining.add(socket);
		whenLoaded(socket, auth.sessionId, (session) => {
			rejoining.delete(socket);
			// A Leave pressed meanwhile was kept (`leaveLater`) and is applied with the load: nothing is sent.
			if (leftWhileLoading.delete(socket)) return;
			if (socket.data.sessionId) return;
			const user = users.get(socket);
			// With a hook the seat belongs to the user; playerId and secret are not looked at. A signed-in person comes back to the seat bound
			// to them, or, with none here, to a guest seat by its secret as a guest does: coming back binds nothing (only `account.claim` does).
			const mine = session && user ? seatOf(session, user.id) : undefined;
			const player = mine ?? (session && (!user || user.person) && typeof auth.playerId === 'string' ? session.players.get(auth.playerId) : undefined);
			if (!session || !player || (!mine && (isBound(player) || (session.api && !session.invites) || !secretMatches(auth.secret, player.secretHash)))) {
				socket.emit('rejoinFailed', session ? { sessionId: auth.sessionId } : { sessionId: auth.sessionId, gone: true });
				return;
			}
			bind(socket, session, player);
			socket.emit('sessionJoined', joinPayload(session, player, true));
			socket.to(session.sessionId).emit('playersUpdated', {
				sessionId: session.sessionId,
				...playersView(session)
			});
		}, true);
	}

	/**
	 * A seat ticket takes its seat: checked as `ticketSeat` says, and the seat then follows the name on the ticket.
	 * @param {import('socket.io').Socket} socket
	 * @param {string} token
	 */
	function tryTicket(socket, token) {
		const sessionId = socket.handshake?.auth?.sessionId;
		const refuse = () => socket.emit('rejoinFailed', { sessionId: typeof sessionId === 'string' ? sessionId : null });
		rejoining.add(socket);
		ticketSeat(token).then(
			(found) => {
				rejoining.delete(socket);
				if (leftWhileLoading.delete(socket) || !socket.connected || socket.data.sessionId) return;
				// Checked again now: the seat or the sitting may have changed while the ticket was looked at.
				if (!found || !ticketHolds(found.session, found.player, found.claims)) return refuse();
				const { session, player, claims } = found;
				bind(socket, session, player);
				socket.data.person = claims.person;
				socket.data.ticket = claims.site;
				if (player.name !== claims.name) {
					player.name = claims.name;
					persistMeta(session);
				}
				socket.emit('sessionJoined', joinPayload(session, player, true, undefined, claims.person));
				socket.to(session.sessionId).emit('playersUpdated', { sessionId: session.sessionId, ...playersView(session) });
			},
			(e) => {
				console.error('Portal could not check a ticket', e);
				rejoining.delete(socket);
				if (socket.connected) socket.emit('rejoinUnavailable', { sessionId: typeof sessionId === 'string' ? sessionId : null, message: 'This portal could not be loaded right now. Try again in a moment.' });
			}
		);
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
	function interpret(session, player, data) {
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
	 * Apply what `interpret` said about an accepted command. Playing and loading from storage both call this.
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 * @param {Extract<ReturnType<typeof interpret>, { ok: true }>} judged
	 */
	function applyAccepted(session, player, { effects, verdict }) {
		if (!verdict) return trackHostEffects(session, effects);
		for (const [id, state] of verdict.changes) {
			const prior = session.elements.get(id);
			session.elements.set(id, { owner: prior?.owner ?? state.owner, live: state.live });
		}
		player.tokenComponentId = verdict.tokenComponentId;
	}

	/**
	 * Every non-host's token id, as one comparable string.
	 * @param {SessionRecord} session
	 */
	function tokenKey(session) {
		return JSON.stringify([...session.players.values()].map((p) => (p.host ? null : p.tokenComponentId)));
	}

	// ---- Storage. Everything below is inert without the `storage` option. ----

	/**
	 * What still has to reach storage for a session. Every write of a session goes through its `tail`, one
	 * at a time and in the order asked (`inOrder`). A change a client is told about is written there before
	 * anyone is told (`store`). Background state (a snapshot, a seat's new name) is only marked, and the
	 * loop `drain` takes the latest when its turn comes. A failed call stops the loop and keeps what is
	 * pending; the next change retries.
	 * A session has one writer from the moment it is in memory until it is unloaded or ended.
	 * @typedef {{ session: SessionRecord, meta: boolean, snapshot: Record<string, any>|null, removed: boolean, failed: boolean, running: boolean, tail: Promise<void>, busy: number, afterRemoval: (() => void)|null }} Writer
	 */
	/** @type {Map<string, Writer>} */
	const writers = new Map();
	/** @type {Map<string, Promise<void>>} For a hub without storage: the task each session still waits on (`inOrder`). */
	const unstored = new Map();
	/** Ended sessions whose removal from storage is not done yet: no such session meanwhile. @type {Set<string>} */
	const ended = new Set();

	/** Start writing for a session the hub has just made or loaded. @param {SessionRecord} session */
	function trackWriter(session) {
		if (!storage) return;
		writers.set(session.sessionId, {
			session,
			meta: false,
			snapshot: null,
			removed: false,
			failed: false,
			running: false,
			tail: Promise.resolve(),
			busy: 0,
			afterRemoval: null
		});
	}

	/**
	 * What is stored apart from the canvas.
	 * @param {SessionRecord} session
	 * @param {{ sittingId?: string, sittingEnded?: boolean, name?: string, invites?: boolean, autoEndDays?: number|null, autoDeleteDays?: number|null, privateForGuests?: boolean, targets?: Map<string, Target>, epochs?: Map<string, number>, generationId?: string, paused?: boolean, players?: PlayerRecord[], diceRolls?: DiceRoll[], chat?: ChatMessage[], chatId?: number, fog?: { op: Record<string, any> }[], items?: Map<string, Item>, itemsGone?: Set<string>, itemOps?: SessionRecord['itemOps'], seq?: number, records?: SessionRecord['records'], ruleset?: SessionRecord['ruleset'], ruleSetName?: string|null, files?: SessionRecord['files'], closed?: SessionRecord['closed'] }} [change] - a change not made yet: what is written is the session as it will be
	 */
	function metaOf(session, change = {}) {
		return {
			name: change.name ?? session.name,
			hostId: session.host.id,
			sittingId: change.sittingId ?? session.sittingId,
			sittingEnded: change.sittingEnded ?? session.sittingEnded,
			generation: change.generationId ?? session.generationId,
			paused: change.paused ?? session.paused,
			api: session.api,
			owner: session.owner,
			invites: change.invites ?? session.invites,
			autoEndDays: change.autoEndDays === undefined ? session.autoEndDays : change.autoEndDays,
			autoDeleteDays: change.autoDeleteDays === undefined ? session.autoDeleteDays : change.autoDeleteDays,
			privateForGuests: change.privateForGuests ?? session.privateForGuests,
			// Whatever is stored of a table is activity: a write, a message, a roll, a seat leaving (section 8's sweeps read it).
			activeAt: (session.activeAt = Date.now()),
			targets: [...(change.targets ?? session.targets).values()],
			epochs: [...(change.epochs ?? session.epochs)],
			players: (change.players ?? [...session.players.values()]).map((p) => ({
				id: p.id,
				incarnation: p.incarnation,
				name: p.name,
				host: p.host,
				secretHash: p.secretHash,
				userId: p.userId,
				diceState: p.diceState
			})),
			diceRolls: change.diceRolls ?? session.diceRolls,
			chat: change.chat ?? session.chat,
			chatId: change.chatId ?? session.chatId,
			items: [...(change.items ?? session.items).values()],
			itemsGone: [...(change.itemsGone ?? session.itemsGone)],
			itemOps: [...(change.itemOps ?? session.itemOps)],
			seq: change.seq ?? session.seq,
			records: [...(change.records ?? session.records)].map(([sitting, rec]) => [sitting, kept(rec)]),
			ruleset: change.ruleset === undefined ? session.ruleset : change.ruleset,
			ruleSetName: change.ruleSetName === undefined ? session.ruleSetName : change.ruleSetName,
			files: [...(change.files ?? session.files)],
			closed: change.closed ?? session.closed,
			fog: (change.fog ?? session.fog).map((entry) => entry.op)
		};
	}

	/**
	 * Run `task` after everything the session has queued to write, one task at a time. With no storage, at once unless a task before it still waits.
	 * A task that returns a promise is waited for.
	 * @param {SessionRecord} session
	 * @param {() => unknown} task
	 * @param {PlayerRecord} [seat] - counted in `seat.waiting` until the task is done
	 */
	function inOrder(session, task, seat) {
		const w = writers.get(session.sessionId);
		if (!w) {
			// No storage: a task runs at once, but not while an earlier one still waits (a decision that awaits, a file's
			// bytes being kept), so two writes never decide against the same table.
			const id = session.sessionId;
			const earlier = unstored.get(id);
			const out = earlier ? earlier.then(task) : task();
			if (!earlier && !(out instanceof Promise)) return;
			const settled = Promise.resolve(out)
				.catch((e) => console.error('Portal handler failed', e))
				.finally(() => {
					if (unstored.get(id) === settled) unstored.delete(id);
				});
			unstored.set(id, settled);
			return;
		}
		w.busy += 1;
		if (seat) seat.waiting = (seat.waiting ?? 0) + 1;
		w.tail = w.tail
			.then(task)
			.catch((e) => console.error('Portal handler failed', e))
			.finally(() => {
				w.busy -= 1;
				if (seat) seat.waiting = /** @type {number} */ (seat.waiting) - 1;
			});
	}

	/** True when the seat has as much waiting for the session's writes as it may. @param {PlayerRecord} seat */
	const queueFull = (seat) => (seat.waiting ?? 0) >= MAX_WAITING_PER_SEAT;
	const QUEUE_FULL = 'Too many changes are waiting to be saved. Try again in a moment.';

	/**
	 * Store a change, and only when that has completed run `then` (tell the sender, tell the table).
	 * When the write fails run `failed`: the change is not made. With no storage `then` runs at once.
	 * Call it inside `inOrder`, which waits for the promise it returns.
	 * @param {SessionRecord} session
	 * @param {() => Promise<void>|void} write
	 * @param {() => void} then
	 * @param {() => void} failed
	 */
	function store(session, write, then, failed) {
		if (!writers.has(session.sessionId)) return void then();
		return Promise.resolve()
			.then(write)
			.then(then, (e) => {
				console.error('Portal storage failed; the change was not made', e);
				failed();
			});
	}

	/** @param {Writer} w */
	async function drain(w) {
		const { session } = w;
		const id = session.sessionId;
		try {
			for (;;) {
				if (w.removed) {
					await storage?.remove(id);
					writers.delete(id);
					ended.delete(id);
					w.afterRemoval?.();
					return;
				}
				// The metadata first: a stored snapshot names seats, which the stored metadata must have.
				if (w.meta) {
					w.meta = false;
					try {
						await storage?.saveMeta(id, metaOf(session));
					} catch (e) {
						w.meta = true;
						throw e;
					}
				} else if (w.snapshot) {
					const snapshot = w.snapshot;
					await storage?.saveSnapshot(id, snapshot);
					if (w.snapshot === snapshot) w.snapshot = null;
				} else break;
			}
			w.failed = false;
		} catch (e) {
			if (!w.failed) console.error('Portal storage failed; the session carries on in memory', e);
			w.failed = true;
			if (w.removed) setTimeout(() => persist(session), REMOVE_RETRY_MS).unref();
		}
	}

	/** Write what is pending, in the background, in its turn. @param {SessionRecord} session */
	function persist(session) {
		const w = writers.get(session.sessionId);
		if (!w || w.running) return;
		w.running = true;
		inOrder(session, () =>
			drain(w).finally(() => {
				w.running = false;
			})
		);
	}

	/** The metadata changed. @param {SessionRecord} session */
	function persistMeta(session) {
		const w = writers.get(session.sessionId);
		if (w) w.meta = true;
		persist(session);
	}

	/**
	 * Forget the session in storage too, and from now on answer "no such session" for its id.
	 * @param {SessionRecord} session
	 * @param {() => void} [afterRemoval] - runs once the removal is stored (tell the table the sitting has ended)
	 */
	function persistRemoval(session, afterRemoval) {
		const w = writers.get(session.sessionId);
		if (!w) return afterRemoval?.();
		w.removed = true;
		w.afterRemoval = afterRemoval ?? null;
		ended.add(session.sessionId);
		persist(session);
	}

	/**
	 * A snapshot has just been installed: store it with the ownership as it stands now, and the
	 * retained commands that ownership reflects, so one call holds a map and everything it is made of.
	 * @param {SessionRecord} session
	 */
	function persistSnapshot(session) {
		const w = writers.get(session.sessionId);
		if (!w || !session.snapshot) return;
		/** @type {Record<string, string>} */
		const tokens = {};
		for (const p of session.players.values()) if (p.tokenComponentId !== null) tokens[p.id] = p.tokenComponentId;
		w.snapshot = {
			uptoId: session.snapshot.uptoId,
			elements: session.snapshot.elements,
			owners: [...session.elements].map(([id, e]) => [id, e.owner, e.live]),
			ownersUptoId: session.lastId,
			tokens,
			commands: [...session.commands],
			// What each seat's client ids last asked: the commands that said so may be gone from the log.
			sequences: [...session.players.values()].flatMap((p) =>
				[...p.sequences].map(([clientId, seen]) => [p.id, clientId, seen.lastSeq, seen.lastAnswer, seen.lastCommandId, seen.digest])
			)
		};
		persist(session);
	}

	/** Resolves when everything pending has been written, or has failed. */
	async function flush() {
		await Promise.all([...writers.values()].map((w) => w.tail));
	}

	/**
	 * Build a session from what storage holds. Its derived numbers are worked out again here, and the
	 * commands after the stored ownership go through `interpret` and `applyAccepted`, as during play.
	 * @param {string} sessionId
	 * @param {{ meta: Record<string, any>, snapshot?: Record<string, any>|null, commands?: Command[], record?: string|string[]|null }} stored
	 *   `record`: the current sitting's operations, as storage holds them (or as lines, from an import)
	 * @returns {SessionRecord}
	 */
	function restore(sessionId, { meta, snapshot: snap = null, commands = [], record = null }) {
		const tokens = snap?.tokens ?? {};
		/** @type {Map<string, PlayerRecord>} */
		const players = new Map();
		for (const p of meta.players) {
			players.set(p.id, {
				id: p.id,
				incarnation: p.incarnation ?? 1,
				name: p.name,
				host: p.host === true,
				secretHash: p.secretHash,
				userId: p.userId ?? null,
				tokenComponentId: tokens[p.id] ?? null,
				diceState: p.diceState ?? '',
				connections: 0,
				sequences: new Map()
			});
		}
		const host = players.get(meta.hostId);
		if (!host) throw new Error('The stored session has no host');
		const fog = meta.fog.map((/** @type {Record<string, any>} */ op) => {
			const size = JSON.stringify(op).length;
			return { op, size };
		});
		/** @type {SessionRecord} */
		const session = {
			sessionId,
			// A session stored before sittings had no id: it gets one now (`load` stores it).
			sittingId: typeof meta.sittingId === 'string' ? meta.sittingId : newOpaqueId(),
			generationId: typeof meta.generation === 'string' ? meta.generation : newOpaqueId(),
			paused: meta.paused === true,
			sittingEnded: meta.sittingEnded === true,
			api: meta.api === true,
			owner: typeof meta.owner === 'string' ? meta.owner : null,
			invites: meta.invites !== false,
			autoEndDays: meta.autoEndDays === undefined ? autoEndDays : meta.autoEndDays,
			autoDeleteDays: meta.autoDeleteDays === undefined ? (meta.owner ? null : autoDeleteDays) : meta.autoDeleteDays,
			privateForGuests: meta.privateForGuests === undefined ? options.privateForGuests !== false : meta.privateForGuests,
			activeAt: Number.isFinite(meta.activeAt) ? meta.activeAt : Date.now(),
			targets: new Map((meta.targets ?? []).map((/** @type {Target} */ t) => [t.id, { ...t, audienceVersion: t.audienceVersion ?? 1 }])),
			epochs: new Map(meta.epochs ?? []),
			epoch: randomBytes(12).toString('base64url'),
			name: meta.name,
			host,
			players,
			diceRolls: meta.diceRolls,
			chat: meta.chat,
			chatId: Number.isSafeInteger(meta.chatId) ? meta.chatId : Math.max(0, ...meta.chat.map((/** @type {ChatMessage} */ m) => (typeof m.id === 'number' ? m.id : 0))),
			items: new Map((meta.items ?? []).map((/** @type {Item} */ item) => [item.id, item])),
			itemsGone: new Set(meta.itemsGone ?? []),
			itemOps: new Map(meta.itemOps ?? []),
			seq: Number.isSafeInteger(meta.seq) ? meta.seq : 0,
			records: new Map(meta.records ?? []),
			ruleset: meta.ruleset ?? null,
			ruleSetName: typeof meta.ruleSetName === 'string' ? meta.ruleSetName : null,
			files: new Map(meta.files ?? []),
			closed: meta.closed ?? null,
			commands: [],
			commandSizes: [],
			commandCosts: [],
			lastId: 0,
			logBytes: 0,
			snapshot: null,
			upload: null,
			elements: new Map(),
			fog,
			fogBytes: fog.reduce((/** @type {number} */ n, /** @type {{ size: number }} */ e) => n + fogCost(e.size), 0),
			emptyTimer: null,
			wanted: false
		};
		// The current sitting's operations are held in memory: a write appends to them and a freeze reads them.
		const current = session.records.get(session.sittingId);
		if (current && current.state !== 'acknowledged') {
			session.records.set(session.sittingId, { ...current, lines: Array.isArray(record) ? record : storedLines(record, current.count) });
		}
		const base = snap?.uptoId ?? 0;
		const ownersUptoId = snap?.ownersUptoId ?? 0;
		if (snap) {
			const sizes = snap.elements.map((/** @type {Record<string, any>} */ e) => jsonBytes(e));
			session.snapshot = { uptoId: base, elements: snap.elements, sizes };
			let cost = 0;
			snap.elements.forEach((/** @type {Record<string, any>} */ e, /** @type {number} */ i) => {
				cost += costOf(sizes[i], countJsonNodes(e, MAX_JSON_DEPTH));
			});
			for (const [id, owner, live] of snap.owners) {
				session.elements.set(id, { owner, live });
				cost += entryCost(id);
			}
			session.logBytes = cost;
		}
		// A seat that has left since is still a seat while its commands are replayed: a host's erase clears its token as it did during play.
		/** @type {Set<string>} */
		const departed = new Set();
		const seatFor = (/** @type {string} */ id) => {
			let seat = players.get(id);
			if (!seat) {
				seat = /** @type {PlayerRecord} */ ({ id, host: false, tokenComponentId: tokens[id] ?? null });
				players.set(id, seat);
				departed.add(id);
			}
			return seat;
		};
		for (const id of Object.keys(tokens)) seatFor(id);
		for (const [playerId, clientId, lastSeq, lastAnswer, lastCommandId, digest] of snap?.sequences ?? []) {
			players.get(playerId)?.sequences?.set(clientId, { lastSeq, lastAnswer, lastCommandId, digest });
		}
		// The commands the snapshot holds come first; the stored log may repeat them, and may repeat ones the snapshot covers.
		// An id is stored twice with different commands only when a write was reported failed but reached the disk:
		// that command was refused and its id given to the next one, so the last line of an id is the one confirmed.
		/** @type {Map<number, Record<string, any>>} */
		const byId = new Map();
		for (const command of [...(snap?.commands ?? []), ...commands]) byId.set(command.id, command);
		let next = base + 1;
		for (const command of [...byId.values()].sort((a, b) => a.id - b.id)) {
			if (command.id < next) continue;
			if (command.id > next) throw new Error('The stored log has a gap');
			next += 1;
			const author = seatFor(command.playerId);
			const size = jsonBytes(command);
			const cost = costOf(size, countJsonNodes(command.data, MAX_JSON_DEPTH));
			session.commands.push(command);
			session.commandSizes.push(size);
			session.commandCosts.push(cost);
			session.logBytes += cost;
			// The command is its operation's answer: asking again gets this one.
			if (typeof command.clientId === 'string' && Number.isSafeInteger(command.seq)) {
				const seen = author.sequences?.get(command.clientId);
				if (!seen || command.seq >= seen.lastSeq) {
					author.sequences?.delete(command.clientId);
					author.sequences?.set(command.clientId, {
						lastSeq: command.seq,
						lastAnswer: { ok: true, id: command.id },
						lastCommandId: command.id,
						digest: digestOf(command.data)
					});
				}
			}
			if (command.id > ownersUptoId) {
				const judged = interpret(session, author, command.data);
				if (judged.ok) applyAccepted(session, author, judged);
			}
		}
		for (const id of departed) players.delete(id);
		for (const p of players.values()) {
			// Bounded as during play.
			while (p.sequences.size > MAX_CLIENT_IDS_PER_SEAT) p.sequences.delete(p.sequences.keys().next().value);
		}
		session.lastId = Math.max(base, ownersUptoId, next - 1);
		// A board stored over the bound (a table saved under a larger `maxLogBytes`, or with its pictures as data URLs, as before
		// pictures were files) gets the bound's room on top of what it holds, so its host can erase, compact and play on. It is the
		// table's bound until a compaction brings the board under `maxLogBytes`, which is wanted from the start.
		if (session.logBytes > maxLogBytes) {
			session.bound = session.logBytes + maxLogBytes;
			session.wanted = true;
		}
		return session;
	}

	/** What a session's board may cost: `maxLogBytes`, or more for a board stored over it (`restore`). @param {SessionRecord} session */
	const boundOf = (session) => session.bound ?? maxLogBytes;

	/** @type {Map<string, Promise<SessionRecord|null>>} */
	const loads = new Map();
	// A session the hub holds, in memory or being loaded, is not the storage's to delete.
	if (typeof storage?.setHeld === 'function') storage.setHeld((key) => [...sessions.keys(), ...loads.keys()].some((id) => keyOf(id) === key));

	/**
	 * Read a session from storage into memory. Resolves null when storage has none, rejects when it
	 * cannot be read. Writes nothing.
	 * @param {string} sessionId
	 * @param {{ abandoned: boolean }} attempt - set when nobody waits for this load any more
	 * @returns {Promise<SessionRecord|null>}
	 */
	async function load(sessionId, attempt) {
		const stored = await storage?.load(sessionId);
		if (!stored || attempt.abandoned) return null;
		// What is stored under a key is that key's table only: an API table's files are never another id's table.
		if ((stored.meta?.api === true) !== admin.rooms.has(sessionId)) return null;
		const current = new Map(stored.meta.records ?? []).get(stored.meta.sittingId);
		const record = current && current.state !== 'acknowledged' ? await storage?.loadRecord?.(sessionId, stored.meta.sittingId) : null;
		const session = restore(sessionId, { ...stored, record });
		sessions.set(sessionId, session);
		trackWriter(session);
		if (typeof stored.meta.sittingId !== 'string' || typeof stored.meta.generation !== 'string') persistMeta(session);
		for (const intent of pendingLeaves.get(sessionId) ?? []) applyLeave(session, intent);
		pendingLeaves.delete(sessionId);
		if (!sessions.has(sessionId)) return null; // its host left
		startEmptyTimerIfNeeded(session);
		return session;
	}

	/** An id the hub may look for in storage: a browser's table has 16 characters; the others are the tables a site opened. @param {string} id */
	const loadable = (id) => !opening.has(id) && (SESSION_ID_PATTERN.test(id) || admin.rooms.has(id));

	/** The one load of a stored session that is under way, or a new one. @param {string} sessionId */
	function loadingOf(sessionId) {
		let loading = loads.get(sessionId);
		if (!loading) {
			const attempt = { abandoned: false };
			const started = new Promise((resolve, reject) => {
				const timer = setTimeout(() => {
					attempt.abandoned = true;
					reject(new Error('The load did not finish in time'));
				}, LOAD_TIMEOUT_MS);
				timer.unref();
				load(sessionId, attempt).then(resolve, reject).finally(() => clearTimeout(timer));
			}).finally(() => {
				if (loads.get(sessionId) === started) loads.delete(sessionId);
			});
			loads.set(sessionId, started);
			loading = started;
		}
		return /** @type {Promise<SessionRecord|null>} */ (loading);
	}

	/**
	 * The session an id names, loaded from storage if need be: null when there is none (or it is gone for good); rejects when storage cannot be read.
	 * @param {string} sessionId
	 * @returns {Promise<SessionRecord|null>}
	 */
	async function fetchSession(sessionId) {
		await opening.get(sessionId);
		const live = sessions.get(sessionId);
		if (live) return live;
		if (!storage || !loadable(sessionId) || ended.has(sessionId) || admin.gone.has(sessionId)) return null;
		return loadingOf(sessionId);
	}

	/**
	 * Call `then` with the session an id names, or with undefined when there is none. A session that is
	 * only in storage is loaded first (one load however many ask); a socket that has gone away by then,
	 * or whose load failed, is not called back: it is told, as a rejoin (`rejoinUnavailable`, which the
	 * page answers by trying again) or as a request (`error`).
	 * @param {import('socket.io').Socket} socket
	 * @param {string} sessionId
	 * @param {(session: SessionRecord|undefined) => void} then
	 * @param {boolean} [rejoin]
	 */
	function whenLoaded(socket, sessionId, then, rejoin = false) {
		const live = sessions.get(sessionId);
		if (live || !storage || !loadable(sessionId) || ended.has(sessionId) || admin.gone.has(sessionId)) return then(live);
		loadingOf(sessionId)
			.then(
				(session) => {
					if (socket.connected) then(session ?? undefined);
				},
				(e) => {
					console.error('Portal could not load a session', e);
					const message = 'This portal could not be loaded right now. Try again in a moment.';
					if (rejoin) rejoining.delete(socket);
					// A Leave pressed meanwhile is kept for the next load, and the page that pressed it is gone.
					if (rejoin && leftWhileLoading.delete(socket)) return;
					if (socket.connected) {
						if (rejoin) socket.emit('rejoinUnavailable', { sessionId, message });
						else socket.emit('error', { message });
					}
				}
			)
			.catch((e) => console.error('Portal handler failed', e));
	}

	// ---- The API: operator, sites, tables, sittings, seats, items and participations ----
	// Sockets, function calls and HTTP requests all end in `api(command, caller, params)`: `authorize` (callers.js)
	// decides what the caller may do, and the write goes through `writeOp`, which stores before it confirms.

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

	/** Resolves when the admin state is read (or made on first start: the operator key is kept in the storage's folder, never in a setting). */
	const ready = (async () => {
		accounts = await createAccounts({ directory: accountsFolder, clients: options.accounts?.clients, signIns }).catch(async (e) => {
			// An unreadable file of providers or people must not take the whole Portal down, and nothing is written over it.
			console.error('Portal could not read its sign-in providers or people; accounts are off', e?.code ?? e?.name);
			return createAccounts({ signIns });
		});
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
	})();
	ready.catch((e) => console.error('Portal could not read its keys; the API is off', e));

	/** The caller a person is at a table: its host seat if they host it, else the seat bound to them; null at a table that is none of theirs or a site's. @param {SessionRecord} session @param {string} person @returns {Caller|null} */
	function personSeat(session, person) {
		if (session.owner !== null || !accounts?.kept) return null;
		const seat = session.host.userId === person ? session.host : seatOf(session, person);
		return seat ? seatCaller(session, seat, person) : null;
	}

	/** What `authorize` needs of a table to place a person at it. @param {SessionRecord} session */
	const roomAbout = (session) => ({
		id: session.sessionId,
		owner: session.owner,
		...(accounts?.kept ? { host: session.host.userId, bound: [...session.players.values()].flatMap((q) => (!q.host && q.userId ? [q.userId] : [])) } : {})
	});

	/** @param {SessionRecord} session @param {PlayerRecord} player @param {string|null} person @returns {Caller} */
	const seatCaller = (session, player, person) => ({
		kind: 'seat',
		room: session.sessionId,
		seat: player.id,
		incarnation: player.incarnation,
		host: player.host,
		person
	});

	/**
	 * A seat ticket, if it is good now: signed with the key of a site that is not revoked, for this Portal, for a table
	 * that site opened, for the sitting and generation it is in and for the seat's present incarnation, and not expired.
	 * @param {unknown} token
	 */
	async function ticketSeat(token) {
		await ready;
		const site = admin.sites.get(ticketIssuer(token) ?? '');
		if (!site || site.revoked) return null;
		const claims = verifySeatTicket(token, site.ticketSecret);
		if (!claims || claims.portal !== admin.portalId) return null;
		const session = await fetchSession(claims.room);
		const player = session?.players.get(claims.seat);
		if (!session || !player || !ticketHolds(session, player, claims)) return null;
		return { session, player, claims };
	}

	/**
	 * Whether a checked ticket's claims hold for the table as it stands: the site still issues tickets and owns the table, the
	 * sitting and generation and the seat's incarnation are the current ones, and the ticket moderates exactly when its
	 * seat is the host's.
	 * @param {SessionRecord} session @param {PlayerRecord} player @param {NonNullable<ReturnType<typeof verifySeatTicket>>} claims
	 */
	function ticketHolds(session, player, claims) {
		const site = admin.sites.get(claims.site);
		return (
			!!site &&
			!site.revoked &&
			sessions.get(session.sessionId) === session &&
			session.players.get(player.id) === player &&
			session.owner === site.id &&
			!session.sittingEnded &&
			session.sittingId === claims.sitting &&
			session.generationId === claims.generation &&
			player.incarnation === claims.incarnation &&
			claims.moderate === player.host
		);
	}

	/**
	 * Who a request is from, by its `Authorization` header: `Bearer <operator key | site key | seat ticket>`, or
	 * `Seat <table>:<seat>:<secret>` (an invite). No credential, or one that does not hold, is nobody.
	 * @param {string|null|undefined} header
	 * @returns {Promise<Caller>}
	 */
	async function identify(header) {
		await ready;
		if (typeof header !== 'string') return NO_CALLER;
		const space = header.indexOf(' ');
		const scheme = header.slice(0, space);
		const value = header.slice(space + 1).trim();
		if (scheme === 'Person') {
			const person = await accounts?.personOf(value);
			return person ? { kind: 'person', person: person.id } : NO_CALLER;
		}
		if (scheme === 'Bearer') {
			if (value.startsWith('dco_')) return secretMatches(value, hashSecret(admin.operatorKey)) ? { kind: 'operator' } : NO_CALLER;
			const key = /^dcs_([0-9a-f]{16})_/.exec(value);
			if (key) {
				const site = admin.sites.get(key[1]);
				return site && !site.revoked && secretMatches(value, site.keyHash) ? { kind: 'site', site: site.id } : NO_CALLER;
			}
			const found = await ticketSeat(value);
			return found ? seatCaller(found.session, found.player, found.claims.person) : NO_CALLER;
		}
		if (scheme === 'Seat') {
			const [room, seat, secret, ...more] = value.split(':');
			const session = more.length === 0 && ID_PATTERN.test(room ?? '') ? await fetchSession(room) : null;
			const player = session?.players.get(seat);
			if (!session || !player || (session.api && !session.invites) || isBound(player)) return NO_CALLER;
			return secretMatches(secret, player.secretHash) ? seatCaller(session, player, null) : NO_CALLER;
		}
		return NO_CALLER;
	}

	/** @param {number} status @param {string} error @param {Record<string, any>} [more] */
	const fail = (status, error, more = {}) => ({ ok: false, status, error, ...more });
	/**
	 * The code of the refusal "That sitting has ended.": `sitting_ended` when the command names the table's current sitting and
	 * it has ended, `stale_generation` when it names another (an earlier one, or none the table has).
	 * @param {SessionRecord} session @param {unknown} sitting
	 */
	const endedCode = (session, sitting) => (sitting === session.sittingId ? CODES.sittingEnded : CODES.staleGeneration);
	/** The code of a socket's "The sitting is paused." on a sitting that is paused or, on an API table, ended. @param {SessionRecord} session */
	const frozenCode = (session) => (session.paused ? CODES.sittingPaused : CODES.sittingEnded);
	/** What a socket's ack carries: the answer without the HTTP status. @param {Record<string, any>} result */
	const wire = ({ status: _status, ...answer }) => answer;

	/**
	 * Run a command. The one entry: a socket's handler, a function call and an HTTP request all come here.
	 * @param {string} command - 'rooms.put', 'items.put', 'values.correct' ...
	 * @param {Caller} caller
	 * @param {Record<string, any>} params
	 * @returns {Promise<Record<string, any> & { ok: boolean, status?: number }>}
	 */
	async function api(command, caller, params) {
		try {
			await ready;
			return await dispatch(command, caller, isPlainObject(params) ? params : {});
		} catch (e) {
			console.error('Portal command failed', e);
			return fail(503, 'That could not be done right now. Try again in a moment.');
		}
	}

	/** @param {string} command @param {Caller} caller @param {Record<string, any>} p */
	async function dispatch(command, caller, p) {
		if (command === 'rooms.list') return roomsList(caller);
		if (command.startsWith('sites.')) return sitesCommand(command, caller, p);
		if (command.startsWith('account.') || command.startsWith('providers.')) return accountCommand(command, caller, p);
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
			...(command === 'actions.use' ? { who: actionWho(session, p.action) } : {})
		});
		if (denied) return fail(denied.status, denied.error);
		if (caller.kind === 'person') caller = seat ?? NO_CALLER;
		switch (command) {
			case 'rooms.get': {
				const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
				const wait = seat ? seatWait(seat, 'read', lim.reads) : 0;
				if (wait) return { ...refusal(wait), status: 429 };
				return roomView(session, caller);
			}
			case 'rooms.put':
				return updateRoom(session, p);
			case 'events.read': {
				const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
				const wait = seat ? seatWait(seat, 'read', lim.reads) : 0;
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
				return writeOp(session, caller, command, 'seat.put', p, 'active', () => decideSeat(session, 'put', p));
			case 'seats.delete':
				return writeOp(session, caller, command, 'seat.delete', p, 'active', () => decideSeat(session, 'delete', p));
			case 'seats.invite':
				// Between sittings (before the first Start, after an End) a link names no sitting: the host is handed one before play.
				return writeOp(session, caller, command, 'seat.invite', p, session.sittingEnded ? 'none' : 'active', () => decideSeat(session, 'invite', p));
			case 'items.put':
			case 'items.audience':
			case 'items.update':
			case 'items.delete': {
				const kind = /** @type {'put'|'audience'|'update'|'delete'} */ (command.slice(6));
				return writeOp(session, caller, command, kind, p, 'active', () => decideItems(session, kind, p));
			}
			case 'items.give':
				return writeOp(session, caller, command, 'item.give', p, 'active', () => decideGive(session, p));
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

	/**
	 * Decide, store and tell one operation, in the table's write order. A repeat of an accepted operation id gets
	 * its answer again and changes nothing; the same id for another change is refused. A refused operation changes
	 * nothing and is not remembered. Nothing is applied or told before the write has completed.
	 * @param {SessionRecord} session
	 * @param {Caller} caller
	 * @param {string} command
	 * @param {string} kind - what the operation's digest is made with
	 * @param {Record<string, any>} p
	 * @param {'none'|'active'|'any'} fence - what it must name: nothing (a Start), the sitting and generation being played, or those also while paused
	 * @param {() => ({ error: string, status?: number, [k: string]: any } | { change?: Record<string, any>, answer: Record<string, any>, kept?: Record<string, any>, record?: { type: string, target?: string, data: Record<string, any> }, reduction?: boolean, prepare?: () => Promise<void>, apply: () => void }) | Promise<any>} decide
	 *   `record`: what the sitting's record holds of it (an operation line, `records.js`); `reduction`: it only narrows or removes access, so the record takes it past its ordinary budget; `prepare`: stored first, before the change (a file's bytes)
	 * @returns {Promise<Record<string, any>>}
	 */
	function writeOp(session, caller, command, kind, p, fence, decide) {
		const { room: _room, op, ...rest } = p;
		const items = command.startsWith('items.');
		if (typeof op !== 'string' || op.length < 1 || op.length > MAX_CLIENT_ID_LENGTH) return Promise.resolve(fail(400, 'Invalid operation id.'));
		if (fence !== 'none' && (typeof p.sitting !== 'string' || typeof p.generation !== 'string')) {
			return Promise.resolve(fail(400, items ? 'An item change names its sitting and generation.' : 'A change names its sitting and generation.'));
		}
		const limit = command.startsWith('targets.') ? MAX_SHEET_JSON + 3 * MAX_ITEM_JSON : 2 * MAX_ITEM_JSON;
		if (countJsonNodes(rest, MAX_JSON_DEPTH) < 0 || JSON.stringify(rest).length > limit) return Promise.resolve(fail(400, items ? 'Invalid item change.' : 'Invalid change.'));
		const player = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
		if (player) {
			const wait = seatWait(player, items ? 'item' : 'api', player.host ? lim.hostCommands : lim.playerCommands);
			if (wait) return Promise.resolve({ ...refusal(wait), status: 429 });
			if (queueFull(player)) return Promise.resolve(fail(429, QUEUE_FULL, { retryAfterMs: 1000 }));
		}
		const digest = digestOf({ kind, ...rest });
		return new Promise((resolve) => {
			/** @param {(answer: Record<string, any>) => void} done */
			const run = async (done) => {
				const seen = session.itemOps.get(op);
				const other = () => done(fail(409, 'That operation id was already used for a different change.'));
				if (seen && seen.digest !== digest) return other();
				// A recorded operation is answered from its line, for as long as its sitting's lines are held: checked by its
				// digest while that is remembered, else by what the line holds of it (an imported or a long-past one).
				const current = session.records.get(session.sittingId);
				const n = opsOf(current).get(op);
				if (n !== undefined) {
					const lines = /** @type {string[]} */ (current?.lines);
					return seen || (p.sitting === session.sittingId && asks(lines[n - 1], kind, p)) ? done(answerOf(lines, n)) : other();
				}
				if (seen) return done(seen.answer ?? fail(409, 'That operation was recorded in a sitting that is over.'));
				// A table closed from outside accepts nothing more but the close again and the acknowledgement of a sitting that ended before.
				if (session.closed && kind !== 'close' && kind !== 'ack') return done(fail(409, 'That table is closed.', { code: CODES.roomClosed }));
				if (fence !== 'none') {
					if (session.sittingEnded || p.sitting !== session.sittingId) return done(fail(409, 'That sitting has ended.', { code: endedCode(session, p.sitting) }));
					if (session.paused && fence === 'active') return done(fail(409, 'The sitting is paused.', { code: CODES.sittingPaused }));
					if (p.generation !== session.generationId) return done(fail(409, 'That generation is over: the table was resumed.', { code: CODES.staleGeneration }));
				}
				let decided = await decide();
				if ('error' in decided) {
					const { error, status, ...more } = decided;
					return done(fail(status ?? 400, error, more));
				}
				// A write inside a sitting takes the room's next number; one the record holds also takes the sitting's next `n`.
				let seq = fence === 'active' ? session.seq + 1 : session.seq;
				let records = decided.change?.records ?? session.records;
				/** @type {string|null} */
				let line = null;
				let answer = decided.answer;
				if (decided.record && session.api) {
					const added = recordLine(session, records, { seq, op, actor: actorOf(caller), ...decided.record }, decided.change, decided.reduction);
					if (!added) {
						// A record that refuses anything as full takes reductions only for the rest of the sitting: that is stored before any answer.
						const flagged = reductionsOnlyIn(session, records);
						if (!decided.unchanged) {
							const full = fail(409, RECORD_FULL, { code: CODES.recordFull });
							if (flagged === records) return done(full);
							return store(session, () => storage?.saveMeta(session.sessionId, metaOf(session, { records: flagged })), () => { session.records = flagged; done(full); }, () => done(fail(503, 'That change could not be saved. Try again.')));
						}
						// A restriction that changes nothing is done, together with that guarantee: the current version, no line, no change.
						({ answer, seq, records } = { answer: decided.unchanged, seq: session.seq, records: flagged });
						decided = { answer, apply() {} };
					} else {
						({ line, records } = added);
					}
				}
				if (line) {
					const rec = /** @type {SittingRecord} */ (records.get(session.sittingId));
					answer = answerOf(/** @type {string[]} */ (rec.lines), rec.count);
				}
				// The last operations' digests; the answer only of one the record does not hold, whose line answers it.
				const itemOps = new Map(session.itemOps).set(op, line ? { digest } : { digest, answer: decided.kept ?? answer });
				while (itemOps.size > MAX_ITEM_OPS) itemOps.delete(/** @type {string} */ (itemOps.keys().next().value));
				await decided.prepare?.();
				return store(
					session,
					// The line first: one the metadata after it does not count is skipped when the record is read (`storedLines`).
					async () => {
						if (line) await storage?.appendRecord?.(session.sessionId, session.sittingId, [line]);
						await storage?.saveMeta(session.sessionId, metaOf(session, { ...decided.change, itemOps, seq, records }));
					},
					() => {
						decided.apply();
						Object.assign(session, { itemOps, seq, records });
						done(answer);
					},
					() => done(fail(503, 'That change could not be saved. Try again.'))
				);
			};
			inOrder(
				session,
				() =>
					Promise.resolve()
						.then(() => run(resolve))
						.catch((e) => {
							console.error('Portal command failed', e);
							resolve(fail(503, 'That could not be done right now. Try again in a moment.'));
						}),
				player
			);
		});
	}

	/** The records with the current sitting's marked reductions-only (`SittingRecord.reductionsOnly`); the same map when it is already. @param {SessionRecord} session @param {SessionRecord['records']} records */
	function reductionsOnlyIn(session, records) {
		const rec = records.get(session.sittingId);
		return !rec || rec.reductionsOnly ? records : new Map(records).set(session.sittingId, { ...rec, reductionsOnly: true });
	}

	/**
	 * The sitting's records with one more operation, and the line storage appends; null when the record does not take it
	 * (`takes`, `records.js`: an ordinary operation must leave the reserve of the table as the change leaves it; a reduction only the caps).
	 * @param {SessionRecord} session @param {SessionRecord['records']} records @param {{ seq: number, op: string, actor: Record<string, any>, type: string, target?: string, data: Record<string, any> }} entry
	 * @param {Record<string, any>} [change] - what the operation changes of the table @param {boolean} [reduction]
	 */
	function recordLine(session, records, entry, change, reduction) {
		const rec = records.get(session.sittingId) ?? newRecord(session.generationId);
		const appended = append(rec, { ...entry, generation: session.generationId, at: isoNow() });
		const players = change?.players ?? session.players;
		const held = {
			participations: [...(change?.targets ?? session.targets).values()].filter((t) => t.state === 'present').length,
			seats: [...(players instanceof Map ? players.values() : players)].filter((q) => !q.host).length,
			items: (change?.items ?? session.items).size
		};
		if (!takes(rec, appended.line, held, reduction ? entry.type : null)) return null;
		return { line: appended.line, records: new Map(records).set(session.sittingId, appended.rec) };
	}

	/** Store a change to the table's own settings, then say so. Resolves false when it could not be stored. @param {SessionRecord} session @param {Record<string, any>} change */
	const commitMeta = (session, change) =>
		new Promise((resolve) =>
			inOrder(session, () => store(session, () => storage?.saveMeta(session.sessionId, metaOf(session, change)), () => resolve(true), () => resolve(false)))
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
		// Another request for the id got here first while this one looked: it is that table's now.
		if (opening.has(p.room) || sessions.has(p.room)) return dispatch('rooms.put', caller, p);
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
			privateForGuests: settings.privateForGuests ?? options.privateForGuests !== false,
			activeAt: Date.now(),
			targets: new Map(),
			epochs: new Map([['host', 1]]),
			epoch: randomBytes(12).toString('base64url'),
			name: settings.name ?? p.room,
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
			if (await commitMeta(session, {})) {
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
		if (opening.has(p.room) || sessions.has(p.room)) return dispatch('rooms.import', caller, p);
		if (!keepsRecords || !fileBytes) return fail(501, 'This Portal\u2019s storage cannot keep a sitting\u2019s record and files.');
		const { room, name, settings, ...document } = p;
		const read = readExport(document);
		if ('error' in read) return fail(400, read.error);
		const given = roomSettings({ name, settings });
		if ('error' in given) return fail(given.status ?? 400, given.error);
		const { doc } = read;
		const fog = doc.fog.map(cleanFogOp);
		if (fog.length > MAX_FOG_OPS || fog.includes(null)) return fail(400, 'That is not a room export: its fog.');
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
			privateForGuests: given.privateForGuests ?? options.privateForGuests !== false,
			activeAt: Date.now(),
			targets: doc.targets,
			epochs: doc.epochs,
			players: doc.seats.map((/** @type {any} */ q) => ({ id: q.id, incarnation: q.incarnation, name: q.name, host: q.host, secretHash: hashSecret(newSecret()), userId: null, diceState: '' })),
			diceRolls: [],
			chat: [],
			chatId: 0,
			items: doc.items,
			itemsGone: doc.itemsGone,
			itemOps: [],
			fog,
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

	/** Change a table's name or settings. @param {SessionRecord} session @param {Record<string, any>} p */
	async function updateRoom(session, p) {
		if (session.closed) return fail(409, 'That table is closed.', { code: CODES.roomClosed });
		const settings = roomSettings(p);
		if ('error' in settings) return fail(settings.status ?? 400, settings.error);
		if (!(await commitMeta(session, settings))) return fail(503, 'That change could not be saved. Try again.');
		const { name, ...kept } = settings;
		if (name !== undefined) session.name = name;
		Object.assign(session, kept);
		if (session.api && admin.rooms.has(session.sessionId)) {
			admin.rooms.set(session.sessionId, { owner: session.owner, name: session.name });
			await saveAdmin().catch((e) => console.error('Portal could not save its tables', e));
		}
		return roomView(session, { kind: 'operator' });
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

	/** Where a table stands: `none` (no sitting yet), `active`, `paused`, `ended` or `closed`. @param {SessionRecord} session */
	const stateOf = (session) => (session.closed ? 'closed' : !session.sittingId ? 'none' : session.sittingEnded ? 'ended' : session.paused ? 'paused' : 'active');

	/** The table as one caller may see it: staff see what the host does, a seat what its audiences allow. @param {SessionRecord} session @param {Caller} caller */
	function roomView(session, caller) {
		const seat = (caller.kind === 'seat' && session.players.get(caller.seat)) || session.host;
		const who = viewer(seat, caller.kind === 'seat' ? caller.person : null);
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
			ruleset: session.ruleset,
			sitting: session.sittingId || null,
			generation: session.generationId || null,
			settings: { invites: session.invites, privateForGuests: session.privateForGuests, autoEndDays: session.autoEndDays, autoDeleteDays: session.autoDeleteDays, ruleset: session.ruleSetName },
			seats: [...session.players.values()].map((p) => ({ id: p.id, name: p.name, host: p.host, connected: p.connections > 0, ...(staff ? { incarnation: p.incarnation } : {}) })),
			items: [...session.items.values()].map((item) => itemFor(seat, item)).filter((item) => item !== null),
			targets: [...session.targets.values()].map((target) => targetFor(who, target)).filter((target) => target !== null)
		};
	}

	/** @param {Caller} caller */
	async function roomsList(caller) {
		const denied = authorize(caller, 'rooms.list');
		if (denied) return fail(denied.status, denied.error);
		if (caller.kind === 'person') return personRooms(caller.person);
		const listed = [...admin.rooms].filter(([, r]) => caller.kind === 'operator' || (caller.kind === 'site' && r.owner === caller.site));
		// Each with where it stands, so a screen needs no read of each table; one that cannot be loaded now has no state.
		const rooms = await Promise.all(
			listed.map(async ([room, r]) => {
				const session = await fetchSession(room).catch(() => null);
				return { room, name: r.name, ...(session ? { state: stateOf(session) } : {}), ...(caller.kind === 'operator' ? { owner: r.owner } : {}) };
			})
		);
		return { ok: true, rooms };
	}

	/** Whether a person's list of tables holds as many as it may (`MAX_TABLES`): a table they opened or joined beyond it would be lost to them. @param {string} person */
	const listFull = (person) => (accounts?.people?.tablesOf(person).length ?? 0) >= MAX_TABLES;

	/** The tables a person hosts or has a seat at, wherever they sign in; one that is gone, or no longer theirs, is forgotten. @param {string} person */
	async function personRooms(person) {
		/** @type {Record<string, any>[]} */
		const rooms = [];
		for (const room of accounts?.people?.tablesOf(person) ?? []) {
			const session = await fetchSession(room).catch(() => undefined);
			const as = session && !session.closed ? personSeat(session, person) : null;
			if (session === undefined) continue; // not readable now: kept
			if (!session || !as) {
				await accounts?.people?.dropTable(person, room);
				continue;
			}
			rooms.push({ room, name: session.name, state: stateOf(session), role: session.host.userId === person ? 'host' : 'player' });
		}
		return { ok: true, rooms };
	}

	/**
	 * Make a seat a person's, stored before it is confirmed: the table's change is written, then the seat is theirs and their list
	 * has it. Refused (`failed`) when the seat is another's by then.
	 * @param {SessionRecord} session @param {PlayerRecord} player @param {string} person @param {() => void} then @param {() => void} failed
	 */
	function bindSeat(session, player, person, then, failed) {
		inOrder(session, () => {
			if (player.userId && player.userId !== person) return failed();
			store(
				session,
				() => storage?.saveMeta(session.sessionId, metaOf(session, { players: [...session.players.values()].map((q) => (q === player ? { ...q, userId: person } : q)) })),
				() => {
					player.userId = person;
					accounts?.people?.addTable(person, session.sessionId);
					then();
				},
				failed
			);
		});
	}

	/**
	 * A guest who signs in keeps what their browser holds: each seat they can show the secret of, at a table no site runs, that nobody
	 * has bound, and where they have no seat yet, becomes theirs. Nothing else is touched.
	 * @param {string} person @param {Record<string, any>} p
	 */
	async function claimSeats(person, p) {
		if (!Array.isArray(p.seats) || p.seats.length > MAX_CLAIMS) return fail(400, `Name at most ${MAX_CLAIMS} seats.`);
		let claimed = 0;
		for (const c of p.seats) {
			if (!isPlainObject(c) || typeof c.room !== 'string' || !ID_PATTERN.test(c.room) || typeof c.seat !== 'string') continue;
			const session = await fetchSession(c.room).catch(() => null);
			const player = session?.players.get(c.seat);
			if (!session || !player || session.owner !== null || session.closed || player.userId || (session.api && !session.invites) || !secretMatches(c.secret, player.secretHash) || seatOf(session, person) || listFull(person)) continue;
			await new Promise((done) => bindSeat(session, player, person, () => ((claimed += 1), done(undefined)), () => done(undefined)));
		}
		return { ok: true, claimed };
	}

	const runAccountCommand = accountCommands({
		get accounts() {
			return /** @type {any} */ (accounts);
		},
		why: authenticate ? 'site' : accountsFolder ? 'unreadable' : 'memory',
		dropSockets: (key) => {
			for (const s of io.sockets.sockets.values()) if (users.get(s)?.person === key) s.disconnect(true);
		}
	});
	/** @param {string} command @param {Caller} caller @param {Record<string, any>} p */
	async function accountCommand(command, caller, p) {
		const denied = authorize(caller, command);
		if (denied) return fail(denied.status, denied.error);
		if (command === 'account.claim') return claimSeats(/** @type {any} */ (caller).person, p);
		return runAccountCommand(command, caller, p);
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

	const isoNow = () => new Date().toISOString();

	/**
	 * A sitting begins in a table with none under way. The items are the table's material and stay (a deleted one stays
	 * deleted); participations belong to one sitting, so it starts with none: the site registers them. The sitting may pin a
	 * rule set this Portal has (`ruleset: { name, version }`): it keeps it to its end, here or on another Portal. The last
	 * sitting's record, if it is not acknowledged yet, stays in storage, read from there when it is asked for.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function decideStart(session, p) {
		if (!session.api || !session.sittingEnded) return { error: 'A sitting is under way.', status: 409 };
		if (!keepsRecords) return { error: 'This Portal\u2019s storage cannot keep a sitting\u2019s record.', status: 501 };
		// The table's chosen rule set gives the pin unless the Start names a version of it (another rule set than the table's is refused).
		const pin = p.ruleset ?? (session.ruleSetName ? newestPin(ruleSets, session.ruleSetName) ?? undefined : undefined);
		if (session.ruleSetName && pin?.name !== session.ruleSetName) return { error: `This table plays by the rule set ${session.ruleSetName}: the Start must name it, and this Portal must have it.`, status: 409 };
		if (pin !== undefined && !(isPlainObject(pin) && typeof pin.name === 'string' && typeof pin.version === 'string' && ruleSets.has(pinKey(/** @type {any} */ (pin))))) {
			return { error: 'This Portal does not have that rule set at that version.', status: 409 };
		}
		const ruleset = pin === undefined ? null : { name: pin.name, version: pin.version };
		const sitting = newOpaqueId();
		const generation = newOpaqueId();
		const targets = new Map();
		// The ended sitting's participations go, and so do the files only they named (an item's stay). The ended sitting's record is its
		// header and operation lines, which hold no file bytes, and only the room's current sitting is exported: nothing recovers from them.
		const retired = retiredFiles(session.items.values(), session.targets.values(), session.files);
		const files = new Map(session.files);
		for (const f of retired) files.delete(f);
		const records = new Map(session.records);
		const last = records.get(session.sittingId);
		if (last && storage) records.set(session.sittingId, kept(last));
		records.set(sitting, newRecord(generation));
		return {
			change: { sittingId: sitting, sittingEnded: false, generationId: generation, paused: false, targets, files, ruleset, records },
			answer: { ok: true, op: p.op, room: session.sessionId, sitting, generation, state: 'active', paused: false, at: isoNow(), ...(ruleset ? { ruleset } : {}) },
			apply() {
				Object.assign(session, { sittingId: sitting, sittingEnded: false, generationId: generation, paused: false, targets, files, ruleset });
				// The new table is stored by now: the bytes go last, and a failure here leaves harmless orphans (no metadata names them).
				for (const f of retired) fileBytes?.drop(session.sessionId, f).catch((e) => console.error('Portal could not remove a file', e));
				for (const s of socketsInRoom(session.sessionId)) {
					const seat = session.players.get(s.data.playerId);
					if (seat) s.emit('sittingStarted', sessionState(session, seat, s.data.person));
				}
			}
		};
	}

	/** The seats as an export names them: no secret, no person. @param {SessionRecord} session */
	const seatsOf = (session) => [...session.players.values()].map((q) => ({ id: q.id, incarnation: q.incarnation, name: q.name, host: q.host }));

	/**
	 * Pause, resume (the same sitting, a new generation) or end. On an API table a Pause or an End freezes the sitting's record:
	 * its header (with the digest of the operations and of the room export it pairs with) is made and stored with the change,
	 * and the Pause or End answers the header's first fields, the same on a retry. The seats are kept as they were at the
	 * freeze, so the export stays the bytes the header names while a seat comes back under another name. A Resume is refused
	 * when the sitting's rule set is not installed here.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	async function decideSitting(session, p) {
		const { state } = p;
		if (!['paused', 'active', 'ended'].includes(state)) return { error: 'A sitting is changed to paused, active or ended.', status: 400 };
		if (state === 'paused' && session.paused) return { error: 'The sitting is already paused.', status: 409 };
		if (state === 'active' && !session.paused) return { error: 'The sitting is not paused.', status: 409 };
		// Every generation is in the record and in a paused export: past MAX_GENERATIONS the sitting is ended, not resumed.
		if (state === 'active' && (session.records.get(session.sittingId)?.generations.length ?? 0) >= MAX_GENERATIONS) {
			return { error: `A sitting has at most ${MAX_GENERATIONS} generations: end it, and start another.`, status: 409 };
		}
		if (state === 'active' && session.ruleset && !ruleSets.has(pinKey(session.ruleset))) {
			return { error: `This Portal does not have the rule set ${pinKey(session.ruleset)}: the sitting cannot be resumed here.`, status: 409 };
		}
		// A table stored before the reserve may have none left: it is Ended or closed, not resumed.
		const held = { targets: session.targets.values(), seats: session.players.size - 1, items: session.items.values() };
		if (state === 'active' && session.api && reserveMissing(session.records.get(session.sittingId) ?? newRecord(session.generationId), held)) return { error: RESERVE_MISSING, status: 409, code: CODES.reserveMissing };
		const generation = state === 'active' ? newOpaqueId() : session.generationId;
		const at = isoNow();
		/** @type {Record<string, any>} */
		let answer = { ok: true, op: p.op, room: session.sessionId, sitting: session.sittingId, generation, state, paused: state === 'paused', at };
		if (state === 'ended' && !session.api) return { answer, apply() {} };
		let records = session.records;
		if (session.api) {
			const rec = session.records.get(session.sittingId) ?? newRecord(session.generationId);
			/** @type {SittingRecord} */
			let next;
			if (state === 'active') next = resumed(rec, generation);
			else {
				const frozen = { ...rec, seats: rec.seats ?? seatsOf(session) };
				const pause = state === 'paused' ? { op: p.op, at } : null;
				const exportDigest = sha256(await exportDoc(session, state, frozen, pause));
				const header = freezeHeader(frozen, { op: p.op, room: session.sessionId, sitting: session.sittingId, generation, state, at, finalSeq: session.seq, exportDigest, ruleset: session.ruleset, targets: session.targets.values() });
				next = { ...frozen, state, header };
				answer = receiptOf(header);
			}
			records = new Map(records).set(session.sittingId, next);
		}
		const change = { ...(state === 'ended' ? { sittingEnded: true, paused: false } : { paused: state === 'paused', generationId: generation }), records };
		return {
			change,
			answer,
			apply() {
				if (state === 'ended') Object.assign(session, { sittingEnded: true, paused: false });
				else Object.assign(session, { paused: state === 'paused', generationId: generation });
				io.to(session.sessionId).emit('sittingChanged', { sitting: session.sittingId, generation: session.generationId, paused: session.paused, ...(state === 'ended' ? { ended: true } : {}) });
				// A ticket names its sitting and generation: once they are over, the sockets it let in go (Pause keeps both).
				if (state !== 'paused') dropTicketSockets(session);
			}
		};
	}

	/**
	 * Close the table from outside: nothing more is accepted, the unfinished sitting is discarded whole (its record, its
	 * participations, every Pause) and the receipt, which holds no gameplay, is the only evidence. It names no generation and
	 * works in any state. A repeat answers the first receipt.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function decideClose(session, p) {
		if (p.state !== 'closed') return { error: 'A change of a table is a close: { op, state: "closed" }.', status: 400 };
		if (session.closed) return { answer: session.closed, apply() {} };
		const unfinished = !!session.sittingId && !session.sittingEnded;
		const receipt = { op: p.op, room: session.sessionId, sitting: session.sittingId || null, generation: session.generationId || null, state: 'closed', at: isoNow(), finalSeq: session.seq, discarded: unfinished };
		const records = new Map(session.records);
		if (unfinished) records.delete(session.sittingId);
		// An ended sitting is kept whole, its participations too: its export is still the bytes its header names.
		const targets = unfinished ? new Map() : session.targets;
		return {
			change: { closed: receipt, sittingEnded: true, paused: false, targets, records },
			answer: receipt,
			apply() {
				const sitting = session.sittingId;
				Object.assign(session, { closed: receipt, sittingEnded: true, paused: false, targets });
				if (unfinished) storage?.removeRecord?.(session.sessionId, sitting).catch((e) => console.error('Portal could not remove a record', e));
				io.to(session.sessionId).emit('sittingChanged', { sitting, generation: session.generationId, paused: false, ended: true });
				for (const s of socketsInRoom(session.sessionId)) dropSocket(session, s, 'ticketEnded');
				broadcastPlayers(session);
				startEmptyTimerIfNeeded(session);
			}
		};
	}

	/**
	 * The site has committed an ended sitting's record. It must name the record's generation, final sequence and digest; the
	 * operations are then dropped and the header stays, `acknowledged`, for good. The same acknowledgement again answers the
	 * same: `{ state: "acknowledged" }`.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function decideAck(session, p) {
		const rec = typeof p.sitting === 'string' ? session.records.get(p.sitting) : undefined;
		if (!rec || !rec.header) return { error: 'No such sitting record.', status: 404 };
		if (rec.state === 'active' || rec.state === 'paused') return { error: 'Only an ended sitting is acknowledged; a Pause is not.', status: 409 };
		const h = rec.header;
		if (p.generation !== h.generation || p.finalSeq !== h.finalSeq || p.digest !== h.digest) return { error: 'That is not the record\u2019s generation, final sequence and digest.', status: 409 };
		const answer = { state: 'acknowledged' };
		if (rec.state === 'acknowledged') return { answer, apply() {} };
		const records = new Map(session.records).set(p.sitting, { ...kept(rec), state: 'acknowledged' });
		return {
			change: { records },
			answer,
			apply() {
				storage?.removeRecord?.(session.sessionId, p.sitting).catch((e) => console.error('Portal could not remove a record', e));
			}
		};
	}

	/**
	 * Run `task` in the table's write order and answer what it answers: a read that must not see half of a write.
	 * @param {SessionRecord} session @param {() => Promise<Record<string, any>>} task @returns {Promise<Record<string, any>>}
	 */
	const inTurn = (session, task) =>
		new Promise((resolve) =>
			inOrder(session, () =>
				task().then(resolve, (e) => {
					console.error('Portal command failed', e);
					resolve(fail(503, 'That could not be done right now. Try again in a moment.'));
				})
			)
		);

	/**
	 * A frozen sitting's record: its header, or its operations as the bytes the digest was made over (from memory for the
	 * current sitting, from storage for an earlier one).
	 * @param {SessionRecord} session @param {'records.header'|'records.operations'} command @param {Record<string, any>} p
	 */
	function readRecord(session, command, p) {
		return inTurn(session, async () => {
			const rec = typeof p.sitting === 'string' ? session.records.get(p.sitting) : undefined;
			if (!rec) return fail(404, 'No such sitting record.');
			if (rec.state === 'active' || !rec.header) return fail(409, 'The sitting is not frozen: pause or end it to read its record.');
			if (command === 'records.header') return { ...rec.header, state: rec.state === 'acknowledged' ? 'acknowledged' : rec.header.state };
			if (rec.state === 'acknowledged') return fail(410, 'That record was acknowledged; only its header is kept.');
			const lines = rec.lines ?? storedLines((await storage?.loadRecord?.(session.sessionId, p.sitting)) ?? null, rec.count);
			return { raw: { type: 'application/x-ndjson', body: operationsText(lines, p.after, p.limit) } };
		});
	}

	/**
	 * The room as one export document: what a frozen sitting stood at, as bytes (`roomExport.js`). The board is the last
	 * snapshot with the commands after it and who owns what (the Portal does not draw the board itself), and the fog. A pause
	 * also carries the sitting's record so far, so another Portal's End covers the whole sitting.
	 * @param {SessionRecord} session @param {'paused'|'ended'} state @param {SittingRecord} rec @param {{ op: string, at: string }|null} pause
	 */
	async function exportDoc(session, state, rec, pause) {
		const files = [];
		for (const [id, f] of session.files) files.push({ id, type: f.type, sha256: f.sha256, data: ((await fileBytes?.get(session.sessionId, id)) ?? Buffer.alloc(0)).toString('base64') });
		/** @type {Record<string, string>} */
		const tokens = {};
		for (const q of session.players.values()) if (q.tokenComponentId !== null) tokens[q.id] = q.tokenComponentId;
		return exportText({
			room: session.sessionId,
			sitting: session.sittingId,
			generation: session.generationId,
			state,
			seq: session.seq,
			ruleset: session.ruleset,
			seats: rec.seats ?? seatsOf(session),
			epochs: [...session.epochs],
			items: [...session.items.values()],
			itemsGone: [...session.itemsGone],
			targets: [...session.targets.values()],
			files,
			board: {
				uptoId: session.snapshot?.uptoId ?? 0,
				elements: session.snapshot?.elements ?? [],
				owners: [...session.elements].map(([id, e]) => [id, e.owner, e.live]),
				ownersUptoId: session.lastId,
				tokens,
				commands: session.commands
			},
			fog: session.fog.map((entry) => entry.op),
			pause,
			record: pause ? { lines: rec.lines ?? [], generations: rec.generations, ...(rec.reductionsOnly ? { reductionsOnly: true } : {}) } : null
		});
	}

	/**
	 * `GET …/export`: the frozen sitting's room, as the bytes whose digest the record's header carries. Only the room's own
	 * paused or ended sitting can be exported, also on a table closed after it ended; the sitting a close discarded is not kept.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function exportRoom(session, p) {
		return inTurn(session, async () => {
			const rec = session.records.get(session.sittingId);
			if (!rec?.header || rec.state === 'active' || (p.sitting !== undefined && p.sitting !== session.sittingId)) {
				return fail(409, 'Only the room\u2019s paused or ended sitting can be exported.');
			}
			const pause = rec.header.state === 'paused' ? { op: rec.header.op, at: rec.header.at } : null;
			return { raw: { type: 'application/json', body: await exportDoc(session, session.paused ? 'paused' : 'ended', rec, pause) } };
		});
	}

	/**
	 * The files the board names: in the snapshot, and in the commands kept since. Every seat may read them (the board is shared and
	 * carries no secret), and one of them is not taken away. Kept for each snapshot and read forward as commands arrive.
	 * @param {SessionRecord} session
	 */
	function boardFiles(session) {
		const base = session.snapshot?.uptoId ?? 0;
		let seen = session.boardFiles;
		if (!seen || seen.snapshot !== session.snapshot) {
			seen = session.boardFiles = { snapshot: session.snapshot, upto: base, files: new Set() };
			for (const element of session.snapshot?.elements ?? []) namedFiles(element, seen.files);
		}
		for (; seen.upto < session.lastId; seen.upto++) namedFiles(session.commands[seen.upto - base]?.data, seen.files);
		return seen.files;
	}

	/**
	 * A file as a caller may read it now: staff read every file at the table; a seat reads one only while it may see something
	 * that names it (`files.js`), asked again for every request.
	 * @param {SessionRecord} session @param {Caller} caller @param {Record<string, any>} p
	 */
	async function readFile(session, caller, p) {
		const meta = typeof p.file === 'string' ? session.files.get(p.file) : undefined;
		const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
		if (seat) {
			const wait = seatWait(seat, 'read', lim.reads);
			if (wait) return { ...refusal(wait), status: 429 };
		}
		if (!meta || (seat && !mayReadFile(viewer(seat, /** @type {any} */ (caller).person), p.file, { items: session.items.values(), targets: session.targets.values(), board: boardFiles(session) }))) return fail(404, 'No such file.');
		const body = await fileBytes?.get(session.sessionId, p.file);
		return body ? { ok: true, raw: { type: meta.type, body } } : fail(404, 'No such file.');
	}

	/** The protected files: those an item or a participation's copy or basics names (`files.js`). @param {SessionRecord} session */
	const takenFiles = (session) => {
		return protectedFiles(session.items.values(), session.targets.values());
	};
	/** Whether something at the table names a file: an item, a participation, or the board. @param {SessionRecord} session @param {string} id */
	const named = (session, id) => takenFiles(session).has(id) || boardFiles(session).has(id);

	/**
	 * Put a file at the table, or take it away. A file id is put once, and a file something refers to (an item, a
	 * participation's copy or basics, the board) is not taken away: a frozen copy keeps its pictures to the end of the sitting.
	 * A player puts the picture of their own token: their earlier pictures nothing names are freed by the put (`MAX_PLAYER_FILES`).
	 * @param {SessionRecord} session @param {'put'|'delete'} kind @param {Record<string, any>} p @param {Caller} caller
	 */
	function decideFile(session, kind, p, caller) {
		const id = p.file;
		if (typeof id !== 'string' || !FILE_ID_PATTERN.test(id)) return { error: 'A file id is 1 to 128 letters, digits, - or _.', status: 400 };
		const files = new Map(session.files);
		if (kind === 'delete') {
			if (!files.delete(id)) return { error: 'No such file.', status: 404 };
			if (named(session, id)) return { error: 'Something at the table refers to that file.', status: 409 };
			return {
				change: { files },
				answer: { ok: true, file: id },
				apply() {
					session.files = files;
					fileBytes?.drop(session.sessionId, id).catch((e) => console.error('Portal could not remove a file', e));
				}
			};
		}
		if (files.has(id)) return { error: 'That file is at the table already; a file id is put once.', status: 409 };
		if (!isPicture(p.type, p.bytes)) return { error: PICTURE_REFUSAL, status: 400 };
		// A seat's file is marked with the seat: board material (a token, a map), which a player may place too (`pictureRefusal`).
		const by = caller.kind === 'seat' ? caller.seat : undefined;
		/** @type {string[]} */
		const freed = [];
		if (by !== undefined && !(/** @type {any} */ (caller).host)) {
			for (const [f, meta] of files) if (meta.by === by && !named(session, f) && files.delete(f)) freed.push(f);
			if ([...files.values()].filter((f) => f.by === by).length >= MAX_PLAYER_FILES) {
				wantCompaction([session], 0);
				return { error: 'Your earlier token pictures are still in the board\u2019s history. They are freed when the host\u2019s canvas is next saved; try again in a moment.', status: 413, code: CODES.filesFull };
			}
			const players = [...files.values()].filter((f) => f.by !== undefined && f.by !== session.host.id);
			if (players.length >= MAX_PLAYERS_FILES || players.reduce((n, f) => n + f.size, p.bytes.length) > MAX_PLAYERS_FILE_BYTES) {
				return { error: playersFilesRefusal(MAX_PLAYERS_FILES, MAX_PLAYERS_FILE_BYTES), status: 413, code: CODES.filesFull };
			}
		}
		if (files.size >= MAX_FILES) return { error: `A table holds at most ${MAX_FILES} files.`, status: 413, code: CODES.filesFull };
		if ([...files.values()].reduce((n, f) => n + f.size, p.bytes.length) > MAX_TABLE_FILE_BYTES) return { error: TABLE_FILES_REFUSAL, status: 413, code: CODES.filesFull };
		files.set(id, { type: p.type, size: p.bytes.length, sha256: sha256(p.bytes), ...(by === undefined ? {} : { by }) });
		return {
			change: { files },
			answer: { ok: true, file: id, size: p.bytes.length, sha256: sha256(p.bytes) },
			prepare: () => /** @type {NonNullable<typeof fileBytes>} */ (fileBytes).put(session.sessionId, id, p.bytes),
			apply() {
				session.files = files;
				for (const f of freed) fileBytes?.drop(session.sessionId, f).catch((e) => console.error('Portal could not remove a file', e));
			}
		};
	}

	/** The roles the table's rule set gives an action, or undefined when it has none by that name. @param {SessionRecord} session @param {unknown} action */
	function actionWho(session, action) {
		const rules = ruleSetOf(session);
		return rules && typeof action === 'string' && Object.hasOwn(rules.actions, action) ? rules.actions[action].who : undefined;
	}

	/** The values of `expression`'s dice as they fell, or null for an expression that is not dice. @param {string} expression */
	function rollValues(expression) {
		const rolled = parseDice(expression);
		return 'error' in rolled ? null : Array.from({ length: rolled.count }, () => randomInt(1, rolled.sides + 1));
	}

	/**
	 * A rule-set action on a participation: allowed to the roles the rule set names (checked again in its turn), computed here
	 * by the rule set's pure function, and recorded with the dice as they fell. Nothing a client sends is a result.
	 * @param {SessionRecord} session @param {Caller} caller @param {Record<string, any>} p
	 */
	function decideActionOp(session, caller, p) {
		const target = typeof p.target === 'string' ? session.targets.get(p.target) : undefined;
		const denied = authorize(caller, 'actions.use', { target: correctable(session, caller, p.target), who: actionWho(session, p.action) });
		if (denied) return denied;
		if (!target || target.state === 'left') return { error: 'That participation has left.', status: 409 };
		const decided = decideAction({ rules: ruleSetOf(session) ?? null, target, p, roll: rollValues });
		if ('error' in decided) return decided;
		const targets = new Map(session.targets).set(target.id, decided.after);
		return {
			change: { targets },
			answer: decided.answer,
			record: decided.record,
			apply() {
				session.targets = targets;
				tellTarget(session, decided.before, decided.after);
			}
		};
	}

	/** Seats: add or rename, take away, a new invite. @param {SessionRecord} session @param {'put'|'delete'|'invite'} kind @param {Record<string, any>} p */
	function decideSeat(session, kind, p) {
		const id = p.seat;
		if (typeof id !== 'string' || !ID_PATTERN.test(id)) return { error: 'A seat id is 1 to 64 letters, digits, - or _.', status: 400 };
		const seat = session.players.get(id);
		if (kind === 'put') {
			const name = p.name === undefined && seat ? seat.name : cleanName(p.name);
			if (!name) return { error: 'A name of 1 to 60 characters is required.', status: 400 };
			if (seat) {
				if (p.host === true && !seat.host) return { error: 'A table has one host seat.', status: 409 };
				return {
					change: { players: [...session.players.values()].map((q) => (q === seat ? { ...q, name } : q)) },
					answer: { ok: true, seat: id, incarnation: seat.incarnation },
					record: { type: 'seat.put', data: { seat: id, incarnation: seat.incarnation, name } },
					apply() {
						seat.name = name;
						broadcastPlayers(session);
					}
				};
			}
			if (p.host === true) return { error: 'A table has one host seat.', status: 409 };
			let others = 0;
			for (const q of session.players.values()) if (!q.host) others += 1;
			if (others >= MAX_PLAYERS) return { error: 'This session is full.', status: 409 };
			// Every seat id the table has had is kept, and an export carries them all: past MAX_SEAT_IDS no new one is taken.
			if (!session.epochs.has(id) && session.epochs.size >= MAX_SEAT_IDS) return { error: `A table has at most ${MAX_SEAT_IDS} seat ids over its life.`, status: 409 };
			const incarnation = (session.epochs.get(id) ?? 0) + 1;
			const player = newPlayer(name, false, null, newSecret(), { id, incarnation });
			const epochs = new Map(session.epochs).set(id, incarnation);
			return {
				change: { players: [...session.players.values(), player], epochs },
				answer: { ok: true, seat: id, incarnation },
				record: { type: 'seat.put', data: { seat: id, incarnation, name } },
				apply() {
					session.players.set(id, player);
					session.epochs = epochs;
					broadcastPlayers(session);
				}
			};
		}
		if (!seat) return { error: 'No such seat.', status: 404 };
		if (kind === 'delete') {
			if (seat.host) return { error: 'The host seat cannot be taken away.', status: 409 };
			const epochs = new Map(session.epochs).set(id, seat.incarnation);
			// Private talk to and from the seat was its holder's: a seat added again under the id is not among its recipients.
			const without = (/** @type {any[]} */ feed) => feed.map((m) => (m.to?.includes(id) ? { ...m, to: m.to.filter((/** @type {string} */ r) => r !== id) } : m));
			const chat = without(session.chat);
			const diceRolls = without(session.diceRolls);
			return {
				change: { players: [...session.players.values()].filter((q) => q !== seat), epochs, chat, diceRolls },
				answer: { ok: true, seat: id },
				record: { type: 'seat.delete', data: { seat: id, incarnation: seat.incarnation } },
				reduction: true,
				apply() {
					session.players.delete(id);
					Object.assign(session, { epochs, chat, diceRolls });
					// Whoever sits there is disconnected at once, and its tickets are for an incarnation that is over.
					for (const s of socketsInRoom(session.sessionId)) if (s.data.playerId === id) dropSocket(session, s, 'seatRemoved');
					seat.connections = 0;
					broadcastPlayers(session);
					startEmptyTimerIfNeeded(session);
				}
			};
		}
		if (session.api && !session.invites) return { error: 'Invite links are off for this table: it is joined by ticket.', status: 403 };
		const secret = newSecret();
		const secretHash = hashSecret(secret);
		return {
			change: { players: [...session.players.values()].map((q) => (q === seat ? { ...q, secretHash } : q)) },
			answer: { ok: true, seat: id, incarnation: seat.incarnation, secret },
			// The secret is shown once: only its hash, and not the secret, is kept to answer a repeat.
			kept: { ok: true, seat: id, incarnation: seat.incarnation, secret: null },
			apply() {
				seat.secretHash = secretHash;
			}
		};
	}

	/** @param {SessionRecord} session @param {'put'|'audience'|'update'|'delete'} kind @param {Record<string, any>} p */
	function decideItems(session, kind, p) {
		const decided = decideItem(session, kind, p, countJsonNodes);
		if ('error' in decided) return decided;
		const { before, after, answer } = decided;
		// A file the board names (its log or its snapshot, erased or not) is board material: an item may not name it.
		if (after && (kind === 'put' || kind === 'update')) {
			const why = boardNamesRefusal(itemFiles(after), boardFiles(session));
			if (why) return { error: why, status: 409 };
		}
		const items = new Map(session.items);
		const itemsGone = new Set(session.itemsGone);
		if (after) items.set(after.id, after);
		else {
			items.delete(/** @type {Item} */ (before).id);
			itemsGone.add(/** @type {Item} */ (before).id);
		}
		/** What the record holds of it: the item's id and what changed, never its data. */
		const record = after
			? { type: `item.${kind}`, data: { item: after.id, ...(kind === 'put' ? { type: after.type, audience: after.audience } : kind === 'audience' ? { audience: after.audience, version: after.version } : { version: after.version }) } }
			: { type: 'item.removed', data: { item: /** @type {Item} */ (before).id } };
		return {
			change: { items, itemsGone },
			answer,
			record,
			reduction: !after || (kind === 'audience' && hidesItem(before, after)),
			...(after && kind === 'audience' && restrictsNothing(/** @type {Item} */ (before), after) ? { unchanged: { ok: true, id: after.id, version: /** @type {Item} */ (before).version } } : {}),
			apply() {
				session.items = items;
				session.itemsGone = itemsGone;
				tellItem(session, before, after);
			}
		};
	}

	/**
	 * What `authorize` needs to know about the participation a correction names, as the table stands: null when there is none.
	 * @param {SessionRecord} session @param {Caller} caller @param {unknown} id
	 */
	function correctable(session, caller, id) {
		const target = typeof id === 'string' ? session.targets.get(id) : undefined;
		const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
		if (!target || !seat || seat.incarnation !== /** @type {any} */ (caller).incarnation) return null;
		return { owner: owns(caller, target), canSee: mayRead(viewer(seat, /** @type {any} */ (caller).person), target) };
	}

	/** @param {SessionRecord} session @param {'put'|'delete'|'audience'|'correct'} kind @param {Record<string, any>} p @param {Caller} caller */
	function decideTargets(session, kind, p, caller) {
		// A correction is authorised again in its turn: the participation, its audience or the seat may have changed while it waited.
		if (kind === 'correct') {
			const denied = authorize(caller, 'values.correct', { target: correctable(session, caller, p.target) });
			if (denied) return denied;
		}
		const decided = decideTarget(session, kind, p, countJsonNodes);
		if ('error' in decided) return decided;
		const { before, after, also, answer } = decided;
		if (kind === 'put' && !before) {
			const why = boardNamesRefusal(targetFiles(after), boardFiles(session));
			if (why) return { error: why, status: 409 };
		}
		const targets = new Map(session.targets).set(after.id, after);
		if (also) targets.set(also.id, also);
		const who = { seat: after.seat, incarnation: after.incarnation, person: after.person };
		const data = {
			put: before ? { ...who, audienceVersion: after.audienceVersion } : { ...who, rev: 1, result: after.values, ...(after.predecessor ? { predecessor: after.predecessor } : {}) },
			audience: { audience: after.audience, audienceVersion: after.audienceVersion },
			delete: {},
			correct: { expect: p.expect, set: p.set, rev: after.rev, before: before?.values, result: after.values }
		}[kind];
		const type = { put: before ? 'target.move' : 'target.put', audience: 'target.audience', delete: 'target.left', correct: 'values.correct' }[kind];
		return {
			change: { targets },
			answer,
			record: { type, target: after.id, data },
			reduction: kind === 'delete' || (kind === 'audience' && !!before && narrowsTarget(before, after)),
			...(kind === 'audience' && before && restrictsNothing(before, after) ? { unchanged: { ok: true, target: after.id, audienceVersion: before.audienceVersion } } : {}),
			apply() {
				session.targets = targets;
				tellTarget(session, before, after);
			}
		};
	}

	io.on('connection', (socket) => {
		socket.data ??= {};
		// A recovered connection is bound to no seat until its handshake binds it (below). With an adapter that
		// copies the stored session data, `socket.data` still names the seat it had.
		if (socket.recovered) {
			delete socket.data.sessionId;
			delete socket.data.playerId;
		}

		/**
		 * Register a handler that can never throw out into the process.
		 * @param {string} event
		 * @param {(...args: any[]) => void} fn
		 */
		const on = (event, fn) => {
			socket.on(event, (...args) => {
				try {
					fn(...args);
				} catch (e) {
					console.error(`Portal handler ${event} failed`, e);
				}
			});
		};

		const sendError = (message, more) => socket.emit('error', { message, ...more });
		let addressCache = '';
		/** The client address of this connection, found when first needed. */
		const address = () => (addressCache ||= addressOf(socket));
		/** An event with no ack that is over a rate limit. */
		const tooFast = (event, ms) => sendError(slowDown(ms), { action: event, retryAfterMs: ms });

		try {
			tryRejoin(socket);
		} catch (e) {
			console.error('Portal rejoin failed', e);
		}

		on('createSession', (data) => {
			if (socket.data.sessionId) return sendError('Already in a session.');
			const user = users.get(socket);
			if (user ? !user.canCreate : options.guestsCanCreate === false) return sendError('You are not allowed to create a portal.');
			if (options.whoMayOpen === 'sites') return sendError('Tables here are opened by sites and the operator.');
			if (options.whoMayOpen === 'people' && !user?.person) return sendError('Sign in to open a table here.');
			if (user?.person && listFull(user.id)) return sendError(LIST_FULL);
			if (sessions.size >= lim.sessions || (lim.sessions !== Infinity && sessionsOf(address()) >= lim.sessions * lim.addressShare)) {
				return sendError('This server has reached its limit of portals. Try again later.', { action: 'createSession' });
			}
			const wait = addressWait(createBuckets, lim.createSession, address());
			if (wait) return tooFast('createSession', wait);
			const playerName = user ? user.name : cleanName(data?.player?.name);
			if (!playerName) return sendError('A name of 1 to 60 characters is required.');
			const sessionName = cleanName(data?.name) ?? 'Unnamed Session';
			// A browser's table starts its sitting here, so it pins the rule set it asks for (by name: the newest installed version).
			const ruleset = data?.ruleset === undefined ? null : typeof data.ruleset === 'string' ? newestPin(ruleSets, data.ruleset) : null;
			if (data?.ruleset !== undefined && !ruleset) return sendError('This server does not have that rule set.');

			const secret = newSecret();
			const host = newPlayer(playerName, true, user?.id ?? null, secret);
			/** @type {SessionRecord} */
			const session = {
				sessionId: newSessionId(),
				sittingId: newOpaqueId(),
				generationId: newOpaqueId(),
				paused: false,
				sittingEnded: false,
				api: false,
				owner: null,
				invites: true,
				autoEndDays: null,
				autoDeleteDays: null,
				privateForGuests: options.privateForGuests !== false,
				activeAt: Date.now(),
				targets: new Map(),
				epochs: new Map(),
				epoch: randomBytes(12).toString('base64url'),
				name: sessionName,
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
				ruleset,
				ruleSetName: null,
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
				wanted: false,
				address: address()
			};
			sessions.set(session.sessionId, session);
			trackWriter(session);
			bind(socket, session, host);
			// The table exists once it is stored; what the host sends meanwhile waits behind this write.
			inOrder(session, () =>
				store(
					session,
					() => storage?.saveMeta(session.sessionId, metaOf(session)),
					() => {
						socket.emit('sessionCreated', joinPayload(session, host, false, secret));
						if (user?.person) accounts?.people?.addTable(user.id, session.sessionId);
					},
					() => {
						sessions.delete(session.sessionId);
						writers.delete(session.sessionId);
						unbind(socket);
						sendError('The portal could not be saved. Try again in a moment.');
					}
				)
			);
		});

		on('joinSession', (data) => {
			if (socket.data.sessionId) return sendError('Already in a session.');
			const wait = addressWait(joinBuckets, lim.joinSession, address());
			if (wait) return tooFast('joinSession', wait);
			const sessionId = typeof data?.sessionId === 'string' ? data.sessionId : '';
			whenLoaded(socket, sessionId, (session) => {
				if (socket.data.sessionId) return sendError('Already in a session.');
				// The seats of a table the API opened are the site's to make.
				if (!session || session.api) return sendError('Invalid portal ID');
				const user = users.get(socket);
				const seat = user ? seatOf(session, user.id) : undefined;
				if (!seat) {
					let others = 0;
					for (const p of session.players.values()) if (!p.host) others += 1;
					if (others >= MAX_PLAYERS) return sendError('This session is full.');
				}
				const playerName = user ? user.name : cleanName(data?.player?.name);
				if (!playerName) return sendError('A name of 1 to 60 characters is required.');
				if (!seat && user?.person && listFull(user.id)) return sendError(LIST_FULL);

				const announce = (/** @type {PlayerRecord} */ player, /** @type {string|undefined} */ secret) => {
					bind(socket, session, player);
					if (user?.person) accounts?.people?.addTable(user.id, session.sessionId);
					socket.emit('sessionJoined', joinPayload(session, player, secret === undefined, secret));
					socket.to(session.sessionId).emit('playersUpdated', {
						sessionId: session.sessionId,
						...playersView(session)
					});
				};
				if (seat) return announce(seat, undefined);
				// A new seat is stored before the player is told they have it.
				const secret = newSecret();
				const player = newPlayer(playerName, false, user?.id ?? null, secret);
				inOrder(session, () => {
					if (session.sittingEnded) return sendError('Invalid portal ID');
					// The user's other tab may have been given a seat meanwhile: it is theirs too.
					const given = user ? seatOf(session, user.id) : undefined;
					if (given) return socket.connected && !socket.data.sessionId ? announce(given, undefined) : undefined;
					let others = 0;
					for (const p of session.players.values()) if (!p.host) others += 1;
					if (others >= MAX_PLAYERS) return sendError('This session is full.');
					return store(
						session,
						() => storage?.saveMeta(session.sessionId, metaOf(session, { players: [...session.players.values(), player] })),
						() => {
							session.players.set(player.id, player);
							if (socket.connected && !socket.data.sessionId) announce(player, secret);
						},
						() => sendError('You could not be seated. Try again in a moment.')
					);
				});
			});
		});

		on('leaveSession', (ack) => {
			const ctx = context(socket);
			if (!ctx) {
				if (rejoining.has(socket)) leftWhileLoading.add(socket);
				leaveLater(socket);
			} else return leave(socket, ctx.session, ctx.player, undefined, () => reply(ack, undefined));
			reply(ack, undefined); // handled: what the hub sends after this answers what the page did after the Leave
		});

		/** A caller for the seat this socket is bound to. @param {{ session: SessionRecord, player: PlayerRecord }} ctx @returns {Caller} */
		const callerOf = ({ session, player }) => seatCaller(session, player, socket.data.person ?? null);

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
				if (!ctx) return reply(ack, { ok: false, error: 'Not in a session.' });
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

		on('postCommand', (payload, ack) => {
			const ctx = context(socket);
			if (!ctx) return reply(ack, { ok: false, error: 'Not in a session.' });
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
			if (typeof payload.sitting !== 'string' || typeof payload.generation !== 'string') {
				return reply(ack, withToken({ ok: false, error: 'A command names its sitting and generation.' }));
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
					return answer({ ok: false, error: 'That sitting has ended.', code: endedCode(session, payload.sitting) });
				}
				if (session.paused) return answer({ ok: false, error: 'The sitting is paused.', code: CODES.sittingPaused });
				if (payload.generation !== session.generationId) {
					return answer({ ok: false, error: 'That generation is over: the table was resumed.', code: CODES.staleGeneration });
				}
				const wait = seatWait(player, 'command', player.host ? lim.hostCommands : lim.playerCommands);
				if (wait) return answer(refusal(wait));
				if (!isPlainObject(data) || typeof data.commandType !== 'string') {
					return answer({ ok: false, error: 'Invalid command.' });
				}

				const nodes = countJsonNodes(data, MAX_JSON_DEPTH);
				if (nodes < 0) {
					return answer({ ok: false, error: 'Invalid command.' });
				}
				if (!player.host && JSON.stringify(data).length > MAX_PLAYER_COMMAND_JSON) {
					return answer({ ok: false, error: 'That command is too large.' });
				}

				const judged = interpret(session, player, data);
				if (!judged.ok) return answer({ ok: false, error: judged.error });
				const board = boardFiles(session);
				const unfiled = pictureRefusal(data, session.files, takenFiles(session), board, player.host ? undefined : (id) => board.has(id) || session.files.get(id)?.by !== undefined);
				if (unfiled) return answer({ ok: false, error: unfiled });

				/** @type {Command} */
				const command = { id: session.lastId + 1, playerId: player.id, clientId, seq, data };
				const size = jsonBytes(command);
				// Parsed data costs far more memory than its JSON length when it is many tiny nodes.
				const cost = costOf(size, nodes);
				if (session.commands.length >= maxCommands) {
					wantCompaction([session], cost);
					return answer({
						ok: false,
						error: 'This session has reached its command limit; no more changes can be saved.'
					});
				}
				if (session.logBytes + cost > boundOf(session)) {
					wantCompaction([session], cost);
					return answer({
						ok: false,
						error: 'This session has reached its size limit; no more changes can be saved.'
					});
				}
				const full = overTotal(session, cost);
				if (full) {
					wantCompaction(full === 'total' ? sessions.values() : [...sessions.values()].filter((s) => s.address === session.address), cost);
					return answer({ ok: false, error: 'This server has no room for more changes right now.' });
				}
				const share = player.host ? null : shareOf(session, player);
				if (share && (share.count >= maxCommands * lim.playerShare || share.cost + cost > maxLogBytes * lim.playerShare)) {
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
					() => storage?.appendCommand(session.sessionId, command),
					() => {
						session.commands.push(command);
						session.commandSizes.push(size);
						session.commandCosts.push(cost);
						session.lastId = command.id;
						session.logBytes += cost;
						if (share) {
							share.count += 1;
							share.cost += cost;
						}
						try {
							socket.to(session.sessionId).emit('newCommand', command);
						} catch (e) {
							console.error('Portal broadcast failed', e);
						}
						applyAccepted(session, player, judged);
						answer({ ok: true, id: command.id });
						persist(session);
						if (tokenKey(session) !== tokensBefore) broadcastPlayers(session);
						if (session.commands.length === compactAfterCommands + 1 && !session.wanted) tellHostSnapshotWanted(session);
					},
					() => answer({ ok: false, error: 'That change could not be saved. Try again.' })
				);
			}, player);
		});

		/**
		 * The host changes the fog; everyone, the host's other tabs and this one included, is told once it is stored.
		 * @param {string} event
		 * @param {(session: SessionRecord, payload: unknown) => { error: string } | { change: Record<string, any>, fog: { op: Record<string, any>, size: number }[], fogBytes: number }} apply - decides; changes nothing
		 */
		const onFog = (event, apply) =>
			on(event, (...args) => {
				const ack = args.at(-1); // fogUndo and fogClear carry no payload, so the ack comes first
				const ctx = context(socket);
				if (!ctx) return reply(ack, { ok: false, error: 'Not in a session.' });
				if (!ctx.player.host) return reply(ack, { ok: false, error: 'Only the host can change the fog.' });
				const wait = seatWait(ctx.player, 'fog', lim.fog);
				if (wait) return reply(ack, refusal(wait));
				const { session } = ctx;
				inOrder(session, () => {
					// A frozen sitting's export must stay the bytes its record names: an API table's fog waits for the Resume too.
					if (session.paused || (session.api && session.sittingEnded)) return reply(ack, { ok: false, error: 'The sitting is paused.', code: frozenCode(session) });
					const result = apply(session, args[0]);
					if ('error' in result) return reply(ack, { ok: false, error: result.error });
					return store(
						session,
						() => storage?.saveMeta(session.sessionId, metaOf(session, { fog: result.fog })),
						() => {
							session.fog = result.fog;
							session.fogBytes = result.fogBytes;
							io.to(session.sessionId).emit('fogChanged', result.change);
							reply(ack, { ok: true });
						},
						() => reply(ack, { ok: false, error: 'That change could not be saved. Try again.' })
					);
				});
			});

		onFog('fogAdd', (session, payload) => {
			const op = cleanFogOp(payload);
			if (!op) return { error: 'That is not a fog operation.' };
			const size = JSON.stringify(op).length;
			if (session.fog.length >= MAX_FOG_OPS || session.fogBytes + fogCost(size) > MAX_FOG_JSON) {
				return { error: 'The fog has reached its size limit. Clear the fog to start again.' };
			}
			return { change: { type: 'add', op }, fog: [...session.fog, { op, size }], fogBytes: session.fogBytes + fogCost(size) };
		});

		onFog('fogUndo', (session) => {
			const last = session.fog.at(-1);
			if (!last) return { error: 'There is no fog to undo.' };
			return { change: { type: 'undo' }, fog: session.fog.slice(0, -1), fogBytes: session.fogBytes - fogCost(last.size) };
		});

		onFog('fogClear', () => ({ change: { type: 'clear' }, fog: [], fogBytes: 0 }));

		// The host changes items; the commands name their operation, sitting and generation (see `writeOp`).
		// A picture is a file: put by one command (the browser sends the bytes) and read, for one seat, as the table's audiences allow.
		through('filePut', 'files.put', (payload, session) => ({
			op: typeof payload.op === 'string' ? payload.op : newOpaqueId(),
			sitting: session.sittingId,
			generation: session.generationId,
			file: payload.file,
			type: payload.type,
			bytes: payload.bytes instanceof ArrayBuffer ? Buffer.from(payload.bytes) : payload.bytes
		}));
		through('fileGet', 'files.get', (payload) => ({ file: payload.file }));
		through('itemPut', 'items.put');
		through('itemAudience', 'items.audience');
		through('itemUpdate', 'items.update');
		through('itemDelete', 'items.delete');
		// A seat's owner corrects a tracked value of a participation of its own.
		through('valuesCorrect', 'values.correct');
		// A seat takes an action of the table's rule set on a participation; the rule set says who may and computes the result.
		through('actionUse', 'actions.use');

		on('commandsSince', (sinceId, ack) => {
			const ctx = context(socket);
			const wait = ctx ? seatWait(ctx.player, 'read', lim.reads) : 0;
			if (wait) return reply(ack, refusal(wait));
			if (!ctx || !Number.isInteger(sinceId) || sinceId < 0) {
				return reply(ack, { commands: [], hasMore: false });
			}
			const { commands, commandSizes, snapshot } = ctx.session;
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
			const wait = ctx ? seatWait(ctx.player, 'read', lim.reads) : 0;
			if (wait) return reply(ack, refusal(wait));
			const snapshot = ctx?.session.snapshot;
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
			if (!ctx || !ctx.player.host) {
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
			if (session.api && (session.paused || session.sittingEnded)) return refuse('The sitting is paused.', { code: frozenCode(session) });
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
				if (upload.cost > boundOf(session)) return fail('This session has reached its size limit; the snapshot is too large.');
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
				if (session.api && (session.paused || session.sittingEnded)) return refuse('The sitting is paused.', { code: frozenCode(session) });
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
					return refuse('This session has reached its size limit; the snapshot is too large.');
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

		on('requestDiceRoll', (data) => {
			const ctx = context(socket);
			if (!ctx) return sendError('Not in a session.');
			const { session, player } = ctx;
			const wait = seatWait(player, 'dice', lim.diceRolls);
			if (wait) return tooFast('requestDiceRoll', wait);
			inOrder(session, () => {
				if (session.paused) return sendError('The sitting is paused.', { code: CODES.sittingPaused });
				if (session.api && session.sittingEnded) return sendError('The sitting has ended.', { code: CODES.sittingEnded });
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
						rolled = parsed;
					} catch (e) {
						console.error('Portal dice rules failed', e);
						return sendError('The dice rules could not roll that.');
					}
				}
				const values = [];
				for (let i = 0; i < rolled.count; i++) values.push(randomInt(1, rolled.sides + 1));
				const result = `${rolled.expression}@${values.join(',')}`;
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
						if (countJsonNodes(newState, 8) < 0 || JSON.stringify(newState ?? null).length > MAX_STATE_JSON) {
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
						if (JSON.stringify(data.diceTheme).length <= MAX_DICE_THEME_JSON) {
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
					const added = recordLine(session, records, { seq, op: newOpaqueId(), actor: actorOf(callerOf(ctx)), type: 'dice.roll', data: { expression: rolled.expression, result } });
					if (!added) {
						const flagged = reductionsOnlyIn(session, records);
						const full = () => sendError(RECORD_FULL, { code: CODES.recordFull });
						if (flagged === records) return full();
						return store(session, () => storage?.saveMeta(session.sessionId, metaOf(session, { records: flagged })), () => { session.records = flagged; full(); }, full);
					}
					({ line, records } = added);
				}
				return store(
					session,
					async () => {
						if (line) await storage?.appendRecord?.(session.sessionId, session.sittingId, [line]);
						await storage?.saveMeta(session.sessionId, metaOf(session, { diceRolls, records, ...(line ? { seq } : {}), players: [...session.players.values()].map((p) => (p === player ? { ...p, diceState: nextState } : p)) }));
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

		on('sendChat', (data) => {
			const ctx = context(socket);
			if (!ctx) return sendError('Not in a session.');
			const { session, player } = ctx;
			const wait = seatWait(player, 'chat', lim.chat);
			if (wait) return tooFast('sendChat', wait);
			inOrder(session, () => {
				if (session.paused) return sendError('The sitting is paused.', { code: CODES.sittingPaused });
				const to = recipientsOf(session, player, data?.to);
				if (to && 'error' in to) return sendError(to.error);
				const text = typeof data?.text === 'string' ? data.text.trim() : '';
				if (text.length < 1 || text.length > MAX_CHAT_LENGTH) {
					return sendError(`A message is 1 to ${MAX_CHAT_LENGTH} characters.`);
				}
				/** @type {ChatMessage} */
				const message = {
					id: to ? newOpaqueId() : session.chatId + 1,
					playerId: player.id,
					playerName: player.name,
					text,
					at: feedTime(session),
					...(to ? { to } : {})
				};
				const chat = trimFeed([...session.chat, message], MAX_CHAT_MESSAGES, session.players);
				const chatId = to ? session.chatId : /** @type {number} */ (message.id);
				return store(
					session,
					() => storage?.saveMeta(session.sessionId, metaOf(session, { chat, chatId })),
					() => {
						session.chat = chat;
						session.chatId = chatId;
						sendWhere(session, 'chatMessage', message, (seat) => isForSeat(seat, message));
					},
					() => sendError('That message could not be saved. Try again.')
				);
			});
		});

		// Socket.IO stores the rooms of a lost connection right after this event, and replays to a recovered one
		// what was sent to them meanwhile. A session is never part of that: it leaves the room first, and the
		// handshake binds the connection to its seat again (and sends what it missed) or does not.
		socket.on('disconnecting', () => {
			try {
				const sessionId = socket.data.sessionId;
				if (typeof sessionId === 'string') socket.leave(sessionId);
			} catch (e) {
				console.error('Portal disconnect failed', e);
			}
		});

		socket.on('disconnect', () => {
			try {
				const sessionId = socket.data.sessionId;
				const session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
				const player = session?.players.get(socket.data.playerId);
				delete socket.data.sessionId;
				delete socket.data.playerId;
				if (!session || !player) return;
				if (session.upload?.socket === socket) session.upload = null;
				player.connections = Math.max(0, player.connections - 1);
				if (player.connections === 0) broadcastPlayers(session);
				// The last seat leaving is activity, stored so that a restart does not lose a sitting played without writes.
				if (session.api && !hasBoundSockets(session)) persistMeta(session);
				startEmptyTimerIfNeeded(session);
			} catch (e) {
				console.error('Portal disconnect failed', e);
			}
		});
	});

	/**
	 * Section 8's two sweeps, through the same commands anyone else would send: a sitting with no activity for the table's
	 * `autoEndDays` ends (as the operator's End), and a table with no activity for its `autoDeleteDays` is deleted (as the
	 * operator's Delete). Activity is anything stored of the table (`activeAt`: a write, a message, a roll, the last seat
	 * leaving) or a seat being there now. A table with an ended sitting whose record is not acknowledged is never deleted:
	 * the record is kept until it is, also when the Portal ended the sitting by itself (section 4).
	 * @param {number} [now]
	 * @returns {Promise<{ ended: string[], deleted: string[] }>}
	 */
	async function sweep(now = Date.now()) {
		await ready;
		const operator = /** @type {Caller} */ ({ kind: 'operator' });
		const done = { ended: /** @type {string[]} */ ([]), deleted: /** @type {string[]} */ ([]) };
		for (const room of [...admin.rooms.keys()]) {
			const session = await fetchSession(room).catch(() => null);
			if (!session || hasBoundSockets(session)) continue;
			const idle = now - session.activeAt;
			if (session.autoEndDays && !session.closed && !session.sittingEnded && idle > session.autoEndDays * DAY_MS) {
				const ended = await api('sittings.change', operator, { room, op: `auto-${newOpaqueId()}`, sitting: session.sittingId, generation: session.generationId, state: 'ended' });
				if (ended.ok !== false) done.ended.push(room);
			} else if (session.autoDeleteDays && idle > session.autoDeleteDays * DAY_MS && ![...session.records.values()].some((r) => r.state === 'ended')) {
				if ((await api('rooms.delete', operator, { room })).ok) done.deleted.push(room);
			}
		}
		return done;
	}
	setInterval(() => sweep().catch((e) => console.error('Portal sweep failed', e)), 60 * 60 * 1000).unref();

	const call = (/** @type {string} */ name) => (/** @type {Caller} */ caller, /** @type {Record<string, any>} */ params) => api(name, caller, params);
	const sittingTo = (/** @type {"paused"|"active"|"ended"} */ to) => (/** @type {Caller} */ caller, /** @type {Record<string, any>} */ params) => api('sittings.change', caller, { ...params, state: to });

	/** The HTTP layer: `(Request) => Promise<Response>`, for a SvelteKit `+server` file or Node's http server. */
	/**
	 * Whether a caller may send a picture (`files.put`) or a whole room (`rooms.import`) to a table, asked by the HTTP handler
	 * before it reads a body that large: the role, and the table's owner where the table exists. What else the command
	 * needs is checked once the body is read.
	 * @param {string} command @param {Caller} caller @param {string} room
	 */
	async function mayUpload(command, caller, room) {
		await ready;
		const session = typeof room === 'string' && ID_PATTERN.test(room) ? await fetchSession(room) : null;
		if (command === 'rooms.import' && !session) return authorize(caller, command);
		return authorize(caller, command, { room: session && roomAbout(session) });
	}
	// A sign-in from the built-in screens is limited by address as a join is: a sign-in replaces the oldest when the handler holds
	// as many as it keeps, so this bounds how fast anyone can push others out. No address known: no limit to share.
	/** @type {Map<string, Bucket>} */
	const signInBuckets = new Map();
	const signInWait = (/** @type {Headers} */ headers, /** @type {string|undefined} */ remote) => {
		const address = addressOf(/** @type {any} */ ({ handshake: { headers: Object.fromEntries(headers), address: remote } }));
		return address && address !== 'undefined' ? addressWait(signInBuckets, lim.joinSession, address) : 0;
	};
	/** The sign-in's two navigations, made once the data folder is read; only an address under `/accounts` waits for it. @type {ReturnType<typeof createAccountRoutes>|null} */
	let accountRoutesOf = null;
	const accountRoutes = async (/** @type {Request} */ request, /** @type {string[]} */ parts, /** @type {any} */ where) => {
		if (parts[0] !== 'accounts') return null;
		await ready;
		accountRoutesOf ??= createAccountRoutes({ accounts: /** @type {any} */ (accounts), signInWait });
		return accountRoutesOf(request, parts, where);
	};
	const handler = createApiHandler({ api, identify, mayUpload, signInWait, signIns, operatorHeader: () => `Bearer ${admin.operatorKey}`, accountRoutes, importBytes: importLimit(maxLogBytes), portal: () => ({ portal: admin.portalId, version: '0.1.0', contract: CONTRACT, whoMayOpen: options.whoMayOpen ?? 'anyone', accounts: accounts?.on() ?? [], ruleSets: [...ruleSets.values()].map(({ name, version }) => ({ name, version })) }) });

	return {
		version: '0.1.0',
		io,
		flush: async () => {
			await flush();
			await adminTail;
		},
		/** Resolves when the keys are read. Await it before `operatorKey`. */
		ready,
		/** The operator key, kept in the storage's folder (`operator` callers present it as `Authorization: Bearer <key>`). */
		get operatorKey() {
			return admin.operatorKey;
		},
		/** This Portal's id, which a seat ticket names. */
		get portalId() {
			return admin.portalId;
		},
		identify,
		handler,
		sweep,
		/** The same commands as the HTTP routes, as functions: `(caller, params) => answer`. `caller` comes from `identify` or `callers`. */
		api: {
			rooms: { list: call('rooms.list'), put: call('rooms.put'), get: call('rooms.get'), events: call('events.read'), delete: call('rooms.delete') },
			sittings: { start: call('sittings.start'), pause: sittingTo('paused'), resume: sittingTo('active'), end: sittingTo('ended') },
			seats: { put: call('seats.put'), delete: call('seats.delete'), invite: call('seats.invite') },
			items: { put: call('items.put'), audience: call('items.audience'), update: call('items.update'), delete: call('items.delete'), give: call('items.give') },
			targets: { put: call('targets.put'), delete: call('targets.delete'), audience: call('targets.audience') },
			values: { correct: call('values.correct') },
			actions: { use: call('actions.use') },
			sites: { create: call('sites.create'), list: call('sites.list'), revoke: call('sites.revoke') }
		},
		/** Callers this process may name itself: the code that imports the Portal is trusted. */
		callers: {
			operator: /** @type {Caller} */ ({ kind: 'operator' }),
			/** @param {string} site */
			site: (site) => /** @type {Caller} */ ({ kind: 'site', site })
		}
	};
}
