/**
 * A `storage` for the hub (see `createPortalServer`) that keeps each session in a directory of its own:
 * `meta.json`, a file for each part of the metadata (`<part>.<n>.json`, `META_PARTS`; `itemOps.<n>.ndjson`, a line an operation),
 * `snapshot.json` and `commands.ndjson`; an API table also `files/<file>` and `records/<sitting>.ndjson`.
 */

import { createReadStream, mkdirSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { appendTo, makeDir, replaceFile, writeWhole } from './diskFiles.js';
import { readSignIns, writeSignIns } from './signins.js';
import { META_PARTS } from './writers.js';

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16}$/;
/** The file of a part: the operations remembered (`itemOps`) are a line each, so one more is appended, not the list rewritten. @param {string} part @param {number} n */
const partFile = (part, n) => (part === 'itemOps' ? `${part}.${n}.ndjson` : `${part}.${n}.json`);
const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * @param {string} directory - where the sessions are kept; made if it does not exist. The hub's sweep deletes the tables nobody
 * has used for their `autoDeleteDays` (`createPortalServer`); this storage deletes nothing by itself.
 */
export function createFileStorage(directory) {
	mkdirSync(directory, { recursive: true });
	/**
	 * What this storage last wrote of each table's operations, so the next write that only adds at the end appends: the file's
	 * number, how many lines `meta.json` counts, and the first and last operation ids. Not kept across a restart or a failed write:
	 * the next write then writes the list whole to a new file. @type {Map<string, { n: number, count: number, first: string, last: string }>}
	 */
	const opsWritten = new Map();

	/** The session's directory. An id that is not a plain 16 character id never gets a path. @param {string} id */
	const dirOf = (id) => {
		if (typeof id !== 'string' || !SESSION_ID_PATTERN.test(id)) throw new Error('Invalid session id');
		return path.join(directory, id);
	};

	/** Replace a JSON file in one step. @param {string} file @param {unknown} value @param {boolean} durable */
	const replace = (file, value, durable) => replaceFile(file, JSON.stringify(value), durable);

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
			return m && m.api !== true ? [{ id, name: m.name, closed: m.closed ?? null, sittingId: m.sittingId, sittingEnded: m.sittingEnded === true, paused: m.paused === true, players: m.players, activeAt: m.activeAt }] : [];
		});
	}

	return {
		/** The data folder, where accounts (accounts/) keep their own files. */
		directory,
		/** @param {string} id */
		async load(id) {
			const dir = dirOf(id);
			const core = await readJson(path.join(dir, 'meta.json'));
			if (!core) return null;
			const { parts, opsCount, ...meta } = core;
			// A part `meta.json` names is there: one missing is a table that cannot be read, not one without it.
			for (const [part, n] of Object.entries(parts)) {
				const text = await readFile(path.join(dir, partFile(part, n)), 'utf8');
				// The operations: the lines `meta.json` counts, so a line appended by a write that did not complete is not read.
				meta[part] = part === 'itemOps' ? text.split('\n').slice(1, 1 + opsCount).map((line) => JSON.parse(line)) : JSON.parse(text);
			}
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
			delete core.opsCount;
			return core;
		},
		/**
		 * The metadata: each part it carries (`META_PARTS`) in a new file of its own, `<part>.<n>.json`, then `meta.json`, which names
		 * the file of each part, replaced in one step. That rename is the write: a crash before it leaves the files `meta.json` named
		 * before, and a part the write does not carry keeps its file. The files of a part written that `meta.json` no longer names go
		 * after it; that cleanup cannot fail the write, and one a crash left behind goes with the part's next write. Every file is
		 * synced before `meta.json` names it, so a power loss never leaves `meta.json` naming a file cut short; `durable`: the folder is
		 * synced too, so the write itself survives one (`diskFiles.js`).
		 * @param {string} id @param {Record<string, any>} meta @param {boolean} durable
		 */
		async saveMeta(id, meta, durable) {
			const dir = dirOf(id);
			await makeDir(dir, durable);
			const file = path.join(dir, 'meta.json');
			const stored = await readJson(file);
			/** @type {Record<string, number>} */
			const before = stored?.parts ?? {};
			const parts = { ...before };
			const core = { ...meta };
			let opsCount = stored?.opsCount;
			/** @type {{ n: number, count: number, first: string, last: string }|null} */
			let ops = null;
			const last = opsWritten.get(id);
			if ('itemOps' in meta) opsWritten.delete(id);
			for (const part of META_PARTS) {
				if (!(part in meta)) continue;
				delete core[part];
				if (part === 'itemOps') {
					/** @type {[string, unknown][]} */
					const list = meta.itemOps;
					// Only added at the end since this storage last wrote it: the new lines are appended.
					const grew = last && last.n === before.itemOps && list.length >= last.count && list[0]?.[0] === last.first && list[last.count - 1]?.[0] === last.last;
					const from = grew ? last.count : 0;
					if (!grew) parts.itemOps = (before.itemOps ?? 0) + 1;
					const lines = list.slice(from).map((entry) => '\n' + JSON.stringify(entry)).join('');
					const name = path.join(dir, partFile(part, parts.itemOps));
					// `meta.json` counts these lines: they are on the disk first.
					if (grew) await appendTo(name, lines, durable, true);
					else await writeWhole(name, lines);
					opsCount = list.length;
					ops = { n: parts.itemOps, count: list.length, first: list[0]?.[0] ?? '', last: list.at(-1)?.[0] ?? '' };
					continue;
				}
				parts[part] = (before[part] ?? 0) + 1;
				await writeWhole(path.join(dir, partFile(part, parts[part])), JSON.stringify(meta[part]));
			}
			await replace(file, { ...core, parts, ...(opsCount === undefined ? {} : { opsCount }) }, durable);
			if (ops) opsWritten.set(id, ops);
			const written = META_PARTS.filter((part) => part in meta);
			const stale = (await readdir(dir).catch(() => [])).filter((name) => {
				const [part, n] = name.split('.');
				return written.includes(/** @type {any} */ (part)) && name === partFile(part, Number(n)) && Number(n) !== parts[part];
			});
			await Promise.all(stale.map((name) => rm(path.join(dir, name), { force: true }).catch(() => {})));
		},
		/** Each command starts a new line, so a line cut off by a crash cannot swallow the next one. @param {string} id @param {Record<string, any>} command */
		async appendCommand(id, command) {
			const dir = dirOf(id);
			await makeDir(dir, false);
			await appendTo(path.join(dir, 'commands.ndjson'), '\n' + JSON.stringify(command), false);
		},
		/** @param {string} id @param {Record<string, any>} snapshot */
		async saveSnapshot(id, snapshot) {
			const dir = dirOf(id);
			await makeDir(dir, false);
			await replace(path.join(dir, 'snapshot.json'), snapshot, false);
			// What the snapshot covers can go. If this part fails or is cut short, loading ignores those commands anyway.
			const log = path.join(dir, 'commands.ndjson');
			const kept = (await readCommands(log)).filter((c) => c.id > snapshot.uptoId);
			await replaceFile(log, kept.map((c) => '\n' + JSON.stringify(c)).join(''), false);
		},
		/** A table's file (a picture): its bytes in `files/<name>`, replaced in one step. @param {string} id @param {string} name @param {Buffer} bytes */
		async saveFile(id, name, bytes) {
			const dir = path.join(dirOf(id), 'files');
			if (!FILE_ID_PATTERN.test(name)) throw new Error('Invalid file name');
			await makeDir(dir, true);
			await replaceFile(path.join(dir, name), bytes, true);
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
			await makeDir(dir, true);
			await appendTo(path.join(dir, `${sitting}.ndjson`), lines.map((l) => '\n' + l).join(''), true);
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
			opsWritten.delete(id);
			await rm(dirOf(id), { recursive: true, force: true });
		},
		/** What is not about one table: the operator key, the sites' keys (hashed), the ids that are gone for good. */
		loadAdmin: () => readJson(path.join(directory, 'admin.json')),
		/** @param {Record<string, any>} admin */
		async saveAdmin(admin) {
			// The operator key is in this file: only its owner may read it. `mode` applies only when the file is made, so a
			// temporary file left behind by a crash is set again before it takes the key file's place.
			await replaceFile(path.join(directory, 'admin.json'), JSON.stringify(admin), true, 0o600);
		},
		/** People's sign-ins (hashes and expiries, never a token), in a file of their own beside `admin.json`: `signins.js`. */
		loadSignIns: (/** @type {number} */ now) => readSignIns(directory, now),
		saveSignIns: (/** @type {import('./signins.js').SignInMap} */ map) => writeSignIns(directory, map),
		browserTables
	};
}
