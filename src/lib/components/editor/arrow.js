// The pen's arrow. js-draw's has a head hardly wider than its line, and reads as a plain line.
import { Path, PathCommandType, Stroke } from 'js-draw';

/** The head's length in widths of the line, at most this much of the arrow, and half its breadth in lengths of itself. */
const HEAD = 5;
const MOST = 0.6;
const BREADTH = 0.4;

/** @type {import('js-draw').ComponentBuilderFactory} */
export const makeArrowBuilder = (start, viewport) => {
	let end = start;
	function build() {
		const line = end.pos.minus(start.pos);
		const along = line.normalized();
		const side = along.orthog();
		const half = Math.max(start.width, end.width) / 2;
		const head = Math.min(HEAD * 2 * half, MOST * line.length());
		const neck = end.pos.minus(along.times(head));
		const [first, ...rest] = [
			start.pos.plus(side.times(half)),
			neck.plus(side.times(half)),
			neck.plus(side.times(Math.max(half, head * BREADTH))),
			end.pos,
			neck.minus(side.times(Math.max(half, head * BREADTH))),
			neck.minus(side.times(half)),
			start.pos.minus(side.times(half))
		].map((point) => viewport.roundPoint(point));
		const path = new Path(first, [...rest, first].map((point) => ({ kind: PathCommandType.LineTo, point })));
		return new Stroke([{ startPoint: path.startPoint, commands: path.parts, style: { fill: start.color } }]);
	}
	return {
		getBBox: () => build().getBBox(),
		build,
		preview: (renderer) => build().render(renderer),
		addPoint: (point) => void (end = point)
	};
};
