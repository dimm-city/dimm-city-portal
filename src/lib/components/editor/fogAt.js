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
