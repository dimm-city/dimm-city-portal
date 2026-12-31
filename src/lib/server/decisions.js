/**
 * What each write to a table's seats, items and participations decides: the new state to store, the answer, what the sitting's
 * record holds of it, and what to do once it is stored (`apply`). A rule-set action is decided here too, with the dice as they fell.
 * `writeOp` stores the decision and then applies it.
 */

import { addToLog, departure, replay } from './boardCommands.js';
import { ID_PATTERN, authorize, owns } from './callers.js';
import { parseDice } from './dice.js';
import { boardNamesRefusal, itemFiles } from './files.js';
import { decideGift, decideGiftList, placeSheetData } from './gifts.js';
import { decideItem, itemFor } from './items.js';
import { MAX_PLAYERS } from './limits.js';
import { hidesItem, narrowsTarget, restrictsNothing } from './records.js';
import { MAX_SEAT_IDS } from './roomExport.js';
import { decideAction, valuesRefusal, whoMay } from './rulesets.js';
import { asideWith, boardAt, withCommand } from './scenes.js';
import { freeColour, newPlayer, newSecret } from './seats.js';
import { decideTarget, mayRead, targetFiles, writtenOf } from './targets.js';
import { turnsWithout } from './turns.js';
import { cleanName, countJsonNodes, hashSecret } from './values.js';
import { giftsView, viewer } from './views.js';
import { randomInt } from 'crypto';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./callers.js').Caller} Caller */
/** @typedef {import('./items.js').Item} Item */

/**
 * @param {{
 *   ruleSetOf: (session: SessionRecord) => any,
 *   sockets: ReturnType<typeof import('./roomSockets.js').createRoomSockets>,
 *   boardsFiles: ReturnType<typeof import('./tableFiles.js').createTableFiles>['boardsFiles'],
 *   storage: ReturnType<typeof import('./roomStorage.js').createRoomStorage>['storage'],
 *   maxLogBytes: number
 * }} deps
 */
export function createDecisions({ ruleSetOf, sockets, boardsFiles, storage, maxLogBytes }) {
	const { note, pagesAt, wantsSnapshot, tellHostSnapshotWanted, broadcastPlayers, tellRemoved, socketsInRoom, dropSocket, startEmptyTimerIfNeeded, tellItem, tellTarget, tellOwner, sendWhere } = sockets;

	/**
	 * A decision, with what the seat did said in the chat (`note`): stored with the change and sent once it is applied. A site or an
	 * operator has no seat to say it of. @template {{ change?: Record<string, any>, apply: () => void }} D
	 * @param {SessionRecord} session @param {Caller|undefined} caller @param {D} decided @param {string} text @param {Parameters<typeof note>[3]} [options] @returns {D}
	 */
	function noted(session, caller, decided, text, options) {
		const seat = caller?.kind === 'seat' ? session.players.get(caller.seat) : undefined;
		if (!seat || !text) return decided;
		const line = note(session, seat, text, options);
		return {
			...decided,
			change: { ...decided.change, ...line.change },
			apply() {
				decided.apply();
				line.tell();
			}
		};
	}

	/** A character's name, as every seat sees it. @param {SessionRecord} session @param {{ basics: Record<string, any> }} target */
	const nameOf = (session, { basics }) => cleanName(basics[ruleSetOf(session)?.views?.participation?.basics?.[0]?.field]) ?? 'A character';

	/**
	 * What a change of a character's sheet is in the chat: what was done, in the rule set's words, and the values it changed; to the seats
	 * that may read the sheet and the one that did it. @param {SessionRecord} session @param {Caller} caller @param {import('./targets.js').Target} before
	 * @param {import('./targets.js').Target} after @param {string|null} done @returns {[string, Parameters<typeof note>[3]]}
	 */
	function sheetNote(session, caller, before, after, done) {
		const values = (ruleSetOf(session)?.views?.participation?.values ?? []).filter((/** @type {any} */ v) => before.values[v.field] !== after.values[v.field]);
		const changed = values.map((/** @type {any} */ v) => `${v.label}\u00a0${after.values[v.field]} (was\u00a0${before.values[v.field]})`).join(', ');
		const text = [done, changed && `${changed}.`].filter(Boolean).join(' ');
		const readers = [...session.players.values()].filter((q) => (caller.kind === 'seat' && q.id === caller.seat) || mayRead(viewer(q), after)).map((q) => q.id);
		return [text && `${nameOf(session, after)}: ${text}`, { sheet: true, ...(after.audience === 'everyone' ? {} : { to: readers }) }];
	}

	/** The roles the table's rule set gives an action at this table, or undefined when it has none by that name. @param {SessionRecord} session @param {unknown} action */
	function actionWho(session, action) {
		const rules = ruleSetOf(session);
		return rules && typeof action === 'string' && Object.hasOwn(rules.actions, action) ? whoMay(rules.actions[action], !!session.api) : undefined;
	}

	/** The values of `expression`'s dice as they fell, or null for an expression that is not dice. @param {string} expression */
	function rollValues(expression) {
		const rolled = parseDice(expression);
		// An action's rolls are dice alone: what is added to them is the rule set's to decide
		return 'error' in rolled || rolled.modifier ? null : Array.from({ length: rolled.count }, () => randomInt(1, rolled.sides + 1));
	}

	/**
	 * A rule-set action on a participation: allowed to the roles the rule set names (checked again in its turn), computed here
	 * by the rule set's pure function, and recorded with the dice as they fell. Nothing a client sends is a result.
	 * @param {SessionRecord} session @param {Caller} caller @param {Record<string, any>} p
	 */
	function decideActionOp(session, caller, p) {
		const target = typeof p.target === 'string' ? session.targets.get(p.target) : undefined;
		const denied = authorize(caller, 'actions.use', { target: correctable(session, caller, p.target), who: actionWho(session, p.action) });
		if (denied) return denied;
		if (!target || target.state === 'left') return { error: 'That participation has left.', status: 409 };
		const decided = decideAction({ rules: ruleSetOf(session) ?? null, target, p, roll: rollValues, gifts: session.gifts });
		if ('error' in decided) return decided;
		// A rule set that changed the sheet (`data`) has it stored with the new values, under the same size limits as a Give.
		const placed = decided.data === undefined ? null : placeSheetData(session, decided.after, decided.data);
		if (placed && 'error' in placed) return placed;
		const after = placed ? placed.after : decided.after;
		const targets = placed ? placed.targets : new Map(session.targets).set(target.id, after);
		const done = {
			change: { targets },
			answer: decided.answer,
			record: decided.record,
			apply() {
				session.targets = targets;
				tellTarget(session, decided.before, after);
				if (decided.notice && !owns(caller, after)) tellOwner(session, after, decided.notice);
			}
		};
		return noted(session, caller, done, ...sheetNote(session, caller, target, after, decided.notice));
	}

	/**
	 * A browser's table: the host locks or unlocks it (`lock`, `p.locked`), or lets a removed user back in (`readmit`, by the seat they
	 * held). An API table's seats are its caller's to make, so it has neither. @param {SessionRecord} session @param {'lock'|'readmit'} kind @param {Record<string, any>} p
	 */
	function decideDoor(session, kind, p) {
		if (session.api) return { error: 'This table’s seats are given by the site that runs it.', status: 409 };
		if (kind === 'lock') {
			if (typeof p.locked !== 'boolean') return { error: 'locked is true or false.', status: 400 };
			const locked = p.locked;
			return {
				change: { locked },
				answer: { ok: true, locked },
				apply() {
					session.locked = locked;
					broadcastPlayers(session);
				}
			};
		}
		if (!session.removed.some((r) => r.seat === p.seat)) return { error: 'That person is not removed from this table.', status: 404 };
		const removed = session.removed.filter((r) => r.seat !== p.seat);
		return {
			change: { removed },
			answer: { ok: true, seat: p.seat },
			apply() {
				session.removed = removed;
				tellRemoved(session);
			}
		};
	}

	/**
	 * Seats: add or rename, take away, a new invite. @param {SessionRecord} session @param {'put'|'delete'|'invite'} kind @param {Record<string, any>} p
	 * @param {Caller} [by] - who takes a seat away: its holder is told so
	 */
	function decideSeat(session, kind, p, by) {
		const id = p.seat;
		if (typeof id !== 'string' || !ID_PATTERN.test(id)) return { error: 'A seat id is 1 to 64 letters, digits, - or _.', status: 400 };
		const seat = session.players.get(id);
		if (kind === 'put') {
			const name = p.name === undefined && seat ? seat.name : cleanName(p.name);
			if (!name) return { error: 'A name of 1 to 60 characters is required.', status: 400 };
			if (seat) {
				if (p.host === true && !seat.host) return { error: 'A table has one host seat.', status: 409 };
				return {
					change: { players: [...session.players.values()].map((q) => (q === seat ? { ...q, name } : q)) },
					answer: { ok: true, seat: id, incarnation: seat.incarnation },
					record: { type: 'seat.put', data: { seat: id, incarnation: seat.incarnation, name } },
					apply() {
						seat.name = name;
						broadcastPlayers(session);
					}
				};
			}
			if (p.host === true) return { error: 'A table has one host seat.', status: 409 };
			let others = 0;
			for (const q of session.players.values()) if (!q.host) others += 1;
			if (others >= MAX_PLAYERS) return { error: 'This table is full.', status: 409 };
			// Every seat id the table has had is kept, and an export carries them all: past MAX_SEAT_IDS no new one is taken.
			if (!session.epochs.has(id) && session.epochs.size >= MAX_SEAT_IDS) return { error: `A table has at most ${MAX_SEAT_IDS} seat ids over its life.`, status: 409 };
			const incarnation = (session.epochs.get(id) ?? 0) + 1;
			const player = newPlayer(name, false, null, newSecret(), { id, incarnation, colour: freeColour(session) });
			const epochs = new Map(session.epochs).set(id, incarnation);
			return {
				change: { players: [...session.players.values(), player], epochs },
				answer: { ok: true, seat: id, incarnation },
				record: { type: 'seat.put', data: { seat: id, incarnation, name } },
				apply() {
					session.players.set(id, player);
					session.epochs = epochs;
					broadcastPlayers(session);
				}
			};
		}
		if (!seat) return { error: 'No such seat.', status: 404 };
		if (kind === 'delete') {
			if (seat.host) return { error: 'The host seat cannot be taken away.', status: 409 };
			const epochs = new Map(session.epochs).set(id, seat.incarnation);
			// Private talk to and from the seat was its holder's: a seat added again under the id is not among its recipients.
			const without = (/** @type {any[]} */ feed) => feed.map((m) => (m.to?.includes(id) ? { ...m, to: m.to.filter((/** @type {string} */ r) => r !== id) } : m));
			const chat = without(session.chat);
			const diceRolls = without(session.diceRolls);
			// The host's Remove is a departure: the participations played from that seat incarnation leave with their final values.
			const byHost = by?.kind === 'seat';
			const leaving = byHost ? [...session.targets.values()].filter((t) => t.state === 'present' && t.seat === id && t.incarnation === seat.incarnation) : [];
			const targets = new Map(session.targets);
			for (const t of leaving) targets.set(t.id, { ...t, state: 'left' });
			// On a browser's table the host's Remove keeps a user out until the host lets them back in; a guest has no user to know
			// again (the table's lock is for them). The newest MAX_SEAT_IDS are kept. An API table's seats are its caller's to make.
			const userId = byHost && !session.api ? seat.userId : null;
			const removed = userId ? [...session.removed.filter((r) => r.userId !== userId), { seat: id, name: seat.name, userId }].slice(-MAX_SEAT_IDS) : session.removed;
			const turns = turnsWithout(session.turns, id);
			const turned = turns !== session.turns;
			// Their token leaves every scene: the board on the table is a log, the others are documents (scenes.js)
			const here = departure(session, id);
			let scenes = session.scenes;
			/** @type {[string, import('./types.js').Command][]} */
			const told = here ? [[session.sceneId, here]] : [];
			for (const { id: aside, board: document } of session.scenes) {
				if (!document?.owners.some(([, owner]) => owner === id)) continue;
				const board = /** @type {SessionRecord} */ (boardAt(session, aside, maxLogBytes));
				const command = /** @type {import('./types.js').Command} */ (departure(board, id));
				scenes = asideWith({ ...session, scenes }, withCommand(board, command));
				told.push([aside, command]);
			}
			const taken = {
				prepare: async () => void (here && (await storage?.appendCommand(session.sessionId, here))),
				change: { players: [...session.players.values()].filter((q) => q !== seat), epochs, chat, diceRolls, targets, removed, turns, ...(scenes === session.scenes ? {} : { scenes }) },
				answer: { ok: true, seat: id },
				record: { type: 'seat.delete', data: { seat: id, incarnation: seat.incarnation } },
				reduction: true,
				apply() {
					const wanted = wantsSnapshot(session);
					if (here) {
						addToLog(session, here);
						replay(session, session.host, here);
					}
					session.players.delete(id);
					Object.assign(session, { epochs, chat, diceRolls, targets, removed, turns, scenes });
					for (const [scene, command] of told) pagesAt(session, scene).emit('newCommand', command);
					if (!wanted && wantsSnapshot(session)) tellHostSnapshotWanted(session);
					for (const t of leaving) tellTarget(session, t, /** @type {any} */ (targets.get(t.id)));
					// Whoever sits there is disconnected at once, and its tickets are for an incarnation that is over.
					const reason = byHost ? 'The host removed you from the table.' : 'Your seat at this table was taken away.';
					for (const s of socketsInRoom(session.sessionId)) if (s.data.playerId === id) dropSocket(session, s, 'seatRemoved', reason);
					seat.connections = 0;
					broadcastPlayers(session);
					if (turned) sendWhere(session, 'turnsChanged', { sessionId: session.sessionId, turns }, () => true);
					if (userId) tellRemoved(session);
					startEmptyTimerIfNeeded(session);
				}
			};
			return noted(session, by, taken, `removed ${seat.name} from the table.`, { chat });
		}
		if (session.api && !session.invites) return { error: 'Invite links are off for this table: it is joined by ticket.', status: 403 };
		const secret = newSecret();
		const secretHash = hashSecret(secret);
		return {
			change: { players: [...session.players.values()].map((q) => (q === seat ? { ...q, secretHash } : q)) },
			answer: { ok: true, seat: id, incarnation: seat.incarnation, secret },
			// The secret is shown once: only its hash, and not the secret, is kept to answer a repeat.
			kept: { ok: true, seat: id, incarnation: seat.incarnation, secret: null },
			apply() {
				seat.secretHash = secretHash;
			}
		};
	}

	/** @param {SessionRecord} session @param {'put'|'audience'|'update'|'delete'} kind @param {Record<string, any>} p @param {Caller} caller */
	function decideItems(session, kind, p, caller) {
		const decided = decideItem(session, kind, p, countJsonNodes);
		if ('error' in decided) return decided;
		const { before, after, answer } = decided;
		// A file the board names (its log or its snapshot, erased or not) is board material: an item may not name it.
		if (after && (kind === 'put' || kind === 'update')) {
			const why = boardNamesRefusal(itemFiles(after), boardsFiles(session));
			if (why) return { error: why, status: 409 };
		}
		const items = new Map(session.items);
		const itemsGone = new Set(session.itemsGone);
		if (after) items.set(after.id, after);
		else {
			items.delete(/** @type {Item} */ (before).id);
			itemsGone.add(/** @type {Item} */ (before).id);
		}
		/** What the record holds of it: the item's id and what changed, never its data. */
		const record = after
			? { type: `item.${kind}`, data: { item: after.id, ...(kind === 'put' ? { type: after.type, audience: after.audience } : kind === 'audience' ? { audience: after.audience, version: after.version } : { version: after.version }) } }
			: { type: 'item.removed', data: { item: /** @type {Item} */ (before).id } };
		const now = after ? [...session.players.values()].filter((q) => !q.host && itemFor(q, after) && !itemFor(q, before)) : [];
		const title = String(/** @type {any} */ (after?.data)?.title ?? '').trim().slice(0, 100);
		const done = {
			change: { items, itemsGone },
			answer,
			record,
			reduction: !after || (kind === 'audience' && hidesItem(before, after)),
			...(after && kind === 'audience' && restrictsNothing(/** @type {Item} */ (before), after) ? { unchanged: { ok: true, id: after.id, version: /** @type {Item} */ (before).version } } : {}),
			apply() {
				session.items = items;
				session.itemsGone = itemsGone;
				tellItem(session, before, after);
			}
		};
		return noted(session, caller, done, now.length ? `showed a handout${title ? `: ${title}` : ''}${/[.!?\u2026]$/.test(title) ? '' : '.'}` : '', after?.audience === 'everyone' ? {} : { to: [session.host.id, ...now.map((q) => q.id)] });
	}

	/**
	 * What `authorize` needs to know about the participation a correction names, as the table stands: null when there is none.
	 * @param {SessionRecord} session @param {Caller} caller @param {unknown} id
	 */
	function correctable(session, caller, id) {
		const target = typeof id === 'string' ? session.targets.get(id) : undefined;
		const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
		if (!target || !seat || seat.incarnation !== /** @type {any} */ (caller).incarnation) return null;
		const owner = owns(caller, target);
		// The host of a table opened in the browser sets any character's values: no site keeps them
		return { owner, mayCorrect: owner || (seat.host && !session.api), canSee: mayRead(viewer(seat, /** @type {any} */ (caller).person), target) };
	}

	/**
	 * A character the people of a table opened in the browser write (`put`: a new one, or another name for one that is there) or take
	 * away (`delete`): a player their own, the host any player's. It is what the rule set's view says a character has (`writtenOf`), on
	 * an empty sheet that its actions fill. @param {SessionRecord} session @param {'put'|'delete'} kind @param {Record<string, any>} p @param {Caller & { kind: 'seat' }} caller
	 */
	function decideWritten(session, kind, p, caller) {
		if (session.api) return { error: 'The characters at this table come from the site that runs it.', status: 403 };
		const before = typeof p.target === 'string' ? session.targets.get(p.target) : undefined;
		if (before && !caller.host && !owns(caller, before)) return { error: 'Only its player or the host may change a character.', status: 403 };
		if (kind === 'delete') return decideTarget(session, kind, p, countJsonNodes);
		const rules = ruleSetOf(session);
		const written = writtenOf(rules?.views?.participation, p);
		if ('error' in written) return written;
		const { basics, values } = written;
		if (before) return before.state === 'left' ? { error: 'That character has left the table.', status: 409 } : { before, after: { ...before, basics }, answer: { ok: true, target: before.id, rev: before.rev } };
		// The starting values a person types are held to the rule set's bounds as a correction is (`valuesRefusal`)
		const refused = valuesRefusal(rules?.views?.participation, values);
		if (refused) return refused;
		const seat = session.players.get(caller.host ? p.seat : caller.seat);
		if (!seat) return { error: 'Choose who plays this character.', status: 400 };
		return decideTarget(session, kind, { target: p.target, seat: seat.id, incarnation: seat.incarnation, basics, values, sheet: { type: rules.name, revision: 1, files: [], data: {} } }, countJsonNodes);
	}

	/** @param {SessionRecord} session @param {'put'|'delete'|'audience'|'correct'} kind @param {Record<string, any>} p @param {Caller} caller */
	function decideTargets(session, kind, p, caller) {
		// A correction is authorised again in its turn: the participation, its audience or the seat may have changed while it waited.
		if (kind === 'correct') {
			const denied = authorize(caller, 'values.correct', { target: correctable(session, caller, p.target) });
			if (denied) return denied;
		}
		const decided = caller.kind === 'seat' && (kind === 'put' || kind === 'delete') ? decideWritten(session, kind, p, caller) : decideTarget(session, kind, p, countJsonNodes);
		if ('error' in decided) return decided;
		// A correction is held to the rule set's bounds on each value it sets, once, here, where the session's rule set is known.
		if (kind === 'correct') {
			const refused = valuesRefusal(ruleSetOf(session)?.views?.participation, p.set);
			if (refused) return refused;
		}
		const { before, after, also, answer } = /** @type {{ before: import('./targets.js').Target|null, after: import('./targets.js').Target, also?: import('./targets.js').Target, answer: Record<string, any> }} */ (decided);
		if (kind === 'put' && !before) {
			const why = boardNamesRefusal(targetFiles(after), boardsFiles(session));
			if (why) return { error: why, status: 409 };
		}
		const targets = new Map(session.targets).set(after.id, after);
		if (also) targets.set(also.id, also);
		const who = { seat: after.seat, incarnation: after.incarnation, person: after.person };
		const data = {
			put: before ? { ...who, audienceVersion: after.audienceVersion } : { ...who, rev: 1, result: after.values, ...(after.predecessor ? { predecessor: after.predecessor } : {}) },
			audience: { audience: after.audience, audienceVersion: after.audienceVersion },
			delete: {},
			correct: { expect: p.expect, set: p.set, rev: after.rev, before: before?.values, result: after.values }
		}[kind];
		const type = { put: before ? 'target.move' : 'target.put', audience: 'target.audience', delete: 'target.left', correct: 'values.correct' }[kind];
		const done = {
			change: { targets },
			answer,
			record: { type, target: after.id, data },
			reduction: kind === 'delete' || (kind === 'audience' && !!before && narrowsTarget(before, after)),
			...(kind === 'audience' && before && restrictsNothing(before, after) ? { unchanged: { ok: true, target: after.id, audienceVersion: before.audienceVersion } } : {}),
			apply() {
				session.targets = targets;
				tellTarget(session, before, after);
			}
		};
		if (kind === 'correct') return noted(session, caller, done, ...sheetNote(session, caller, /** @type {import('./targets.js').Target} */ (before), after, null));
		const name = nameOf(session, after);
		if (kind === 'delete') return noted(session, caller, done, `took ${name} off the table.`);
		return noted(session, caller, done, before ? `renamed ${nameOf(session, before)} to ${name}.` : caller.kind === 'seat' && caller.seat === after.seat ? `added ${name}.` : `added ${name}, played by ${session.players.get(after.seat)?.name}.`);
	}

	/**
	 * The sitting's prepared gifts, put once by the site: private to the host, who is sent them (`giftsChanged`). No record line.
	 * @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function decideGifts(session, p) {
		const decided = decideGiftList(session, p);
		if ('error' in decided) return decided;
		const { gifts } = decided;
		return {
			change: { gifts },
			answer: { ok: true, sitting: session.sittingId, count: gifts.length },
			apply() {
				session.gifts = gifts;
				tellGifts(session);
			}
		};
	}

	/**
	 * Give one prepared gift: the participation's sheet as the rule set's `give` leaves it, recorded as `gift.give`. Its values and
	 * revision do not change. @param {SessionRecord} session @param {Record<string, any>} p
	 */
	function decideGive(session, p, /** @type {Caller} */ caller) {
		const decided = decideGift(session, p, ruleSetOf(session));
		if ('error' in decided) return decided;
		const { before, after, targets, gift } = decided;
		const done = {
			change: { targets },
			answer: { ok: true, gift: gift.id, target: after.id },
			record: { type: 'gift.give', target: after.id, data: { gift: gift.id } },
			apply() {
				session.targets = targets;
				tellTarget(session, before, after);
				if (!owns(caller, after)) tellOwner(session, after, `Received ${gift.name}.`);
				tellGifts(session);
			}
		};
		return noted(session, caller, done, ...sheetNote(session, caller, before, after, `Received ${gift.name}.`));
	}

	/** The host's seats are sent the gift list as it now stands, who each was given to included. @param {SessionRecord} session */
	function tellGifts(session) {
		const gifts = giftsView(session);
		for (const s of socketsInRoom(session.sessionId)) if (session.players.get(s.data.playerId)?.host) s.emit('giftsChanged', { gifts });
	}

	return { decideDoor, decideSeat, decideItems, correctable, decideTargets, actionWho, decideActionOp, decideGifts, decideGive };
}
