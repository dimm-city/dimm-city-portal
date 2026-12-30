/**
 * What a seat, a reader or the table is shown: the seats as others see them, the feed of chat and rolls a seat may read, the state
 * a seat is sent when it joins. Pure functions of a table's record; nothing here sends anything.
 */

import { itemFor } from './items.js';
import { targetFor } from './targets.js';
import { ruleSetFor } from './rulesets.js';
import { scenesView } from './scenes.js';
import { MAX_CHAT_MESSAGES, MAX_DICE_ROLLS, MAX_PLAYERS } from './limits.js';
import { fail } from './values.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./types.js').ChatMessage} ChatMessage */
/** @typedef {import('./types.js').DiceRoll} DiceRoll */

/** @param {PlayerRecord} p */
export function publicPlayer(p) {
	return {
		id: p.id,
		name: p.name,
		connected: p.connections > 0,
		tokenComponentId: p.host ? null : p.tokenComponentId,
		...(p.host ? {} : { colour: p.colour })
	};
}

/**
 * The roster, and whether the table is locked (anyone may know that much), as `seat` is shown it: the host is also told which
 * seats have no user (`guest`), which the host's Remove question needs; nobody else learns who is signed in.
 * @param {SessionRecord} session @param {PlayerRecord|undefined} seat
 */
export function playersView(session, seat) {
	const shown = seat?.host ? (/** @type {PlayerRecord} */ p) => ({ ...publicPlayer(p), guest: !p.userId }) : publicPlayer;
	return {
		host: shown(session.host),
		players: [...session.players.values()].filter((p) => !p.host).map(shown),
		locked: session.locked
	};
}

/** The people the host removed from a browser's table, as the host is shown them: by the seat they held, never by their user. @param {SessionRecord} session */
export const removedView = (session) => session.removed.map(({ seat, name }) => ({ seat, name }));

/** Whether a private message or roll is for this seat; one with no list is for everyone. @param {{ id: string }} seat @param {{ to?: string[] }} thing */
export const isForSeat = (seat, thing) => !thing.to || thing.to.includes(seat.id);

/**
 * The time of a new message or roll: now, and later than any the table holds, so that each has a number of its own in the
 * events feed (`eventsFor`) that counts nothing a reader was not shown. @param {SessionRecord} session
 */
export const feedTime = (session) => Math.max(Date.now(), (session.chat.at(-1)?.at ?? 0) + 1, (session.diceRolls.at(-1)?.at ?? 0) + 1);

/**
 * `GET /rooms/{room}/events?after=n`: what was said and rolled at the table, oldest first, as this reader may see it, by the
 * one rule the socket feed follows (`isForSeat`): a seat gets the public ones and the private ones it is in; the operator and a
 * site, who hold no seat, the public ones. An event's `id` is its time in ms, unique at the table: a reader learns nothing
 * from the numbers it is not sent. What the table holds is what a seat that joins is sent (the last 100 messages, 50 rolls).
 * @param {SessionRecord} session @param {PlayerRecord|undefined} seat @param {unknown} after
 */
export function eventsFor(session, seat, after = 0) {
	const from = typeof after === 'string' && /^\d{1,16}$/.test(after) ? Number(after) : after;
	if (!Number.isSafeInteger(from) || /** @type {number} */ (from) < 0) return fail(400, 'after is a whole number.');
	const shown = (/** @type {{ to?: string[], at: number }} */ e) => (seat ? isForSeat(seat, e) : !e.to) && e.at > /** @type {number} */ (from);
	const head = (/** @type {ChatMessage|DiceRoll} */ e, /** @type {string} */ type) => ({ id: e.at, at: new Date(e.at).toISOString(), type, seat: e.playerId, name: e.playerName });
	const events = [
		...session.chat.filter(shown).map((m) => ({ ...head(m, m.note ? 'note' : 'chat'), data: { text: m.text, ...(m.note === 'sheet' ? { sheet: true } : {}), ...(m.to ? { to: m.to } : {}) } })),
		...session.diceRolls.filter(shown).map((r) => {
			const { sessionId: _s, playerId: _p, playerName: _n, at: _a, diceTheme: _d, ...data } = r;
			return { ...head(r, 'roll'), data };
		})
	].sort((a, b) => a.id - b.id);
	return { ok: true, room: session.sessionId, events };
}

/**
 * What a feed keeps: exactly what some seat's last `max` would show it. A public entry is kept while it
 * is among the last `max` public ones (a seat that joins later sees those); a private one while it is
 * among the last `max` its sender or a recipient at the table may see. So private talk never takes the
 * place of what another seat would see, and nobody can count it from what they are sent.
 * @template {{ to?: string[] }} T
 * @param {T[]} feed - oldest first
 * @param {number} max
 * @param {Map<string, PlayerRecord>} seats
 * @returns {T[]}
 */
export function trimFeed(feed, max, seats) {
	let publicNewer = 0;
	/** @type {Map<string, number>} */
	const privateNewer = new Map();
	const kept = [];
	for (let i = feed.length - 1; i >= 0; i--) {
		const entry = feed[i];
		if (!entry.to) {
			if (publicNewer < max) kept.push(entry);
			publicNewer += 1;
			continue;
		}
		if (entry.to.some((id) => seats.has(id) && publicNewer + (privateNewer.get(id) ?? 0) < max)) kept.push(entry);
		for (const id of entry.to) privateNewer.set(id, (privateNewer.get(id) ?? 0) + 1);
	}
	return kept.reverse();
}

/**
 * Who reads, for `itemFor` and `targetFor`: a seat, as the person its caller is (`seatCaller`, `socketPerson`), else nobody. `staff` marks a site or an
 * operator over the API, read as the host seat but no seat: it still sees the participations that have left.
 * @param {PlayerRecord} seat
 * @param {string|null} [person]
 * @param {boolean} [staff]
 */
export const viewer = (seat, person = null, staff = false) => ({ id: seat.id, host: seat.host, incarnation: seat.incarnation, person: staff ? null : (person ?? null), ...(staff ? { staff } : {}) });

/**
 * What a seat is sent of the table's state: its history is what it was shown, nothing more.
 * @param {SessionRecord} session
 * @param {PlayerRecord} seat
 * @param {string|null} [person] - the person the seat's ticket named
 * @param {import('./rulesets.js').RuleSet|undefined} [pinned] - the rule set the table's sitting is pinned to (`ruleSetOf`)
 */
export function sessionState(session, seat, person = null, pinned = undefined) {
	return {
		sessionId: session.sessionId,
		sitting: session.sittingId,
		generation: session.generationId,
		paused: session.paused,
		ended: session.sittingEnded,
		name: session.name,
		apiTable: !!session.api,
		managed: session.owner !== null,
		...playersView(session, seat),
		diceRolls: session.diceRolls.filter((r) => isForSeat(seat, r)).slice(-MAX_DICE_ROLLS),
		chat: session.chat.filter((m) => isForSeat(seat, m)).slice(-MAX_CHAT_MESSAGES).map(({ op, ...shown }) => shown),
		items: [...session.items.values()].map((item) => itemFor(seat, item)).filter((item) => item !== null),
		targets: [...session.targets.values()].map((target) => seatsTarget(session, viewer(seat, person), target)).filter((target) => target !== null),
		// The sitting's prepared gifts are the host's alone.
		...(seat.host ? { gifts: giftsView(session), removed: removedView(session) } : {}),
		ruleset: ruleSetFor(pinned, !!session.api),
		turns: session.turns,
		sceneId: session.sceneId,
		// The names of the scenes to come are the host's alone.
		...(seat.host ? { scenes: scenesView(session) } : {}),
		fog: session.fog.map((entry) => entry.op)
	};
}

/**
 * The sitting's prepared gifts as the host is sent them: each with `givenTo`, the participations it was given to, in order, as the
 * sitting's record says (its `gift.give` lines), so the list says the same after a reload or a restart. @param {SessionRecord} session
 */
export function giftsView(session) {
	/** @type {Map<string, string[]>} */
	const given = new Map();
	for (const line of session.records.get(session.sittingId)?.lines ?? []) {
		if (!line.includes('"gift.give"')) continue;
		const { type, target, data } = JSON.parse(line);
		if (type === 'gift.give') given.set(data.gift, [...(given.get(data.gift) ?? []), target]);
	}
	return (session.gifts ?? []).map((gift) => ({ ...gift, givenTo: given.get(gift.id) ?? [] }));
}

/**
 * When each sheet shown to the table and not hidden since was shown, by participation id: held in memory with the table, as the
 * copies the other seats were sent are, and never stored. A new sitting starts with none (its participations are new). @param {SessionRecord} session
 */
export function shownSheets(session) {
	const held = /** @type {any} */ (session);
	if (held.shownFor !== session.sittingId) Object.assign(held, { shownFor: session.sittingId, shown: new Map() });
	return /** @type {Map<string, number>} */ (held.shown);
}

/**
 * A participation as a seat is sent it (`targetFor`), its owner told since when it stands shown to the table (`shownToTable`).
 * @param {SessionRecord} session @param {Parameters<typeof targetFor>[0]} who @param {Parameters<typeof targetFor>[1]} target
 */
export function seatsTarget(session, who, target) {
	const t = targetFor(who, target);
	const at = t?.mine && shownSheets(session).get(t.id);
	return at ? { ...t, shownToTable: at } : t;
}

/** Where a table stands: `none` (no sitting yet), `active`, `paused`, `ended` or `closed`. @param {SessionRecord} session */
export const stateOf = (session) => (session.closed ? 'closed' : !session.sittingId ? 'none' : session.sittingEnded ? 'ended' : session.paused ? 'paused' : 'active');

/**
 * The recipients of a private message or roll: the sender and the seats named. `undefined` when it is public.
 * @param {SessionRecord} session
 * @param {PlayerRecord} sender
 * @param {unknown} value
 * @returns {string[]|undefined|{ error: string }}
 */
export function recipientsOf(session, sender, value) {
	if (value === undefined || value === null) return undefined;
	const named = /** @type {string[]} */ (value);
	if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PLAYERS || named.some((id) => typeof id !== 'string' || !session.players.has(id))) {
		return { error: 'Those are not seats at this table.' };
	}
	const to = [...new Set([sender.id, ...named])];
	// A guest is a seat with no site user; the setting turns private messages and rolls off for them.
	if (!session.privateForGuests && to.some((id) => !session.players.get(id)?.userId)) {
		return { error: 'Private messages and rolls are off for guests.' };
	}
	return to;
}
