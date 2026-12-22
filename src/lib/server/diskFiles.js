/**
 * Writing the data folder's files. A file's contents are on the disk before any name points at it: a whole file, and a replace's
 * temporary file, are synced before they are named or renamed, so a power loss never leaves a name over a file cut short. `durable`
 * is the one choice: a durable write also syncs its folder after a rename or a new entry (and an append its file), so a power loss
 * keeps the write itself; any other write's new name reaches the disk when the system flushes it, and a power loss may leave the
 * file as it was before. A replace is one step either way: a process that crashes leaves the file before or after it.
 * A write is durable where a site or a host relies on it surviving a power loss (a sitting's Start, Pause, Resume, End and close, a
 * record's lines, a site's or the operator's call, the operator's and the accounts' files, a table's creation, the ids of tables removed); a fog
 * stroke, a board command, a chat message, a roll outside a record and the background writes of names and activity are not.
 */

import { chmod, mkdir, open, rename } from 'node:fs/promises';
import path from 'node:path';

/** Sync a folder, so its entries (a rename, a new file) are on the disk. @param {string} dir */
export async function syncDir(dir) {
	const handle = await open(dir, 'r');
	try {
		await handle.sync();
	} finally {
		await handle.close();
	}
}

/** Make a folder and the ones above it; a folder made is synced into its parent when `durable`. @param {string} dir @param {boolean} durable */
export async function makeDir(dir, durable) {
	const made = await mkdir(dir, { recursive: true });
	if (made && durable) await syncDir(path.dirname(made));
}

/** Write a file whole, synced before it is named anywhere. @param {string} file @param {string|Buffer} data @param {number} [mode] */
export async function writeWhole(file, data, mode) {
	const handle = await open(file, 'w', mode);
	try {
		await handle.writeFile(data);
		await handle.sync();
	} finally {
		await handle.close();
	}
}

/**
 * Append to a file; a file this makes is synced into its folder when `durable`. `synced`: the lines are on the disk before it resolves,
 * as they must be when another file counts them (`durable` implies it). @param {string} file @param {string} data @param {boolean} durable
 * @param {boolean} [synced]
 */
export async function appendTo(file, data, durable, synced = durable) {
	const handle = await open(file, 'a');
	let made = false;
	try {
		made = (await handle.stat()).size === 0;
		await handle.writeFile(data);
		if (synced) await handle.sync();
	} finally {
		await handle.close();
	}
	if (made && durable) await syncDir(path.dirname(file));
}

/**
 * Put `data` in place of `file` in one step: a temporary file, renamed over it. `mode` applies only when a file is made, so it is set
 * again on the temporary file a crash may have left. @param {string} file @param {string|Buffer} data @param {boolean} durable @param {number} [mode]
 */
export async function replaceFile(file, data, durable, mode) {
	await writeWhole(file + '.tmp', data, mode);
	if (mode !== undefined) await chmod(file + '.tmp', mode);
	await rename(file + '.tmp', file);
	if (durable) await syncDir(path.dirname(file));
}
