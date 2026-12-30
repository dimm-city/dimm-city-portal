import { SelectionTool, Vec2 } from 'js-draw';
import { GRID, partOf } from './squares.js';

/** @typedef {import('./SafeImageComponent.js').SafeImageComponent} SafeImageComponent */

/** The line of the grid on a board with no map. */
const LINE = ['rgba(135, 135, 135, 0.14)'];
/** The lines of a map's squares, on whatever picture: a light one with a dark one along it, so that one of the two is seen. */
const MAP_LINES = ['rgba(255, 255, 255, 0.4)', 'rgba(0, 0, 0, 0.4)'];
/** The dashes of the lines that only the host sees, while they set the squares, in pixels on the screen, and their own colours. */
const DASH = [3, 5];
const GUIDES = ['rgba(255, 255, 255, 0.7)', 'rgba(0, 0, 0, 0.7)'];

/** Below this many screen pixels per cell the grid is hidden: it would only wash the canvas grey. */
const MIN_CELL_PX = 5;

/** The host sets the squares of the map now: as many as they typed are drawn on their own page, dashed when they are not shown. @type {{ across: number | null } | null} */
let previewed = null;

/**
 * Draw the squares a map has, if they are to be seen, or on a board with no map a faint grid all over it: hairlines on the screen, at any zoom.
 * @param {any} canvas @param {SafeImageComponent | null} map
 */
export function drawSquares(canvas, map) {
	const across = map?.map ? (previewed ?? (map.map.lines ? map.map : null))?.across : null;
	const toScreen = canvas.getCanvasToScreenTransform();
	// What the squares cover, in the units they are in, and how they come to the screen
	const { x, y, w, h } = map ? partOf(map) : canvas.getVisibleRect();
	const matrix = map ? toScreen.rightMul(map.image.transform) : toScreen;
	const cell = map ? (across ? w / across : 0) : GRID;
	if (!(cell * matrix.transformVec3(Vec2.unitX).magnitude() >= MIN_CELL_PX)) return;
	/** Where the lines across one side stand. @param {number} from @param {number} length @returns {number[]} */
	const along = (from, length) => {
		const first = map ? from : Math.ceil(from / cell) * cell;
		// The last line is the box's edge, but for a rounding
		return Array.from({ length: Math.max(0, Math.floor((from + length - first) / cell + 0.001) + 1) }, (_, i) => first + i * cell);
	};
	const lines = [...along(x, w).map((at) => [Vec2.of(at, y), Vec2.of(at, y + h)]), ...along(y, h).map((at) => [Vec2.of(x, at), Vec2.of(x + w, at)])];

	const { ctx } = canvas;
	const ratio = window.devicePixelRatio || 1;
	const wide = Math.max(1, Math.round(ratio));
	// An upright or a level line lies on whole pixels of the screen: anywhere else it is two, and faint
	const whole = (/** @type {number} */ n) => (Math.round(n * ratio - wide / 2) + wide / 2) / ratio;
	ctx.save();
	ctx.lineWidth = wide / ratio;
	const guides = !!map && !map.map?.lines;
	if (guides) ctx.setLineDash(DASH);
	(guides ? GUIDES : map ? MAP_LINES : LINE).forEach((colour, i) => {
		ctx.strokeStyle = colour;
		ctx.beginPath();
		for (const line of lines) {
			const [start, end] = line.map((at) => matrix.transformVec2(at).plus(Vec2.of(i, i).times(wide / ratio)));
			const [upright, level] = [Math.abs(start.x - end.x) < 0.01, Math.abs(start.y - end.y) < 0.01];
			ctx.moveTo(upright ? whole(start.x) : start.x, level ? whole(start.y) : start.y);
			ctx.lineTo(upright ? whole(start.x) : end.x, level ? whole(start.y) : end.y);
		}
		ctx.stroke();
	});
	ctx.restore();
}

/**
 * The grid: a map's squares, where the host has them drawn, and on a board with no map a faint one all over it. It is drawn on the map and under
 * all that stands on it. It is no component of the image, so it is never selected, erased, synced or saved, and it takes no part in js-draw's
 * z-index bookkeeping.
 * @param {import('js-draw').Editor} editor @param {() => SafeImageComponent | null} getMap - the scene's map
 * @returns {{ preview: (squares: { across: number | null } | null) => void }} `preview`: the host sets the squares now; null when they do not
 */
export function addGrid(editor, getMap) {
	previewed = null;
	const image = /** @type {any} */ (editor.image);
	const { background, renderWithCache } = image;
	const { render } = background;
	/** Drawn on the screen: a file and a copy of the board have no grid. */
	let shown = false;
	/** The map, once it is drawn. @type {SafeImageComponent | null} */
	let map = null;
	image.renderWithCache = (/** @type {any[]} */ ...args) => {
		shown = true;
		try {
			renderWithCache.apply(image, args);
		} finally {
			shown = false;
			if (map) map.drawn = false;
		}
	};
	// The background comes first. After it the map is drawn, ahead of its turn in the image, and its squares on it
	background.render = (/** @type {any} */ canvas, /** @type {any} */ visible) => {
		render.call(background, canvas, visible);
		if (!shown) return;
		map = getMap();
		if (map) {
			map.render(canvas);
			map.drawn = true;
			// A map in the hand is off the board, and is drawn with its squares over it
		} else if (editor.toolController.getMatchingTools(SelectionTool).some((tool) => tool.getSelectedObjects().some((thing) => /** @type {any} */ (thing).map))) return;
		drawSquares(canvas, map);
	};
	return {
		preview(squares) {
			previewed = squares;
			editor.queueRerender();
		}
	};
}
