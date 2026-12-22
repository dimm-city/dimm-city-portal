/**
 * A `storage` for the hub (see `createPortalServer`) that keeps each session in a directory of its own:
 * `meta.json`, a file for each part of the metadata (`<part>.<n>.json`, `META_PARTS`), `snapshot.json` and `commands.ndjson`;
 * an API table also `files/<file>` and `records/<sitting>.ndjson`.
 */

import { createReadStream, mkdirSync } from 'node:fs';
import { chmod, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { readSignIns, writeSignIns } from './signins.js';
import { META_PARTS } from './writers.js';

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/;
const FILES = ['meta.json', 'snapshot.json', 'commands.ndjson'];
const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const DEFAULT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * @param {string} directory - where the sessions are kept; made if it does not exist
 * @param {{ retentionMs?: number }} [options] - `retentionMs`: how long a session may sit unchanged before it is deleted (30 days)
 */
export function createFileStorage(directory, { retentionMs = DEFAULT_RETENTION_MS } = {}) {
	mkdirSync(directory, { recursive: true });

	/** The session's directory. An id that is not a plain 16 character id never gets a path. @param {string} id */
	const dirOf = (id) => {
		if (typeof id !== 'string' || !SESSION_ID_PATTERN.test(id)) throw new Error('Invalid session id');
		return path.join(directory, id);
	};

	// A write the hub confirms is on the disk, not only in the system's cache: each file is synced before it is renamed or
	// answered, and its folder after a rename or a new entry, so a power loss keeps what was confirmed.

	/** Sync a folder, so its entries (a rename, a new file) are on the disk. @param {string} dir */
	async function syncDir(dir) {
		const handle = await open(dir, 'r');
		try {
			await handle.sync();
		} finally {
			await handle.close();
		}
	}

	/** Make a folder and the ones above it; a folder made is synced into its parent. @param {string} dir */
	async function makeDir(dir) {
		const made = await mkdir(dir, { recursive: true });
		if (made) await syncDir(path.dirname(made));
	}

	/** Write a file whole and sync it. @param {string} file @param {string|Buffer} data @param {number} [mode] */
	async function writeSynced(file, data, mode) {
		const handle = await open(file, 'w', mode);
		try {
			await handle.writeFile(data);
			await handle.sync();
		} finally {
			await handle.close();
		}
	}

	/** Append to a file and sync it; a file this makes is synced into its folder. @param {string} file @param {string} data */
	async function appendSynced(file, data) {
		const handle = await open(file, 'a');
		let made = false;
		try {
			made = (await handle.stat()).size === 0;
			await handle.writeFile(data);
			await handle.sync();
		} finally {
			await handle.close();
		}
		if (made) await syncDir(path.dirname(file));
	}

	/** Put `data` in place of `file` in one step: a synced temporary file, renamed over it, the folder synced. @param {string} file @param {string|Buffer} data @param {number} [mode] */
	async function replaceSynced(file, data, mode) {
		await writeSynced(file + '.tmp', data, mode);
		if (mode !== undefined) await chmod(file + '.tmp', mode);
		await rename(file + '.tmp', file);
		await syncDir(path.dirname(file));
	}

	/** Replace a JSON file in one step. */
	const replace = (/** @type {string} */ file, /** @type {unknown} */ value) => replaceSynced(file, JSON.stringify(value));

	/** @param {string} file */
	async function readJson(file) {
		try {
			return JSON.parse(await readFile(file, 'utf8'));
		} catch (e) {
			if (/** @type {any} */ (e)?.code === 'ENOENT') return null;
			throw e;
		}
	}

	/**
	 * The commands in a log. A line that does not parse (a write cut off by a crash) is skipped.
	 * @param {string} file
	 */
	async function readCommands(file) {
		/** @type {Record<string, any>[]} */
		const commands = [];
		try {
			const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
			for await (const line of lines) {
				try {
					const command = JSON.parse(line);
					if (command && Number.isSafeInteger(command.id)) commands.push(command);
				} catch {
					// A cut-off line, or an empty one.
				}
			}
		} catch (e) {
			if (/** @type {any} */ (e)?.code !== 'ENOENT') throw e;
		}
		return commands;
	}

	/**
	 * The stored tables a browser opened, as their metadata says, for the operator's list: read from the files, never loaded, so a
	 * listing holds no table and keeps none from the sweep (a table opened through the API is listed by the hub's own list of them).
	 */
	async function browserTables() {
		const names = (await readdir(directory).catch(() => /** @type {string[]} */ ([]))).filter((name) => SESSION_ID_PATTERN.test(name));
		const metas = await Promise.all(names.map((name) => readJson(path.join(directory, name, 'meta.json')).catch(() => null)));
		return names.flatMap((id, i) => {
			const m = metas[i];
			return m && m.api !== true ? [{ id, name: m.name, closed: m.closed ?? null, sittingId: m.sittingId, sittingEnded: m.sittingEnded === true, paused: m.paused === true }] : [];
		});
	}

	/** Whether the hub holds a session; given by `setHeld`. Until then nothing is held. @type {(id: string) => boolean} */
	let isHeld = () => false;

	/** Delete every session nobody has changed for `retentionMs`, except the ones the hub holds. */
	async function sweep() {
		for (const name of await readdir(directory).catch(() => /** @type {string[]} */ ([]))) {
			if (!SESSION_ID_PATTERN.test(name)) continue;
			try {
				if (isHeld(name)) continue;
				let newest = (await stat(path.join(directory, name))).mtimeMs;
				for (const file of FILES) {
					const info = await stat(path.join(directory, name, file)).catch(() => null);
					if (info) newest = Math.max(newest, info.mtimeMs);
				}
				// A table a site opened through the API is the site's to delete.
				if (Date.now() - newest > retentionMs && (await readJson(path.join(directory, name, 'meta.json')).catch(() => null))?.api === true) continue;
				if (Date.now() - newest > retentionMs && !isHeld(name)) await rm(path.join(directory, name), { recursive: true, force: true });
			} catch (e) {
				console.error('Portal storage sweep failed', e);
			}
		}
	}

	sweep();
	setInterval(() => sweep(), SWEEP_EVERY_MS).unref();

	return {
		/** The data folder, where accounts (accounts/) keep their own files. */
		directory,
		/** @param {string} id */
		async load(id) {
			const dir = dirOf(id);
			const core = await readJson(path.join(dir, 'meta.json'));
			if (!core) return null;
			const { parts, ...meta } = core;
			// A part `meta.json` names is there: one missing is a table that cannot be read, not one without it.
			for (const [part, n] of Object.entries(parts)) meta[part] = JSON.parse(await readFile(path.join(dir, `${part}.${n}.json`), 'utf8'));
			return {
				meta,
				snapshot: await readJson(path.join(dir, 'snapshot.json')),
				commands: await readCommands(path.join(dir, 'commands.ndjson'))
			};
		},
		/** The small fields of the metadata, no part read: what the sweep and the room list decide from. @param {string} id */
		async loadMeta(id) {
			const core = await readJson(path.join(dirOf(id), 'meta.json'));
			if (!core) return null;
			delete core.parts;
			return core;
		},
		/**
		 * The metadata: each part it carries (`META_PARTS`) in a new file of its own, `<part>.<n>.json`, then `meta.json`, which names
		 * the file of each part, replaced in one step. That rename is the write: a crash before it leaves the files `meta.json` named
		 * before, and a part the write does not carry keeps its file. The files of a part written that `meta.json` no longer names go
		 * after it; that cleanup cannot fail the write, and one a crash left behind goes with the part's next write.
		 * @param {string} id @param {Record<string, any>} meta
		 */
		async saveMeta(id, meta) {
			const dir = dirOf(id);
			await makeDir(dir);
			const file = path.join(dir, 'meta.json');
			/** @type {Record<string, number>} */
			const before = (await readJson(file))?.parts ?? {};
			const parts = { ...before };
			const core = { ...meta };
			for (const part of META_PARTS) {
				if (!(part in meta)) continue;
				parts[part] = (before[part] ?? 0) + 1;
				await writeSynced(path.join(dir, `${part}.${parts[part]}.json`), JSON.stringify(meta[part]));
				delete core[part];
			}
			await replace(file, { ...core, parts });
			const written = META_PARTS.filter((part) => part in meta);
			const stale = (await readdir(dir).catch(() => [])).filter((name) => {
				const [part, n] = name.split('.');
				return written.includes(/** @type {any} */ (part)) && name === `${part}.${n}.json` && Number(n) !== parts[part];
			});
			await Promise.all(stale.map((name) => rm(path.join(dir, name), { force: true }).catch(() => {})));
		},
		/** Each command starts a new line, so a line cut off by a crash cannot swallow the next one. @param {string} id @param {Record<string, any>} command */
		async appendCommand(id, command) {
			const dir = dirOf(id);
			await makeDir(dir);
			await appendSynced(path.join(dir, 'commands.ndjson'), '\n' + JSON.stringify(command));
		},
		/** @param {string} id @param {Record<string, any>} snapshot */
		async saveSnapshot(id, snapshot) {
			const dir = dirOf(id);
			await makeDir(dir);
			await replace(path.join(dir, 'snapshot.json'), snapshot);
			// What the snapshot covers can go. If this part fails or is cut short, loading ignores those commands anyway.
			const log = path.join(dir, 'commands.ndjson');
			const kept = (await readCommands(log)).filter((c) => c.id > snapshot.uptoId);
			await replaceSynced(log, kept.map((c) => '\n' + JSON.stringify(c)).join(''));
		},
		/** A table's file (a picture): its bytes in `files/<name>`, replaced in one step. @param {string} id @param {string} name @param {Buffer} bytes */
		async saveFile(id, name, bytes) {
			const dir = path.join(dirOf(id), 'files');
			if (!FILE_ID_PATTERN.test(name)) throw new Error('Invalid file name');
			await makeDir(dir);
			await replaceSynced(path.join(dir, name), bytes);
		},
		/** @param {string} id @param {string} name @returns {Promise<Buffer|null>} */
		async loadFile(id, name) {
			if (!FILE_ID_PATTERN.test(name)) return null;
			return readFile(path.join(dirOf(id), 'files', name)).catch((e) => (e?.code === 'ENOENT' ? null : Promise.reject(e)));
		},
		/** @param {string} id @param {string} name */
		async removeFile(id, name) {
			if (!FILE_ID_PATTERN.test(name)) return;
			await rm(path.join(dirOf(id), 'files', name), { force: true });
		},
		/**
		 * A sitting's record: its operations appended to `records/<sitting>.ndjson`, each line after a line feed, so a line
		 * cut off by a crash cannot swallow the next one. @param {string} id @param {string} sitting @param {string[]} lines
		 */
		async appendRecord(id, sitting, lines) {
			const dir = path.join(dirOf(id), 'records');
			if (!FILE_ID_PATTERN.test(sitting)) throw new Error('Invalid sitting id');
			await makeDir(dir);
			await appendSynced(path.join(dir, `${sitting}.ndjson`), lines.map((l) => '\n' + l).join(''));
		},
		/** @param {string} id @param {string} sitting @returns {Promise<string|null>} */
		async loadRecord(id, sitting) {
			if (!FILE_ID_PATTERN.test(sitting)) return null;
			return readFile(path.join(dirOf(id), 'records', `${sitting}.ndjson`), 'utf8').catch((e) => (e?.code === 'ENOENT' ? null : Promise.reject(e)));
		},
		/** @param {string} id @param {string} sitting */
		async removeRecord(id, sitting) {
			if (!FILE_ID_PATTERN.test(sitting)) return;
			await rm(path.join(dirOf(id), 'records', `${sitting}.ndjson`), { force: true });
		},
		/** @param {string} id */
		async remove(id) {
			await rm(dirOf(id), { recursive: true, force: true });
		},
		/** What is not about one table: the operator key, the sites' keys (hashed), the ids that are gone for good. */
		loadAdmin: () => readJson(path.join(directory, 'admin.json')),
		/** @param {Record<string, any>} admin */
		async saveAdmin(admin) {
			// The operator key is in this file: only its owner may read it. `mode` applies only when the file is made, so a
			// temporary file left behind by a crash is set again before it takes the key file's place.
			await replaceSynced(path.join(directory, 'admin.json'), JSON.stringify(admin), 0o600);
		},
		/** The operator's sign-ins (hashes and expiries, never a token), in a file of their own beside `admin.json`: `signins.js`. */
		loadSignIns: (/** @type {number} */ now) => readSignIns(directory, now),
		saveSignIns: (/** @type {import('./signins.js').SignInMap} */ map) => writeSignIns(directory, map),
		sweep,
		browserTables,
		/** @param {(id: string) => boolean} held */
		setHeld(held) {
			isHeld = held;
		}
	};
}
