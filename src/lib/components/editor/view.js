// What a seat sees of the board. Only this seat's view moves, and nothing of it is sent.
import { EditorEventType, Mat33, Rect2, Vec2, Viewport } from 'js-draw';
import { on } from 'svelte/events';
import { mapOf } from './layers.js';
import { squareSide } from './squares.js';

/** @typedef {import('./SafeImageComponent.js').SafeImageComponent} SafeImageComponent */

/** One press of Zoom in. */
const ZOOM = 1.25;
/** The wheel's way, in pixels, that makes the board twice as large, how much more a pinch on a touchpad counts, whose way is short, and the most that one turn of the wheel does. */
const TWICE = 400;
const PINCH = 10;
const TURN = 0.3;
/** How far the wheel goes where the browser counts in lines, for each of them. */
const LINE = 33;
/** How small the board's contents, and how large a unit of the board, can be made with the wheel and the buttons, in pixels on the screen. */
const LEAST_WHOLE = 120;
const MOST_UNIT = 12;
/** How large the board's contents are drawn at most when they are fitted to the window. */
const LARGEST = 2;
/** What is kept free over the board's contents, in rem, for each line of options or notices. It always is, so that the view need not move as options come and go. */
const ROW = 3.25;
/** Round the contents: to what stands over the board, with room for the handle over a token that is selected there, to the corner's buttons, and to the window's edges, in pixels on the screen. */
const TOP = 28;
const GAP = 16;
const EDGE = 16;
/** Round a map that is taken up, for the handles of its frame, in pixels on the screen. */
const HANDLES = 28;
/** A square, or a token where there are none, is too small to play by under so many pixels, and is made so many: a target a finger can press. */
const SMALL = 28;
const FINGER = 44;
/** A board that is seen whole is made smaller as its room goes, but not to less than this much of its size where that is under so many pixels: its things could no longer be told, and part of it is shown instead, as large as it was. */
const LEAST = 0.7;
const TOLD = 320;
/** Where the map has the whole window the dice tray lies over a corner of it: this much of the map at the most. */
const CORNER = 0.25;

/** Where on a line the middle of something as long as `size` stands: at `wanted`, or the nearest place where it is all inside the room, or fills it when it is longer. @param {number} wanted @param {number} from @param {number} room @param {number} size */
const within = (wanted, from, room, size) => Math.min(Math.max(wanted, from + Math.min(room - size / 2, size / 2)), from + Math.max(room - size / 2, size / 2));

/** The room beside what stands in one of its lower corners, and the room over that. @param {Rect2} room @param {Rect2 | null} box */
function clearOf(room, box) {
	if (!box?.intersects(room)) return [room];
	const [right, end] = [room.x + room.w, box.x + box.w];
	const beside = box.x > room.x ? new Rect2(room.x, room.y, box.x - room.x, room.h) : new Rect2(end, room.y, right - end, room.h);
	return [beside, new Rect2(room.x, room.y, room.w, box.y - room.y)].filter(({ w, h }) => w > 0 && h > 0);
}

/**
 * @param {import('js-draw').Editor} editor
 * @param {{ contents: () => import('js-draw').AbstractComponent[], seen?: (all: Rect2) => Rect2, held: () => SafeImageComponent | null, over: () => { top: number, lines: number, under: boolean, start: number, end: number, said: Rect2 | null, tray: Rect2 | null, corner: Rect2 | null }, pans: () => boolean, fitted?: boolean }} options `contents`:
 *   what is on the board; `seen`: the part of what that takes up which fog leaves this seat to see; `held`: the token this seat plays with, which stays in view; `over`: what stands over the board, in pixels on the screen: how far down the options and the notices reach, the lines that are kept for
 *   them, whether a map that is seen whole may go on under the buttons in the corner, and with a corner under the dice tray, what the tools take at the start and a panel at the end, the notices, the dice tray and the buttons in its corner; `pans`: whether the wheel alone moves the view; `fitted`: the view it starts with is the one that shows all of it
 */
export function createView(editor, { contents, seen = (all) => all, held, over, pans, fitted = false }) {
	/** What the board's contents take up; none on an empty board. */
	const contentsBox = () => {
		const shown = contents();
		return shown.length ? Rect2.union(...shown.map((comp) => comp.getBBox())) : null;
	};
	/** What of it this seat is to see: all that fog leaves, with the token they play. */
	function seenBox() {
		const all = contentsBox();
		const part = all && seen(all);
		const token = held();
		return part && part !== all && token ? part.union(token.getPictureBBox()) : part;
	}
	/** What is kept free on every side for the handles of a map that is taken up. */
	let handles = 0;
	/** The window but for what stands over it. */
	function free() {
		const { x, y } = editor.viewport.getScreenRectSize();
		const { top, lines, under, start, end, tray, corner } = over();
		const from = Math.min(y / 2, Math.max(top, lines * ROW * parseFloat(getComputedStyle(document.documentElement).fontSize)) + TOP);
		return { area: new Rect2(EDGE + start, from, Math.max(FINGER, x - 2 * EDGE - start - end), Math.max(FINGER, y - from - EDGE)).grownBy(-handles), under: under && !handles, tray: tray?.grownBy(GAP) ?? null, corner: corner?.grownBy(GAP) ?? null };
	}
	/** Upright, with a place of the board at one of the screen. @param {number} scale @param {import('js-draw').Point2} place @param {import('js-draw').Point2} at */
	const show = (scale, place, at) =>
		editor.dispatchNoAnnounce(Viewport.transformBy(editor.viewport.screenToCanvasTransform.rightMul(Mat33.translation(at)).rightMul(Mat33.scaling2D(scale)).rightMul(Mat33.translation(place.times(-1)))));

	/** The view as fit() left it: while it stands, the board stays fitted. @type {Mat33 | null} */
	let fittedView = fitted ? editor.viewport.transform : null;
	const isFitted = () => !!fittedView?.eq(editor.viewport.transform);
	let size = editor.viewport.getScreenRectSize();
	/** The view before the board got the size it has, and what became of it: when the size is as it was, so is the view, where nobody moved it. @type {{ size: import('js-draw').Point2, view: Mat33, now: Mat33 } | null} */
	let earlier = null;

	/** How the board's contents stand as large as the window takes them, and in its middle, or as near to it as nothing stands over them. @param {Rect2} box */
	function whole(box) {
		const { area, under, tray, corner: buttons } = free();
		const corner = under ? null : buttons;
		const laid = (/** @type {Rect2} */ room) => {
			const scale = Math.min(LARGEST, room.w / box.w, room.h / box.h);
			const [w, h] = [box.w * scale, box.h * scale];
			const at = Vec2.of(within(area.center.x, room.x, room.w, w), within(area.center.y, room.y, room.h, h));
			return { scale, at, covered: [tray, corner].some((it) => (it?.intersection(new Rect2(at.x - w / 2, at.y - h / 2, w, h))?.area ?? 0) > (under ? w * h * CORNER : 0)) };
		};
		const best = laid(area);
		if (!best.covered) return best;
		const rooms = clearOf(area, tray).flatMap((room) => clearOf(room, corner));
		return rooms.map(laid).sort((a, b) => b.scale - a.scale)[0] ?? best;
	}
	function fit() {
		const box = seenBox();
		if (!box) return;
		const { scale, at } = whole(box);
		show(scale, box.center, at);
		fittedView = editor.viewport.transform;
	}
	/** Room was given or taken over the board: one that is seen whole stays so, and the token in hand does not stay under a notice or the dice tray. */
	function refit() {
		const box = seenBox();
		if (!box) return;
		const now = editor.viewport.getScaleFactor();
		const token = held();
		if (!isFitted()) {
			const { said, tray } = over();
			if (token && [said, tray].some((it) => it?.intersects(onScreen(token.getPictureBBox())))) near(token, now);
			return;
		}
		const { scale } = whole(box);
		if (scale >= LEAST * now || scale * box.maxDimension >= TOLD) return fit();
		if (token) near(token, now);
		else round(box.center, now);
		fittedView = editor.viewport.transform;
	}

	/** What a token is to be seen by: a square of the map, else its own size. @param {SafeImageComponent} token */
	const unit = (token) => squareSide(mapOf(contents())) || token.getPictureBBox().maxDimension;

	/** The most room that the dice tray leaves. */
	function largest() {
		const { area, tray } = free();
		return clearOf(area, tray).sort((a, b) => b.area - a.area)[0] ?? area;
	}
	/** A place and what is round it, no further than the board goes. @param {import('js-draw').Point2} place @param {number} scale */
	function round(place, scale) {
		const box = /** @type {Rect2} */ (contentsBox());
		const area = largest();
		const at = area.center.minus(place.minus(box.center).times(scale));
		show(scale, box.center, Vec2.of(within(at.x, area.x, area.w, box.w * scale), within(at.y, area.y, area.h, box.h * scale)));
	}
	/** @param {SafeImageComponent} token @param {number} scale */
	function near(token, scale) {
		const { middle } = token.getReach();
		round(middle, scale);
		// At the board's end it may stand under the corner's buttons
		if (!clear(token.getPictureBBox())) show(scale, middle, largest().center);
	}

	/** A panel opened beside the board, or the window changed: what was in the middle stays there, with the token that was in view, and a fitted board is fitted again. */
	const { remove } = editor.notifier.on(EditorEventType.DisplayResized, (/** @type {any} */ { newSize }) => {
		const before = size;
		// Told in the middle of a drawing, the viewport does not know of it yet
		editor.viewport.updateScreenSize(newSize);
		size = editor.viewport.getScreenRectSize();
		if (isFitted()) return refit();
		if (!before.x || !before.y) return;
		const view = editor.viewport.transform;
		if (earlier?.size.eq(size) && earlier.now.eq(view)) {
			editor.dispatchNoAnnounce(Viewport.transformBy(editor.viewport.screenToCanvasTransform.rightMul(earlier.view)));
			earlier = null;
			return;
		}
		const token = held();
		const seen = token && new Rect2(0, 0, before.x, before.y).intersects(onScreen(token.getPictureBBox()));
		editor.dispatchNoAnnounce(Viewport.transformBy(Mat33.translation(editor.viewport.screenToCanvasTransform.transformVec3(size.minus(before).times(0.5)))));
		if (seen && !clear(token.getPictureBBox())) near(token, editor.viewport.getScaleFactor());
		earlier = { size: before, view, now: editor.viewport.transform };
	});

	/** @param {number} scale @param {import('js-draw').Point2} [at] - the place on the board that stays where it is */
	function zoom(scale, at = editor.viewport.visibleRect.center) {
		const now = editor.viewport.getScaleFactor();
		const least = LEAST_WHOLE / (contentsBox()?.maxDimension || editor.viewport.visibleRect.maxDimension);
		const next = Math.min(Math.max(now * scale, Math.min(now, least)), Math.max(now, MOST_UNIT));
		editor.dispatchNoAnnounce(Viewport.transformBy(Mat33.scaling2D(next / now, at)));
	}
	/** Move the view with the board under it. @param {number} x @param {number} y - in pixels on the screen */
	const move = (x, y) => editor.dispatchNoAnnounce(Viewport.transformBy(Mat33.translation(editor.viewport.screenToCanvasTransform.transformVec3(Vec2.of(x, y)))));

	const board = editor.getRootElement();
	/**
	 * The wheel zooms at the pointer, also with Ctrl, which is how a browser tells of a pinch on a touchpad. With Shift it goes left and
	 * right, with Alt up and down, and a wheel that is pushed sideways goes that way.
	 * @param {WheelEvent} event
	 */
	function turn(event) {
		event.preventDefault();
		event.stopPropagation();
		const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE : board.clientHeight;
		const [x, y] = [event.deltaX * unit, event.deltaY * unit];
		const pinch = event.ctrlKey || event.metaKey;
		if (!pinch && event.shiftKey) return void move(-(x || y), 0);
		if (!pinch && (event.altKey || pans() || Math.abs(x) > Math.abs(y))) return void move(-x, -y);
		const { left, top } = board.getBoundingClientRect();
		const by = Math.min(Math.max((y * (pinch ? PINCH : 1)) / TWICE, -TURN), TURN);
		zoom(2 ** -by, editor.viewport.screenToCanvas(Vec2.of(event.clientX - left, event.clientY - top)));
	}
	/** A drag with the wheel held down moves the view, whatever tool is in hand, as js-draw's with the right button does. @param {PointerEvent} event */
	function drag(event) {
		if (event.pointerType !== 'mouse' || (event.type === 'pointerdown' ? event.button !== 1 : !(event.buttons & 4))) return;
		// Nor does the browser scroll by itself
		event.preventDefault();
		event.stopPropagation();
		if (event.type === 'pointerdown') board.setPointerCapture(event.pointerId);
		else move(event.movementX, event.movementY);
	}
	const stops = [
		on(board, 'wheel', turn, { capture: true, passive: false }),
		on(board, 'pointerdown', drag, { capture: true }),
		on(board, 'pointermove', drag, { capture: true }),
		on(board, 'mousedown', (event) => event.button === 1 && event.preventDefault(), { capture: true })
	];

	return {
		contentsBox,
		fit,
		refit,
		isFitted,
		zoomIn: () => zoom(ZOOM),
		zoomOut: () => zoom(1 / ZOOM),
		/** The view a scene opens with: all of it, or where it would be too small that way, the seat's own token and what is round it. @param {SafeImageComponent | null} [own] */
		open(own) {
			fit();
			if (own && unit(own) * editor.viewport.getScaleFactor() < SMALL) near(own, FINGER / unit(own));
		},
		/** The map is taken up, and seen whole with its handles, or put down. @param {boolean} up */
		take(up) {
			const whole = isFitted();
			handles = up ? HANDLES : 0;
			if (up || whole) fit();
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
		stop() {
			remove();
			stops.forEach((stop) => stop());
		}
	};

	/** @param {Rect2} box */
	function onScreen(box) {
		return box.transformedBoundingBox(editor.viewport.canvasToScreenTransform);
	}
	/** Whether a box on the board is in view, and nothing stands over it. @param {Rect2} box */
	function clear(box) {
		const { area, tray, corner } = free();
		const there = onScreen(box);
		return area.grownBy(1).containsRect(there) && ![tray, corner].some((it) => it?.intersects(there));
	}
}

/** @typedef {ReturnType<typeof createView>} View */
