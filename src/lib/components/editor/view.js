// What a seat sees of the board. Only this seat's view moves, and nothing of it is sent.
import { EditorEventType, Mat33, Rect2, Vec2, Viewport } from 'js-draw';
import { mapOf } from './layers.js';
import { squareSide } from './squares.js';

/** @typedef {import('./SafeImageComponent.js').SafeImageComponent} SafeImageComponent */

/** One press of Zoom in. */
const ZOOM = 1.25;
/** How large the board's contents are drawn at most when they are fitted to the window. */
const LARGEST = 2;
/** What is kept free over the board's contents, in rem, for each line of options or notices. It always is, so that the view need not move as options come and go. */
const ROW = 3.25;
/** Round the contents: to what stands over the board, with room for the handle over a token that is selected there, to the corner's buttons, and to the window's edges, in pixels on the screen. */
const TOP = 28;
const GAP = 8;
const EDGE = 16;
/** A square, or a token where there are none, is too small to play by under so many pixels, and is made so many: a target a finger can press. */
const SMALL = 28;
const FINGER = 44;

/** Where on a line the middle of something as long as `size` stands: at `wanted`, or the nearest place where it is all inside the room, or fills it when it is longer. @param {number} wanted @param {number} from @param {number} room @param {number} size */
const within = (wanted, from, room, size) => Math.min(Math.max(wanted, from + Math.min(room - size / 2, size / 2)), from + Math.max(room - size / 2, size / 2));

/**
 * @param {import('js-draw').Editor} editor
 * @param {{ contents: () => import('js-draw').AbstractComponent[], over: () => { top: number, lines: number, corner: Rect2 | null }, fitted?: boolean }} options `contents`:
 *   what is on the board; `over`: what stands over it, in pixels on the screen: how far down the options and the notices reach, the lines that are kept for them, and the buttons in its corner; `fitted`: the view it starts
 *   with is the one that shows all of it
 */
export function createView(editor, { contents, over, fitted = false }) {
	/** What the board's contents take up; none on an empty board. */
	const contentsBox = () => {
		const shown = contents();
		return shown.length ? Rect2.union(...shown.map((comp) => comp.getBBox())) : null;
	};
	/** The window but for what stands over it. */
	function free() {
		const { x, y } = editor.viewport.getScreenRectSize();
		const { top, lines, corner } = over();
		const from = Math.min(y / 2, Math.max(top, lines * ROW * parseFloat(getComputedStyle(document.documentElement).fontSize)) + TOP);
		return { area: new Rect2(EDGE, from, x - 2 * EDGE, y - from - EDGE), corner: corner?.grownBy(GAP) ?? null };
	}
	/** Upright, with a place of the board at one of the screen. @param {number} scale @param {import('js-draw').Point2} place @param {import('js-draw').Point2} at */
	const show = (scale, place, at) =>
		editor.dispatchNoAnnounce(Viewport.transformBy(editor.viewport.screenToCanvasTransform.rightMul(Mat33.translation(at)).rightMul(Mat33.scaling2D(scale)).rightMul(Mat33.translation(place.times(-1)))));

	/** The view as fit() left it: while it stands, the board stays fitted. @type {Mat33 | null} */
	let fittedView = fitted ? editor.viewport.transform : null;
	const isFitted = () => !!fittedView?.eq(editor.viewport.transform);
	let size = editor.viewport.getScreenRectSize();

	/** The board's contents as large as the window takes them, and in its middle, or as near to it as nothing stands over them. */
	function fit() {
		const box = contentsBox();
		if (!box) return;
		const { area, corner } = free();
		const laid = (/** @type {Rect2} */ room) => {
			const scale = Math.min(LARGEST, room.w / box.w, room.h / box.h);
			const [w, h] = [box.w * scale, box.h * scale];
			const at = Vec2.of(within(area.center.x, room.x, room.w, w), within(area.center.y, room.y, room.h, h));
			return { scale, at, covered: !!corner?.intersects(new Rect2(at.x - w / 2, at.y - h / 2, w, h)) };
		};
		let best = laid(area);
		// Beside the corner's buttons, or above them
		if (best.covered && corner) best = [new Rect2(area.x, area.y, corner.x - area.x, area.h), new Rect2(area.x, area.y, area.w, corner.y - area.y)].filter((room) => room.w > 0 && room.h > 0).map(laid).sort((a, b) => b.scale - a.scale)[0] ?? best;
		show(best.scale, box.center, best.at);
		fittedView = editor.viewport.transform;
	}

	/** What a token is to be seen by: a square of the map, else its own size. @param {SafeImageComponent} token */
	const unit = (token) => squareSide(mapOf(contents())) || token.getPictureBBox().maxDimension;

	/** A token and what is round it, no further than the board goes. @param {SafeImageComponent} token @param {number} scale */
	function near(token, scale) {
		const box = /** @type {Rect2} */ (contentsBox());
		const { middle } = token.getReach();
		const { area } = free();
		const at = area.center.minus(middle.minus(box.center).times(scale));
		show(scale, box.center, Vec2.of(within(at.x, area.x, area.w, box.w * scale), within(at.y, area.y, area.h, box.h * scale)));
		// At the board's end it may stand under the corner's buttons
		if (!clear(token.getPictureBBox())) show(scale, middle, area.center);
	}

	/** A panel opened beside the board, or the window changed: what was in the middle stays there, and a fitted board is fitted again. */
	const { remove } = editor.notifier.on(EditorEventType.DisplayResized, (/** @type {any} */ { newSize }) => {
		const before = size;
		// Told in the middle of a drawing, the viewport does not know of it yet
		editor.viewport.updateScreenSize(newSize);
		size = editor.viewport.getScreenRectSize();
		if (isFitted()) fit();
		else if (before.x && before.y) editor.dispatchNoAnnounce(Viewport.transformBy(Mat33.translation(editor.viewport.screenToCanvasTransform.transformVec3(size.minus(before).times(0.5)))));
	});

	/** @param {number} scale @param {import('js-draw').Point2} [round] */
	const zoom = (scale, round = editor.viewport.visibleRect.center) => editor.dispatchNoAnnounce(Viewport.transformBy(Mat33.scaling2D(scale, round)));

	return {
		contentsBox,
		fit,
		/** Room was given or taken over a board that is seen whole. */
		refit: () => isFitted() && fit(),
		isFitted,
		zoomIn: () => zoom(ZOOM),
		zoomOut: () => zoom(1 / ZOOM),
		/** The view a scene opens with: all of it, or where it would be too small that way, the seat's own token and what is round it. @param {SafeImageComponent | null} [own] */
		open(own) {
			fit();
			if (own && unit(own) * editor.viewport.getScaleFactor() < SMALL) near(own, FINGER / unit(own));
		},
		/** Bring a token into view where it is not, or is too small to press. @param {SafeImageComponent} token */
		bring(token) {
			const scale = editor.viewport.getScaleFactor();
			const large = Math.max(scale, FINGER / unit(token));
			if (large > scale || !clear(token.getPictureBBox())) near(token, large);
		},
		clear,
		/** The middle of what nothing stands over, on the board. */
		middle: () => editor.viewport.screenToCanvas(free().area.center),
		stop: remove
	};

	/** Whether a box on the board is in view, and nothing stands over it. @param {Rect2} box */
	function clear(box) {
		const { area, corner } = free();
		const there = box.transformedBoundingBox(editor.viewport.canvasToScreenTransform);
		return area.grownBy(1).containsRect(there) && !corner?.intersects(there);
	}
}

/** @typedef {ReturnType<typeof createView>} View */
