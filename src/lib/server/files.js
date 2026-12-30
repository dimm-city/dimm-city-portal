/**
 * Files: the pictures an item, a participation's sheet or its basics refer to (design section 7). A file follows
 * everything that refers to it: a seat may read it when it may see at least one thing that names it, and nobody else may.
 * `mayReadFile` is asked for each request, so a hidden item, a narrowed audience or a departure stops it at once.
 */

import { maySee } from './items.js';
import { basicsFiles, mayRead, targetFiles } from './targets.js';

import { MAX_FILE_BYTES, MAX_FILES, MAX_TABLE_FILE_BYTES, megabytes } from '../fileLimits.js';

export { MAX_FILE_BYTES, MAX_FILES, MAX_TABLE_FILE_BYTES };
/**
 * What a player seat may hold on the board that is shown: the picture of its own token, replaced rather than kept (a put frees the seat's
 * earlier pictures that nothing names any more), so 3 covers a token changed twice before the host's canvas is compacted. The players' files together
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

/** Whether bytes are a picture of the type given, within the size of one file. @param {unknown} type @param {unknown} bytes */
export const isPicture = (type, bytes) =>
	typeof type === 'string' && Object.hasOwn(MAGIC, type) && Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_FILE_BYTES && MAGIC[type](bytes);

/** What a refused file is told: the types and the size of one file, from the constants. */
export const PICTURE_REFUSAL = `A file is a PNG, JPEG, WebP or GIF picture of at most ${megabytes(MAX_FILE_BYTES)}.`;
/** What a put past the table's files is told. */
export const TABLE_FILES_REFUSAL = `The table\u2019s files may be ${megabytes(MAX_TABLE_FILE_BYTES)} in all.`;
/** What a put past the players' share is told. @param {number} files @param {number} bytes */
export const playersFilesRefusal = (files, bytes) => `The players\u2019 pictures at this table are at their limit (${files} files, ${megabytes(bytes)} in all).`;

/** The files an item names. @param {{ files?: string[] }} item */
export const itemFiles = (item) => item.files ?? [];

/**
 * The board's files and the protected files are disjoint (design section 7): a file any item names, or any participation's copy
 * or basics, is protected, so no board command or snapshot may name it and a reveal is an item's Show. The files such things name.
 * @param {Iterable<import('./items.js').Item>} items @param {Iterable<import('./targets.js').Target>} targets
 */
export function protectedFiles(items, targets) {
	const out = new Set();
	for (const item of items) for (const f of itemFiles(item)) out.add(f);
	for (const t of targets) for (const f of targetFiles(t)) out.add(f);
	return out;
}

/**
 * The files a fresh Start retires: those only the ended sitting's participations named (copy and basics), that no item names.
 * They leave the table with the sitting; an item's file stays, protected by the item. A file the board names too (an overlap only
 * a table stored before the board and the protected files were kept disjoint can hold) goes as well: kept, nothing would protect
 * it any more and every seat would read it as board material.
 * @param {Iterable<import('./items.js').Item>} items @param {Iterable<import('./targets.js').Target>} oldTargets @param {{ has: (id: string) => boolean }} files
 * @returns {string[]}
 */
export function retiredFiles(items, oldTargets, files) {
	const kept = protectedFiles(items, []);
	const out = new Set();
	for (const t of oldTargets) for (const f of targetFiles(t)) if (files.has(f) && !kept.has(f)) out.add(f);
	return [...out];
}

/** Why an item or a participation may not name these files, or null: the board (its log or its snapshot) names one. @param {Iterable<string>} files @param {Set<string>} board */
export function boardNamesRefusal(files, board) {
	for (const f of files) {
		if (board.has(f)) {
			return 'The board names that file, and a file the board names cannot also belong to an item or a participation: put the picture as a file of its own. If the board only named it before, it is free once the host\u2019s canvas is next saved.';
		}
	}
	return null;
}

/**
 * Whether a seat may read a file now: a protected file (one an item or a participation names) by its audiences alone: the host and
 * a seat in the audience of an item that names it; any seat, for a present participation's basics; the host and the audience of a present
 * participation's copy, for the copy's files. A participation that has left grants nothing, to the host seat either. A file nothing names is board material and every seat reads it when the board names it.
 * @param {import('./targets.js').Viewer} viewer
 * @param {string} id
 * @param {{ items: Iterable<import('./items.js').Item>, targets: Iterable<import('./targets.js').Target>, board: Set<string> }} table
 */
export function mayReadFile(viewer, id, { items, targets, board }) {
	let named = false;
	for (const item of items) {
		if (!itemFiles(item).includes(id)) continue;
		named = true;
		if (maySee(viewer, item)) return true;
	}
	for (const t of targets) {
		if (targetFiles(t).includes(id)) named = true;
		// A participation that has left authorizes nothing, though the files it names stay protected.
		if (t.state !== 'present') continue;
		if (basicsFiles(t.basics).includes(id)) return true;
		if (t.sheet?.files.includes(id) && (viewer.host || mayRead(viewer, t))) return true;
	}
	return !named && board.has(id);
}
