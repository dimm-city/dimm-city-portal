// The turn order as the host changes it: the hub keeps what it is sent, whole (src/lib/server/turns.js).

/** @typedef {{ id: string, name: string, roll: number | null, seat?: string }} Turn `seat`: the player whose turn it is then */
/** @typedef {{ round: number, now: string, order: Turn[] }} Turns `round`: 0 until the first turn; `now`: whose turn it is, '' before that */

/** The highest roll first; who has none yet is last, and equals stay as they are. @param {Turn[]} order */
const sorted = (order) => [...order].sort((a, b) => (b.roll ?? -1e9) - (a.roll ?? -1e9));

/** @param {Turns} turns @param {Turn} turn - a new one, or one that is there with another name or roll @returns {Turns} */
export const withTurn = (turns, turn) => {
	const there = turns.order.some((t) => t.id === turn.id);
	return begun({ ...turns, order: sorted(there ? turns.order.map((t) => (t.id === turn.id ? turn : t)) : [...turns.order, turn]) });
};

/** Once the turns go round it is always somebody's. @param {Turns} turns @returns {Turns} */
const begun = (turns) => ({ ...turns, now: turns.round && turns.order.length ? turns.now || turns.order[0].id : '' });

/** The next one's turn, or the first one's when nobody has had theirs; after the last a new round. @param {Turns} turns @returns {Turns} */
export function nextTurn(turns) {
	const { round, now, order } = turns;
	if (!round) return begun({ ...turns, round: 1 });
	const at = order.findIndex((t) => t.id === now) + 1;
	return at < order.length ? { ...turns, now: order[at].id } : { ...turns, round: round + 1, now: order[0]?.id ?? '' };
}

/** Without one of them; when it was their turn, it is the next one's. @param {Turns} turns @param {string} id @returns {Turns} */
export function withoutTurn(turns, id) {
	const after = turns.now === id ? nextTurn(turns) : turns;
	return begun({ ...after, now: after.now === id ? '' : after.now, order: turns.order.filter((t) => t.id !== id) });
}

/** Whose turn it is, and who comes after them. @param {Turns} turns @returns {{ now?: Turn, next?: Turn }} */
export function atTurn(turns) {
	const at = turns.order.findIndex((t) => t.id === turns.now);
	return at < 0 ? {} : { now: turns.order[at], next: turns.order.length > 1 ? turns.order[(at + 1) % turns.order.length] : undefined };
}
