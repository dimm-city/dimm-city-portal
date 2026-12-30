/**
 * A table's files: which ones the board names, who may read one (a seat only while it may see something that names it), and putting
 * a file at the table or taking it away. The bytes are in the storage (`fileBytes`).
 */

import { CODES } from './codes.js';
import { FILE_ID_PATTERN, MAX_FILES, MAX_PLAYERS_FILES, MAX_PLAYERS_FILE_BYTES, MAX_PLAYER_FILES, MAX_TABLE_FILE_BYTES, PICTURE_REFUSAL, TABLE_FILES_REFUSAL, isPicture, mayReadFile, playersFilesRefusal, protectedFiles } from './files.js';
import { refusal } from './limitsOption.js';
import { namedFiles } from './pictures.js';
import { sha256 } from './records.js';
import { seatWait } from './seats.js';
import { fail } from './values.js';
import { viewer } from './views.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./callers.js').Caller} Caller */
/** @typedef {import('./rateLimit.js').Rule} Rule */

/** A picture the host puts is named by the board or a handout moments later: until then it is not one that nothing uses. */
const PLACED_WITHIN = 10 * 60_000;

/**
 * @param {{
 *   fileBytes: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['fileBytes'],
 *   wantCompaction: (sessions: Iterable<SessionRecord>, cost: number) => void,
 *   readRule: Rule|null
 * }} deps - `readRule`: the rate rule a seat's reads are held to (`limits.reads`)
 */
export function createTableFiles({ fileBytes, wantCompaction, readRule }) {
	/** When a table's pictures were put by its host, while that is still soon ago. @type {WeakMap<SessionRecord, Map<string, number>>} */
	const justPut = new WeakMap();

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
			const wait = seatWait(seat, 'read', readRule);
			if (wait) return { ...refusal(wait), status: 429 };
		}
		const board = !seat?.host || boardFiles(session).has(p.file) ? boardFiles(session) : sceneFiles(session);
		if (!meta || (seat && !mayReadFile(viewer(seat, /** @type {any} */ (caller).person), p.file, { items: session.items.values(), targets: session.targets.values(), board }))) return fail(404, 'No such file.');
		const body = await fileBytes?.get(session.sessionId, p.file);
		return body ? { ok: true, raw: { type: meta.type, body } } : fail(404, 'No such file.');
	}

	/** The files the scenes set aside name: no seat but the host's reads one through them, and they are kept for when the scene is shown. @param {SessionRecord} session */
	const sceneFiles = (session) => namedFiles(session.scenes.flatMap((s) => (s.board ? [s.board.elements, s.board.commands] : [])), new Set());

	/** Every file a board of the table names, the scenes set aside included. @param {SessionRecord} session */
	const boardsFiles = (session) => new Set([...boardFiles(session), ...sceneFiles(session)]);

	/** The protected files: those an item or a participation's copy or basics names (`files.js`). @param {SessionRecord} session */
	const takenFiles = (session) => {
		return protectedFiles(session.items.values(), session.targets.values());
	};

	/** Take a file's bytes away: nothing at the table is told. @param {SessionRecord} session @param {string} id */
	const dropBytes = (session, id) => void fileBytes?.drop(session.sessionId, id).catch((e) => console.error('Portal could not remove a file', e));

	/** Whether something at the table names a file: an item, a participation, or a board, also one set aside. @param {SessionRecord} session @param {string} id */
	const named = (session, id) => takenFiles(session).has(id) || boardFiles(session).has(id) || sceneFiles(session).has(id);

	/**
	 * Put a file at the table, or take it away. A file id is put once, and a file something refers to (an item, a
	 * participation's copy or basics, the board) is not taken away: a sheet keeps its pictures to the end of the sitting.
	 * A picture for the board (`board`) that the seat put before is that file again: a token has one, in however many scenes it stands.
	 * A player puts the picture of their own token: their earlier pictures nothing names are freed by the put (`MAX_PLAYER_FILES`).
	 * The host's erased maps and deleted handouts leave pictures behind: a table that is full frees those, the oldest first.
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
					dropBytes(session, id);
				}
			};
		}
		if (files.has(id)) return { error: 'That file is at the table already; a file id is put once.', status: 409 };
		if (!isPicture(p.type, p.bytes)) return { error: PICTURE_REFUSAL, status: 400 };
		// A seat's file is marked with the seat: board material (a token, a map), which a player may place too (`pictureRefusal`).
		const by = caller.kind === 'seat' ? caller.seat : undefined;
		const digest = sha256(p.bytes);
		if (by !== undefined && p.board) {
			const taken = takenFiles(session);
			const [same, meta] = [...files].find(([f, m]) => m.by === by && m.sha256 === digest && m.type === p.type && !taken.has(f)) ?? [];
			if (same && meta) return { answer: { ok: true, file: same, size: meta.size, sha256: digest }, apply: () => void justPut.get(session)?.set(same, Date.now()) };
		}
		/** @type {string[]} */
		const freed = [];
		if (by !== undefined && !(/** @type {any} */ (caller).host)) {
			for (const [f, meta] of files) if (meta.by === by && !named(session, f) && files.delete(f)) freed.push(f);
			// Those that only a scene set aside names are kept for it, however long it is not shown
			const [here, aside] = [boardFiles(session), sceneFiles(session)];
			if ([...files].filter(([f, meta]) => meta.by === by && (here.has(f) || !aside.has(f))).length >= MAX_PLAYER_FILES) {
				wantCompaction([session], 0);
				return { error: 'Your earlier token pictures are still in the board\u2019s history. They are freed when the host\u2019s canvas is next saved; try again in a moment.', status: 413, code: CODES.filesFull };
			}
			const players = [...files.values()].filter((f) => f.by !== undefined && f.by !== session.host.id);
			if (players.length >= MAX_PLAYERS_FILES || players.reduce((n, f) => n + f.size, p.bytes.length) > MAX_PLAYERS_FILE_BYTES) {
				return { error: playersFilesRefusal(MAX_PLAYERS_FILES, MAX_PLAYERS_FILE_BYTES), status: 413, code: CODES.filesFull };
			}
		}
		const full = () => {
			if (files.size >= MAX_FILES) return `A table holds at most ${MAX_FILES} files.`;
			return [...files.values()].reduce((n, f) => n + f.size, p.bytes.length) > MAX_TABLE_FILE_BYTES ? TABLE_FILES_REFUSAL : '';
		};
		const now = Date.now();
		const placing = new Map([...(justPut.get(session) ?? [])].filter(([f, at]) => files.has(f) && now - at < PLACED_WITHIN));
		if (by !== undefined && by === session.host.id) {
			placing.set(id, now);
			if (full()) {
				const kept = new Set([...takenFiles(session), ...boardsFiles(session), ...placing.keys()]);
				for (const [f, meta] of files) if (full() && meta.by === by && !kept.has(f) && files.delete(f)) freed.push(f);
			}
		}
		const refused = full();
		if (refused) return { error: refused, status: 413, code: CODES.filesFull };
		files.set(id, { type: p.type, size: p.bytes.length, sha256: digest, ...(by === undefined ? {} : { by }) });
		return {
			change: { files },
			answer: { ok: true, file: id, size: p.bytes.length, sha256: digest },
			prepare: () => /** @type {NonNullable<typeof fileBytes>} */ (fileBytes).put(session.sessionId, id, p.bytes),
			apply() {
				session.files = files;
				if (placing.size) justPut.set(session, placing);
				for (const f of freed) dropBytes(session, f);
			}
		};
	}

	return { boardFiles, boardsFiles, readFile, takenFiles, decideFile, named, dropBytes };
}
