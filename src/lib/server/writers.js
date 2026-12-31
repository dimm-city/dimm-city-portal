/**
 * What reaches storage, and in what order. Every write of a table goes through its `tail`, one at a time and in the order asked
 * (`inOrder`); a change a client is told about is stored before anyone is told (`store`); background state (a snapshot, a seat's new
 * name) is only marked and one loop (`drain`) writes the latest in its turn. Everything here is inert without a storage.
 */

import { MAX_WAITING_PER_SEAT, REMOVE_RETRY_MS } from './limits.js';
import { kept } from './records.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./targets.js').Target} Target */

/**
 * @param {{ storage?: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'] }} deps
 */
/**
 * The parts of a table's metadata that are large or change apart from the rest: `saveMeta` is given each one only in a write that
 * changes it (every part in a whole write), and a storage keeps the last one it was given (`fileStorage.js`: a file of its own).
 * The rest of the metadata is small and is in every write.
 */
export const META_PARTS = /** @type {const} */ (['targets', 'gifts', 'items', 'chat', 'diceRolls', 'fog', 'scenes', 'itemOps', 'ruleset']);

export function createWriters({ storage }) {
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
	 * What is stored apart from the canvas: all of it with no `change`; with one, the small fields and only the parts
	 * (`META_PARTS`) the change names.
	 * @param {SessionRecord} session
	 * @param {{ sittingId?: string, sittingEnded?: boolean, name?: string, invites?: boolean, autoEndDays?: number|null, autoDeleteDays?: number|null, privateForGuests?: boolean, targets?: Map<string, Target>, gifts?: SessionRecord['gifts'], epochs?: Map<string, number>, locked?: boolean, removed?: SessionRecord['removed'], generationId?: string, paused?: boolean, players?: PlayerRecord[], diceRolls?: DiceRoll[], chat?: ChatMessage[], chatId?: number, fog?: { op: Record<string, any> }[], scenes?: SessionRecord['scenes'], items?: Map<string, Item>, itemsGone?: Set<string>, itemOps?: SessionRecord['itemOps'], seq?: number, records?: SessionRecord['records'], ruleset?: SessionRecord['ruleset'], ruleSetName?: string|null, turns?: SessionRecord['turns'], files?: SessionRecord['files'], closed?: SessionRecord['closed'] }} [change] - a change not made yet: what is written is the session as it will be
	 */
	function metaOf(session, change) {
		const whole = change === undefined;
		change ??= {};
		const meta = {
			name: change.name ?? session.name,
			scene: session.scene,
			sceneId: session.sceneId,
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
			// Whatever is stored of a table is activity: a write, a message, a roll, a seat leaving (section 8's sweeps read it). The
			// table's own `activeAt` follows once the write has completed (`store`, `drain`): a failed one is no activity.
			activeAt: Date.now(),
			targets: [...(change.targets ?? session.targets).values()],
			gifts: change.gifts === undefined ? session.gifts : change.gifts,
			epochs: [...(change.epochs ?? session.epochs)],
			locked: change.locked ?? session.locked,
			removed: change.removed ?? session.removed,
			players: (change.players ?? [...session.players.values()]).map((p) => ({
				id: p.id,
				incarnation: p.incarnation,
				name: p.name,
				host: p.host,
				secretHash: p.secretHash,
				userId: p.userId,
				...(p.host ? {} : { colour: p.colour }),
				...(p.personSecret ? { person: p.person ?? null, personSecret: p.personSecret } : {}),
				diceState: p.diceState,
				...(p.tokenScene ? { tokenScene: p.tokenScene } : {})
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
			turns: change.turns === undefined ? session.turns : change.turns,
			files: [...(change.files ?? session.files)],
			closed: change.closed ?? session.closed,
			fog: (change.fog ?? session.fog).map((entry) => entry.op),
			scenes: (change.scenes ?? session.scenes).map(({ id, name, notes, board }) => ({ id, name, notes, board }))
		};
		if (!whole) for (const part of META_PARTS) if (!(part in change)) delete meta[part];
		return meta;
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
			.then(() => {
				session.activeAt = Date.now();
				then();
			}, (e) => {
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
				// The metadata first: a stored snapshot names seats, which the stored metadata must have. A background write changes
				// only the small fields (seats, names, activity), so it carries no part.
				if (w.meta) {
					w.meta = false;
					try {
						const meta = metaOf(session, {});
						await storage?.saveMeta(id, meta, false);
						session.activeAt = meta.activeAt;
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
		} finally {
			// In the same step as the loop's last look: a mark made after it starts the next drain.
			w.running = false;
		}
	}

	/** Write what is pending, in the background, in its turn. @param {SessionRecord} session */
	function persist(session) {
		const w = writers.get(session.sessionId);
		if (!w || w.running) return;
		w.running = true;
		inOrder(session, () => drain(w));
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
	 * The board as `saveSnapshot` is given it: the snapshot with the ownership as it stands now, and the
	 * retained commands that ownership reflects, so one call holds a map and everything it is made of.
	 * @param {SessionRecord} session
	 */
	function snapshotOf(session) {
		/** @type {Record<string, string>} */
		const tokens = {};
		for (const p of session.players.values()) if (p.tokenComponentId !== null) tokens[p.id] = p.tokenComponentId;
		return {
			uptoId: session.snapshot?.uptoId ?? 0,
			elements: session.snapshot?.elements ?? [],
			sceneId: session.sceneId,
			owners: [...session.elements].map(([id, e]) => [id, e.owner, e.live]),
			ownersUptoId: session.lastId,
			tokens,
			commands: [...session.commands],
			// What each seat's client ids last asked: the commands that said so may be gone from the log.
			sequences: [...session.players.values()].flatMap((p) =>
				[...p.sequences].map(([clientId, seen]) => [p.id, clientId, seen.lastSeq, seen.lastAnswer, seen.lastCommandId, seen.digest])
			)
		};
	}

	/** A snapshot has just been installed: store it. @param {SessionRecord} session */
	function persistSnapshot(session) {
		const w = writers.get(session.sessionId);
		if (!w || !session.snapshot) return;
		w.snapshot = snapshotOf(session);
		persist(session);
	}

	/**
	 * Store the table with another scene on it (`withBoard`): the scenes first, the one it shows still with its own document, then its board.
	 * A stop in between is put right when the table is read (`restoreSession`), and a failure puts the scenes back. Call it as `store`'s write.
	 * With `recorded`, the operation that shows it is in the sitting's record: its line is appended before the meta that counts it is saved.
	 * @param {SessionRecord} session @param {SessionRecord} next @param {SessionRecord['scenes']} scenes
	 * @param {{ line: string, seq: number, records: SessionRecord['records'] }} [recorded]
	 */
	async function storeScene(session, next, scenes, recorded) {
		const id = session.sessionId;
		if (recorded) await storage?.appendRecord?.(id, session.sittingId, [recorded.line]);
		await storage?.saveMeta(id, metaOf(next, { scenes, fog: next.fog, ...(recorded ? { seq: recorded.seq, records: recorded.records } : {}) }), true);
		try {
			await storage?.saveSnapshot(id, snapshotOf(next));
		} catch (e) {
			await storage?.saveMeta(id, metaOf(session, { scenes: session.scenes, fog: session.fog }), true);
			throw e;
		}
		// One of the board before that still waits to be written is not this table's board any more.
		const w = writers.get(id);
		if (w) w.snapshot = null;
	}

	/** Resolves when everything pending has been written, or has failed. */
	async function flush() {
		await Promise.all([...writers.values()].map((w) => w.tail));
	}

	return { writers, ended, trackWriter, metaOf, inOrder, queueFull, QUEUE_FULL, store, persist, persistMeta, persistRemoval, persistSnapshot, storeScene, flush };
}
