/**
 * What each write to a table's seats, items and participations decides: the new state to store, the answer, what the sitting's
 * record holds of it, and what to do once it is stored (`apply`). A rule-set action is decided here too, with the dice as they fell.
 * `writeOp` stores the decision and then applies it.
 */

import { ID_PATTERN, authorize, owns } from './callers.js';
import { parseDice } from './dice.js';
import { boardNamesRefusal, itemFiles } from './files.js';
import { decideGift, decideGiftList, placeSheetData } from './gifts.js';
import { decideItem } from './items.js';
import { MAX_PLAYERS } from './limits.js';
import { hidesItem, narrowsTarget, restrictsNothing } from './records.js';
import { MAX_SEAT_IDS } from './roomExport.js';
import { decideAction } from './rulesets.js';
import { newPlayer, newSecret } from './seats.js';
import { decideTarget, mayRead, targetFiles } from './targets.js';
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
 *   boardsFiles: ReturnType<typeof import('./tableFiles.js').createTableFiles>['boardsFiles']
 * }} deps
 */
export function createDecisions({ ruleSetOf, sockets, boardsFiles }) {
	const { broadcastPlayers, tellRemoved, socketsInRoom, dropSocket, startEmptyTimerIfNeeded, tellItem, tellTarget, tellOwner } = sockets;

	/** The roles the table's rule set gives an action, or undefined when it has none by that name. @param {SessionRecord} session @param {unknown} action */
	function actionWho(session, action) {
		const rules = ruleSetOf(session);
		return rules && typeof action === 'string' && Object.hasOwn(rules.actions, action) ? rules.actions[action].who : undefined;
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
		return {
			change: { targets },
			answer: decided.answer,
			record: decided.record,
			apply() {
				session.targets = targets;
				tellTarget(session, decided.before, after);
				if (decided.notice && !owns(caller, after)) tellOwner(session, after, decided.notice);
			}
		};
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
	 * @param {Caller['kind']} [by] - who takes a seat away: its holder is told so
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
			const player = newPlayer(name, false, null, newSecret(), { id, incarnation });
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
			const byHost = by === 'seat' || by === 'person';
			const leaving = byHost ? [...session.targets.values()].filter((t) => t.state === 'present' && t.seat === id && t.incarnation === seat.incarnation) : [];
			const targets = new Map(session.targets);
			for (const t of leaving) targets.set(t.id, { ...t, state: 'left' });
			// On a browser's table the host's Remove keeps a user out until the host lets them back in; a guest has no user to know
			// again (the table's lock is for them). The newest MAX_SEAT_IDS are kept. An API table's seats are its caller's to make.
			const userId = byHost && !session.api ? seat.userId : null;
			const removed = userId ? [...session.removed.filter((r) => r.userId !== userId), { seat: id, name: seat.name, userId }].slice(-MAX_SEAT_IDS) : session.removed;
			return {
				change: { players: [...session.players.values()].filter((q) => q !== seat), epochs, chat, diceRolls, targets, removed },
				answer: { ok: true, seat: id },
				record: { type: 'seat.delete', data: { seat: id, incarnation: seat.incarnation } },
				reduction: true,
				apply() {
					session.players.delete(id);
					Object.assign(session, { epochs, chat, diceRolls, targets, removed });
					for (const t of leaving) tellTarget(session, t, /** @type {any} */ (targets.get(t.id)));
					// Whoever sits there is disconnected at once, and its tickets are for an incarnation that is over.
					const reason = byHost ? 'The host removed you from the table.' : 'Your seat at this table was taken away.';
					for (const s of socketsInRoom(session.sessionId)) if (s.data.playerId === id) dropSocket(session, s, 'seatRemoved', reason);
					seat.connections = 0;
					broadcastPlayers(session);
					if (userId) tellRemoved(session);
					startEmptyTimerIfNeeded(session);
				}
			};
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

	/** @param {SessionRecord} session @param {'put'|'audience'|'update'|'delete'} kind @param {Record<string, any>} p */
	function decideItems(session, kind, p) {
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
		return {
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
	}

	/**
	 * What `authorize` needs to know about the participation a correction names, as the table stands: null when there is none.
	 * @param {SessionRecord} session @param {Caller} caller @param {unknown} id
	 */
	function correctable(session, caller, id) {
		const target = typeof id === 'string' ? session.targets.get(id) : undefined;
		const seat = caller.kind === 'seat' ? session.players.get(caller.seat) : undefined;
		if (!target || !seat || seat.incarnation !== /** @type {any} */ (caller).incarnation) return null;
		return { owner: owns(caller, target), canSee: mayRead(viewer(seat, /** @type {any} */ (caller).person), target) };
	}

	/** @param {SessionRecord} session @param {'put'|'delete'|'audience'|'correct'} kind @param {Record<string, any>} p @param {Caller} caller */
	function decideTargets(session, kind, p, caller) {
		// A correction is authorised again in its turn: the participation, its audience or the seat may have changed while it waited.
		if (kind === 'correct') {
			const denied = authorize(caller, 'values.correct', { target: correctable(session, caller, p.target) });
			if (denied) return denied;
		}
		const decided = decideTarget(session, kind, p, countJsonNodes);
		if ('error' in decided) return decided;
		const { before, after, also, answer } = decided;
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
		return {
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
		return {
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
	}

	/** The host's seats are sent the gift list as it now stands, who each was given to included. @param {SessionRecord} session */
	function tellGifts(session) {
		const gifts = giftsView(session);
		for (const s of socketsInRoom(session.sessionId)) if (session.players.get(s.data.playerId)?.host) s.emit('giftsChanged', { gifts });
	}

	return { decideDoor, decideSeat, decideItems, correctable, decideTargets, actionWho, decideActionOp, decideGifts, decideGive };
}
