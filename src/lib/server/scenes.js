/**
 * Scenes: the boards a table keeps. One is on the table (`session.sceneId`), and its elements, commands, tokens and fog are the
 * session's own; each of the others stands aside in `session.scenes` as a document of the same facts (`boardOf`), until the host
 * shows it. Showing one lays its document out as the session's board under new command ids, so every page reads it afresh.
 * The host works on one that is aside as on the table's: `boardAt` lays it out, and `asideWith` is its document after a change.
 */

import { addToLog, replay } from './boardCommands.js';
import { MAX_JSON_DEPTH } from './limits.js';
import { layBoard } from './restore.js';
import { costOf, countJsonNodes, entryCost, fogCost, jsonBytes } from './values.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').Scene} Scene */
/** @typedef {import('./types.js').SceneBoard} SceneBoard */

export const NO_SCENE = 'That scene is not at this table any more.';
export const SCENES_FULL = 'This table\u2019s scenes have reached their size limit. Delete one you no longer need.';
/** How many scenes a table keeps, the one on the table included. */
export const MAX_SCENES = 30;
/** The most characters of a scene's notes, which only the host sees. */
export const MAX_SCENE_NOTES = 20_000;
/** The one scene of a new table, and of a table stored or exported before tables kept scenes. */
export const FIRST_SCENE = '1';
export const firstScenes = () => /** @type {Scene[]} */ ([{ id: FIRST_SCENE, name: 'Scene 1', notes: '', board: null, cost: 0 }]);
/** A scene with nothing on it. @returns {SceneBoard} */
export const emptyBoard = () => ({ elements: [], owners: [], tokens: {}, seats: {}, commands: [], fog: [] });

/** The board on the table, as a document: what a scene set aside holds. @param {SessionRecord} session @returns {SceneBoard} */
export function boardOf(session) {
	/** @type {Record<string, string>} */
	const tokens = {};
	/** @type {Record<string, number>} */
	const seats = {};
	for (const p of session.players.values()) {
		if (p.tokenComponentId === null) continue;
		tokens[p.id] = p.tokenComponentId;
		seats[p.id] = p.incarnation;
	}
	return {
		elements: session.snapshot?.elements ?? [],
		owners: [...session.elements].map(([id, e]) => [id, e.owner, e.live]),
		tokens,
		seats,
		commands: session.commands,
		fog: session.fog.map((entry) => entry.op)
	};
}

/** What a scene set aside costs, counted as the board on the table is, and its fog. @param {SceneBoard|null} board */
export function boardCost(board) {
	if (!board) return 0;
	let cost = 0;
	for (const e of board.elements) cost += costOf(jsonBytes(e), countJsonNodes(e, MAX_JSON_DEPTH));
	for (const c of board.commands) cost += costOf(jsonBytes(c), countJsonNodes(c.data, MAX_JSON_DEPTH));
	for (const [id] of board.owners) cost += entryCost(id);
	for (const op of board.fog) cost += fogCost(jsonBytes(op));
	return cost;
}

/** What a table's scenes set aside cost together. @param {Scene[]} scenes */
export const scenesCost = (scenes) => scenes.reduce((n, s) => n + s.cost, 0);

/** A name no scene has: the one asked for, or with the next number after it. @param {Scene[]} scenes @param {string} name */
export function freeName(scenes, name) {
	const taken = new Set(scenes.map((s) => s.name));
	const [, words, number] = /** @type {RegExpExecArray} */ (/^(.*?)(?: (\d{1,4}))?$/s.exec(name));
	for (let n = Number(number ?? 1) + 1; taken.has(name); n++) name = `${words.slice(0, 55)} ${n}`;
	return name;
}

/** The scenes as the host sees them, with the notes only the host is sent. @param {SessionRecord} session */
export const scenesView = (session) => session.scenes.map(({ id, name, notes }) => ({ id, name, notes }));

/**
 * The session as it is once a scene is on its table: a copy, so nothing changes until it is stored (`takeBoard`). The ids go on after
 * every id the table has given, one of them for the snapshot, so a page on the board before is behind this one and reads it whole.
 * @param {SessionRecord} session @param {string} id @param {SceneBoard} board @param {number} maxLogBytes @param {number} [base] - the snapshot's id
 * @returns {SessionRecord}
 */
export function withBoard(session, id, board, maxLogBytes, base = session.lastId + 1) {
	const next = {
		...session,
		sceneId: id,
		scene: session.scene + 1,
		players: new Map([...session.players].map(([seat, p]) => [seat, { ...p, sequences: new Map(p.sequences) }]))
	};
	next.host = /** @type {import('./types.js').PlayerRecord} */ (next.players.get(session.host.id));
	const tokens = Object.fromEntries(Object.entries(board.tokens).filter(([seat]) => next.players.get(seat)?.incarnation === board.seats[seat]));
	layBoard(
		next,
		{ uptoId: base, elements: board.elements, owners: board.owners, ownersUptoId: base + board.commands.length, tokens },
		board.commands.map((c, i) => ({ ...c, id: base + 1 + i })),
		board.fog,
		maxLogBytes
	);
	return next;
}

/** The scenes set aside that were laid out, each for as long as its document stands. @type {WeakMap<SceneBoard, SessionRecord>} */
const laidOut = new WeakMap();

/**
 * A scene's board, to read and to change: the session itself for the one on the table, a copy of it with that board for one set aside
 * (its ids are its own, from 1), and null for a scene the table has not.
 * @param {SessionRecord} session @param {string} id @param {number} maxLogBytes @returns {SessionRecord|null}
 */
export function boardAt(session, id, maxLogBytes) {
	if (id === session.sceneId) return session;
	const scene = session.scenes.find((s) => s.id === id);
	if (!scene) return null;
	const document = scene.board ?? emptyBoard();
	let board = laidOut.get(document);
	if (!board) laidOut.set(document, (board = withBoard(session, id, document, maxLogBytes, 1)));
	return board;
}

/**
 * The table's scenes once a board set aside (`boardAt`) has changed: `board` is the board as it was with the change in it, a copy.
 * @param {SessionRecord} session @param {SessionRecord} board @returns {Scene[]}
 */
export function asideWith(session, board) {
	const document = boardOf(board);
	laidOut.set(document, board);
	return session.scenes.map((s) => (s.id === board.sceneId ? { ...s, board: document, cost: board.logBytes + board.fogBytes } : s));
}

/**
 * A board set aside with one more command of the host's on it, as a copy.
 * @param {SessionRecord} board @param {import('./types.js').Command} command @param {{ size: number, cost: number }} [counted] @returns {SessionRecord}
 */
export function withCommand(board, command, counted) {
	const next = {
		...board,
		commands: [...board.commands],
		commandSizes: [...board.commandSizes],
		commandCosts: [...board.commandCosts],
		elements: new Map(board.elements),
		players: new Map([...board.players].map(([id, p]) => [id, { ...p }]))
	};
	next.host = /** @type {import('./types.js').PlayerRecord} */ (next.players.get(board.host.id));
	addToLog(next, command, counted);
	replay(next, next.host, command);
	return next;
}

/** Take the board of `next` (`withBoard`), now that it is stored. @param {SessionRecord} session @param {SessionRecord} next @param {Scene[]} scenes */
export function takeBoard(session, next, scenes) {
	const { sceneId, scene, snapshot, commands, commandSizes, commandCosts, lastId, logBytes, elements, fog, fogBytes, bound, wanted } = next;
	Object.assign(session, { sceneId, scene, snapshot, commands, commandSizes, commandCosts, lastId, logBytes, elements, fog, fogBytes, bound, wanted, scenes, upload: null, boardFiles: undefined });
	for (const p of session.players.values()) {
		p.tokenComponentId = next.players.get(p.id)?.tokenComponentId ?? null;
		p.share = undefined;
	}
}
