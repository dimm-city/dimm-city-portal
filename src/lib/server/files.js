/**
 * Files: the pictures an item, a participation's frozen copy or its basics refer to (design section 7). A file follows
 * everything that refers to it: a seat may read it when it may see at least one thing that names it, and nobody else may.
 * `mayReadFile` is asked for each request, so a hidden item, a narrowed audience or a departure stops it at once.
 */

import { maySee } from './items.js';
import { basicsFiles, mayRead } from './targets.js';

export const MAX_FILE_BYTES = 1_000_000;
export const MAX_FILES = 100;
export const MAX_TABLE_FILE_BYTES = 20_000_000;
/**
 * What a player seat may hold: the picture of its own token, replaced rather than kept (a put frees the seat's earlier pictures that
 * nothing names any more), so 3 covers a token changed twice before the host's canvas is compacted. The players' files together
 * are at most half of the table's, so the host always has the other half.
 */
export const MAX_PLAYER_FILES = 3;
export const MAX_PLAYERS_FILES = MAX_FILES / 2;
export const MAX_PLAYERS_FILE_BYTES = MAX_TABLE_FILE_BYTES / 2;
export const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** What each type begins with, so a file is the picture it says it is. */
const MAGIC = /** @type {Record<string, (b: Buffer) => boolean>} */ ({
	'image/png': (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
	'image/jpeg': (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
	'image/gif': (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
	'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
});

/** Whether bytes are a picture of the type given. @param {unknown} type @param {unknown} bytes */
export const isPicture = (type, bytes) => typeof type === 'string' && Object.hasOwn(MAGIC, type) && Buffer.isBuffer(bytes) && bytes.length > 0 && MAGIC[type](bytes);

/** The files an item names. @param {{ files?: string[] }} item */
export const itemFiles = (item) => item.files ?? [];

/**
 * Whether a seat may read a file now: the host and a seat in the audience of an item that names it; any seat, for a
 * participation's basics and for a picture the board names (the board is shared); the host and the audience of a present
 * participation's copy, for the copy's files.
 * @param {import('./targets.js').Viewer} viewer
 * @param {string} id
 * @param {{ items: Iterable<import('./items.js').Item>, targets: Iterable<import('./targets.js').Target>, board: Set<string> }} table
 */
export function mayReadFile(viewer, id, { items, targets, board }) {
	if (board.has(id)) return true;
	for (const item of items) if (itemFiles(item).includes(id) && maySee(viewer, item)) return true;
	for (const t of targets) {
		if (basicsFiles(t.basics).includes(id)) return true;
		if (t.sheet?.files.includes(id) && (viewer.host || (t.state === 'present' && mayRead(viewer, t)))) return true;
	}
	return false;
}
