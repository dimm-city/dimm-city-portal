/**
 * The hub's view of the storage it was given: every call is made under a table's storage key (a table a site opened is stored under a
 * hash of its id, so no id a site chooses can name another table's files), the optional calls are present only when the storage has
 * them, and the bytes of a table's files are kept in memory when there is no storage at all.
 */

import { createHash } from 'crypto';

/** @typedef {import('./types.js').Command} Command */

/**
 * @param {Record<string, any>|undefined} given - the `storage` option
 * @param {{ isApiRoom: (id: string) => boolean }} deps - whether a table is one a site opened (stored under the hashed key)
 */
export function createRoomStorage(given, { isApiRoom }) {
	if (
		given !== undefined &&
		(!given || ['load', 'loadMeta', 'saveMeta', 'appendCommand', 'saveSnapshot', 'remove'].some((k) => typeof given[k] !== 'function'))
	) {
		throw new TypeError(
			'createPortalServer: storage must be an object with load, loadMeta, saveMeta, appendCommand, saveSnapshot and remove functions'
		);
	}
	/**
	 * A table's id in storage: a browser's table keeps its own 16 characters; a table opened through the API (any id a site
	 * chose, 16 characters long or not) is a hash of its id with a prefix, so no id a site chooses can name another table's files.
	 * @param {string} id
	 */
	const keyOf = (id) => (isApiRoom(id) ? createHash('sha256').update(`api:${id}`).digest('base64url').slice(0, 16) : id);
	const storage = given && {
		load: (/** @type {string} */ id) => given.load(keyOf(id)),
		loadMeta: (/** @type {string} */ id) => given.loadMeta(keyOf(id)),
		// `durable`: synced before it resolves (`diskFiles.js`): a write a site or a host relies on surviving a power loss.
		saveMeta: (/** @type {string} */ id, /** @type {Record<string, any>} */ meta, /** @type {boolean} */ durable) => given.saveMeta(keyOf(id), meta, durable),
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
		// Optional: the stored tables a browser opened, for the operator's list; they are stored under their own ids.
		browserTables: given.browserTables?.bind(given)
	};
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
			? (() => {
					// A file id's writes and removals run in the order they were asked, so a removal started by an earlier delete or a fresh Start
					// can never take away the bytes a later put of the same id stored.
					/** @type {Map<string, Promise<unknown>>} */
					const chains = new Map();
					/** @template T @param {string} room @param {string} id @param {() => Promise<T>} run @returns {Promise<T>} */
					const inOrder = (room, id, run) => {
						const key = `${room}/${id}`;
						const next = (chains.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
						chains.set(key, next);
						const clear = () => chains.get(key) === next && chains.delete(key);
						next.then(clear, clear);
						return next;
					};
					return {
						put: (room, id, bytes) => inOrder(room, id, () => storage.saveFile(room, id, bytes)),
						get: storage.loadFile,
						drop: (room, id) => inOrder(room, id, () => storage.removeFile(room, id))
					};
				})()
			: null;
	/** Whether a sitting's record can be kept: always in memory, and by a storage that has the record calls. */
	const keepsRecords = !storage || !!(storage.appendRecord && storage.loadRecord && storage.removeRecord);
	return { storage, fileBytes, keepsRecords };
}
