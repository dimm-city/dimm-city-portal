// Whether fog hides a place on the board. No Svelte and no DOM, so it is tested alone (tests/server/fog/fogAt.test.js).

/** @param {[number, number][]} points @param {number} x @param {number} y how far the place is from the stroke's line */
function distanceTo(points, x, y) {
	let nearest = Infinity;
	points.forEach(([x1, y1], i) => {
		const [x2, y2] = points[i + 1] ?? [x1, y1];
		const length = (x2 - x1) ** 2 + (y2 - y1) ** 2;
		const along = length ? Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / length)) : 0;
		nearest = Math.min(nearest, Math.hypot(x - x1 - along * (x2 - x1), y - y1 - along * (y2 - y1)));
	});
	return nearest;
}

/** The last operation that reaches a place says whether it is hidden. @param {Record<string, any>[]} ops @param {number} x @param {number} y */
export function hiddenAt(ops, x, y) {
	const last = ops.findLast((op) => op.op === 'cover' || distanceTo(op.points, x, y) <= op.width / 2);
	return !!last && last.op !== 'erase';
}

/** How many places along each side of a box are looked at. */
const PLACES = 12;
const OF_TOKEN = 6;
const PARTS = 30;

/** Places all over a box. @param {{ x: number, y: number, w: number, h: number }} box @param {number} n - along each side */
const placesIn = ({ x, y, w, h }, n) => Array.from({ length: n ** 2 }, (_, i) => [x + ((i % n) + 0.5) * (w / n), y + (Math.floor(i / n) + 0.5) * (h / n)]);

/**
 * Whether fog hides all of a box: no place the host revealed shows, nor any of a grid of places all over it.
 * @param {Record<string, any>[]} ops @param {{ x: number, y: number, w: number, h: number }} box
 */
export function allHidden(ops, box) {
	if (!ops.length) return false;
	const { x, y, w, h } = box;
	const inside = (/** @type {[number, number]} */ [px, py]) => px >= x && px <= x + w && py >= y && py <= y + h;
	const revealed = ops.filter((op) => op.op === 'erase').flatMap((op) => op.points.filter(inside));
	return [...placesIn(box, PLACES), ...revealed].every(([px, py]) => hiddenAt(ops, px, py));
}

/**
 * The part of a box that shows: a box round what fog leaves of it, or all of it where it leaves nothing, or is not there.
 * @param {Record<string, any>[]} ops @param {{ x: number, y: number, w: number, h: number }} box
 */
export function shownOf(ops, box) {
	const [w, h] = [box.w / PARTS, box.h / PARTS];
	const shown = ops.length ? placesIn(box, PARTS).filter(([x, y]) => !hiddenAt(ops, x, y)) : [];
	if (!shown.length) return box;
	// What shows may go on nearly to the next place
	const [xs, ys] = [0, 1].map((side) => shown.map((place) => place[side]));
	const [x, y] = [Math.max(box.x, Math.min(...xs) - w), Math.max(box.y, Math.min(...ys) - h)];
	return { x, y, w: Math.min(box.x + box.w, Math.max(...xs) + w) - x, h: Math.min(box.y + box.h, Math.max(...ys) + h) - y };
}

/** Whether fog hides any of a box as small as a token's. @param {Record<string, any>[]} ops @param {{ x: number, y: number, w: number, h: number }} box */
export const anyHidden = (ops, box) => placesIn(box, OF_TOKEN).some(([x, y]) => hiddenAt(ops, x, y));
