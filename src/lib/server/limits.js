/**
 * The hub's fixed limits: the numbers a table, a seat, a command and a board are held to. The `limits` option's defaults and its
 * check are in `limitsOption.js`.
 */

import { MAX_TABLES } from './accounts/people.js';

/** What a session id must look like; it is a storage key and a directory name. */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/;
/** The longest a table may be left alone before it is ended or deleted by itself: ten years of days. */
export const MAX_AUTO_DAYS = 3650;
export const SETTING_NAMES = ['invites', 'privateForGuests', 'autoEndDays', 'autoDeleteDays'];
export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_EMPTY_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const DEFAULT_MAX_COMMANDS = 10000;
export const DEFAULT_COMPACT_AFTER_COMMANDS = 2000;
/** Charged against `maxLogBytes` for every element id the hub remembers, on top of the id's length. */
export const ENTRY_COST = 64;
/** A load that has not settled after this long is answered as failed, and the next request loads again. */
export const LOAD_TIMEOUT_MS = 10000;
/** How long after a failed removal from storage it is tried again. */
export const REMOVE_RETRY_MS = 30000;
/** How long a room export being downloaded holds the one slot for exports and imports: a download not taken by then fails. */
export const MOVE_HOLD_MS = 10 * 60 * 1000;
/** How many deleted browser tables the hub remembers, the newest first, to tell a join that its table was deleted. */
export const MAX_ENDED_TABLES = 10000;
export const MAX_NAME_LENGTH = 60;
export const MAX_USER_ID_LENGTH = 128;
export const MAX_CLIENT_ID_LENGTH = 64;
/** How many client ids a seat remembers sequence numbers for; the least recently used goes first. */
export const MAX_CLIENT_IDS_PER_SEAT = 16;
export const RESERVE_MISSING = 'The session\u2019s record has no room left for the changes the table still needs: end the session (or close the table); it cannot be resumed.';
export const RECORD_FULL = 'This session\u2019s record is full: end the session.';
/** How many of a seat's commands, pauses and resumes may wait for the session's writes; beyond it they are refused at once. */
export const MAX_WAITING_PER_SEAT = 16;
export const MAX_DICE_ROLLS = 50;
export const MAX_CHAT_MESSAGES = 100;
export const MAX_CHAT_LENGTH = 500;
export const MAX_DICE_THEME_JSON = 2048;
export const MAX_COMMAND_DEPTH = 8;
export const MAX_JSON_DEPTH = 64;
export const DEFAULT_MAX_LOG_BYTES = 16 * 1024 * 1024;
export const MAX_PLAYERS = 64;
/**
 * How many z-index classes a table's connected pages are given (`zSlot`): each page makes the z-index of the elements it adds a
 * whole number in its own class (z = zSlot mod Z_SLOTS), so two pages never add two elements at one z. At least the hub's
 * default limit of connections (2000, `limitsOption.js`).
 */
export const Z_SLOTS = 2048;
/** What a person whose list of tables is full is told when they open or join one more. */
export const LIST_FULL = `You have as many tables as one person may keep (${MAX_TABLES}). Ask the operator to delete the ones you no longer need.`;
/** The most seats one `account.claim` names. */
export const MAX_CLAIMS = 50;
export const MAX_PLAYER_COMMAND_JSON = 1000000;
export const PAGE_BYTES = 8 * 1024 * 1024;
export const MAX_ELEMENT_ID_LENGTH = 128;
export const MAX_Z_INDEX = 1e9;
export const MAX_UNION_COMMANDS = 8;
export const MAX_DESCRIPTION_LENGTH = 200;
export const MAX_LOAD_SAVE_DATA_JSON = 256;
/**
 * Charged per node on top of the JSON length. Measured: JSON.parse output kept alive costs 15 to 37
 * bytes more than its JSON for a node in a small array or object or a short string, and up to 61 for
 * an empty object (V8 gives it room for four properties). 64 covers every shape measured.
 */
export const NODE_COST = 64;
export const MAX_FOG_OPS = 1000;
export const MAX_FOG_POINTS = 2000;
export const MAX_RULESET_TEXT = 200;
export const MAX_STATE_JSON = 1000;
export const TOKEN_KIND = 'image-component';

/**
 * The contract version this Portal keeps (design section 8): a table opened, changed or imported with `settings.contract` above
 * it needs a feature this Portal lacks, and is refused before anyone joins. `GET /portal` answers it.
 */
export const CONTRACT = 2;
/** This package's version, as package.json says (a test holds the two equal). */
export const VERSION = '0.1.5';
