import { CanvasRenderer, EditorEventType } from 'js-draw';
import { fog } from '../PortalStore.js';
import { anyHidden } from './fogAt.js';

/** What it is drawn with; a player's is given the colours of the void round the scene after that. */
const COLOR = '#000';
/** The void's two lights reach so far from their corners, in rem (Editor.svelte). */
const LIGHT = [60, 36];
/** What the host sees: the fog over the map, with the map showing through. */
const HOST_OPACITY = '0.5';

/** The cache is the view plus half a view on every side, so a pan of up to half a screen needs no redraw; above this many pixels it is the view alone. */
const MAX_CACHE_PIXELS = 25e6;
/** A cache drawn at a scale this far from the view's is baked again (it would be blurred). */
const MIN_SCALE = 0.7;
const MAX_SCALE = 1.4;
/** After the view has stopped changing this long, the fog is drawn again exactly (not scaled from the cache). */
const SETTLE_MS = 150;

/**
 * The fog is drawn on a canvas that sits over js-draw's own, and takes no pointer
 * events. It is not a component of the image: it is never selected, erased, saved with the canvas or
 * placed in the command log. The list is drawn in canvas coordinates through the viewport's own matrix,
 * so it follows pan, zoom and rotation. Everyone sees the same pixels; the host's layer is translucent by
 * CSS opacity, so overlapping strokes do not darken each other.
 *
 * Drawing a thousand strokes on every frame of a pan is slow, so the list is drawn once into a cache
 * bitmap that is larger than the view, and a frame copies the cache to the layer with the difference
 * between the cache's view and the current one. The cache is drawn again when the view has moved out of
 * it (so no edge of the view is ever left without fog) or scaled too far, and, exactly, when the view has
 * been still for a moment. A new operation is drawn onto the cache alone; an undo, a clear or a new list
 * draws it again. Strokes still being drawn or sent are drawn straight onto the layer, on top.
 *
 * A player's own token is drawn once more, with its name, over the fog that hides any of it: they always see where they stand.
 * @param {import('js-draw').Editor} editor
 * @param {{ translucent: boolean, own: () => import('js-draw').AbstractComponent | null | undefined, scene: () => import('js-draw').Rect2 | null }} options
 *   `own`: this player's token; `scene`: what the board's contents take up
 * @returns {{ update: () => void, remove: () => void, setHidden: (hidden: boolean) => void, setPending: (ops: Record<string, any>[]) => void }}
 *   `update`: the player's token may have moved
 */
export function addFogOverlay(editor, { translucent, own, scene }) {
	const canvas = /** @type {HTMLElement | null} */ (
		editor.getRootElement().querySelector('canvas.dryInkCanvas')
	);
	const area = canvas?.parentElement;
	if (!canvas || !area) return { update() {}, remove() {}, setHidden() {}, setPending() {} };

	const layer = document.createElement('canvas');
	layer.className = 'dc-fog-overlay';
	Object.assign(layer.style, { position: 'absolute', pointerEvents: 'none' });
	if (translucent) layer.style.opacity = HOST_OPACITY;
	area.style.position = 'relative';
	// Under what is in this seat's hand: js-draw draws that on the canvas over its first (Editor.css)
	canvas.after(layer);
	const ctx = /** @type {CanvasRenderingContext2D} */ (layer.getContext('2d'));
	const cache = document.createElement('canvas');
	const cacheCtx = /** @type {CanvasRenderingContext2D} */ (cache.getContext('2d'));

	/** @type {Record<string, any>[]} */
	let ops = [];
	/** The list the cache shows; null when the cache is out of date. @type {Record<string, any>[] | null} */
	let cached = null;
	/** The view (CSS pixels, canvas to screen), the margin and the pixel ratio the cache was drawn with. */
	let cacheView = new DOMMatrix();
	let marginX = 0;
	let marginY = 0;
	let cacheRatio = 1;
	/** Strokes the host is drawing or has sent and not yet had confirmed: shown so nothing blinks. @type {Record<string, any>[]} */
	let pending = [];
	let hidden = false;
	let removed = false;
	let queued = false;
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let settleTimer;

	/** @param {CanvasRenderingContext2D} c @param {DOMMatrix} matrix */
	function prepare(c, matrix) {
		c.setTransform(matrix);
		c.lineCap = 'round';
		c.lineJoin = 'round';
		c.fillStyle = c.strokeStyle = COLOR;
	}

	/** Draw one operation with the transform `c` has: `cover` fills the whole canvas `c` draws on. @param {CanvasRenderingContext2D} c @param {Record<string, any>} op */
	function paintOp(c, op) {
		if (op.op === 'cover') {
			c.globalCompositeOperation = 'source-over';
			c.save();
			c.setTransform(1, 0, 0, 1, 0, 0);
			c.fillRect(0, 0, c.canvas.width, c.canvas.height);
			c.restore();
		} else if (op.points.length) {
			c.globalCompositeOperation = op.op === 'erase' ? 'destination-out' : 'source-over';
			c.beginPath();
			if (op.points.length === 1) {
				// A tap is a dot: a stroke of no length draws nothing.
				c.arc(op.points[0][0], op.points[0][1], op.width / 2, 0, 2 * Math.PI);
				c.fill();
			} else {
				c.lineWidth = op.width;
				c.moveTo(op.points[0][0], op.points[0][1]);
				for (let i = 1; i < op.points.length; i++) c.lineTo(op.points[i][0], op.points[i][1]);
				c.stroke();
			}
		}
	}

	/** Canvas to cache pixels. */
	const cacheMatrix = () =>
		new DOMMatrix().translate(marginX, marginY).scale(cacheRatio).multiply(cacheView);

	/**
	 * Cache pixels to layer pixels for `view`, or null when the cache cannot stand in for it, and is to be drawn again: it is of another
	 * size, does not reach every corner of the layer, or is at too different a scale.
	 * @param {DOMMatrix} view @param {number} w @param {number} h @param {number} ratio
	 */
	function blitMatrix(view, w, h, ratio) {
		const t = new DOMMatrix()
			.scale(ratio)
			.multiply(view)
			.multiply(cacheView.inverse())
			.scale(1 / cacheRatio)
			.translate(-marginX, -marginY);
		if (!cached || ratio !== cacheRatio || cache.width !== w + 2 * marginX || cache.height !== h + 2 * marginY) return null;
		const scale = Math.sqrt(Math.abs(t.a * t.d - t.b * t.c));
		if (!(scale > MIN_SCALE && scale < MAX_SCALE)) return null;
		const back = t.inverse();
		for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) {
			const p = back.transformPoint({ x, y });
			if (!(p.x >= 0 && p.x <= cache.width && p.y >= 0 && p.y <= cache.height)) return null;
		}
		return t;
	}

	/** @param {DOMMatrix} view @param {number} w @param {number} h @param {number} ratio */
	function bake(view, w, h, ratio) {
		const margin = (w * 2) * (h * 2) <= MAX_CACHE_PIXELS;
		marginX = margin ? Math.round(w / 2) : 0;
		marginY = margin ? Math.round(h / 2) : 0;
		cacheView = view;
		cacheRatio = ratio;
		cache.width = w + 2 * marginX;
		cache.height = h + 2 * marginY;
		prepare(cacheCtx, cacheMatrix());
		for (const op of ops) paintOp(cacheCtx, op);
		cached = ops;
	}

	/** What a player does not see is the void that is round the scene, in its colours (Editor.css). @param {number} w @param {number} h @param {number} dpr */
	function paintVoid(w, h, dpr) {
		const { color, borderBottomColor, borderTopColor } = getComputedStyle(layer);
		const rem = dpr * parseFloat(getComputedStyle(document.documentElement).fontSize);
		ctx.globalCompositeOperation = 'source-atop';
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, w, h);
		for (const [x, y, light] of /** @type {[number, number, string][]} */ ([[0, h, borderBottomColor], [w, 0, borderTopColor]])) {
			const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
			glow.addColorStop(0, light);
			glow.addColorStop(0.7, 'transparent');
			ctx.setTransform(LIGHT[0] * rem, 0, 0, LIGHT[1] * rem, x, y);
			ctx.fillStyle = glow;
			ctx.fillRect(-1, -1, 2, 2);
		}
	}

	/** What was last asked, and the answer: it stands while the view alone moves. @type {{ ops: Record<string, any>[], room: import('js-draw').Rect2, answer: boolean } | null} */
	let asked = null;
	/** Whether fog hides any of a token and its name. @param {import('js-draw').Rect2} room */
	function inFog(room) {
		if (asked?.ops !== ops || !asked.room.eq(room, 0.01)) asked = { ops, room, answer: anyHidden(ops, room) };
		return asked.answer;
	}

	/** The viewport's canvas-to-screen matrix, in CSS pixels. */
	function currentView() {
		const m = editor.viewport.transform.toArray(); // row-major 3x3: screen = M * canvas
		return new DOMMatrix([m[0], m[3], m[1], m[4], m[2], m[5]]);
	}

	function draw() {
		queued = false;
		if (removed || hidden) return;
		const dpr = window.devicePixelRatio || 1;
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		layer.style.left = canvas.offsetLeft + 'px';
		layer.style.top = canvas.offsetTop + 'px';
		layer.style.width = width + 'px';
		layer.style.height = height + 'px';
		const w = Math.max(1, Math.round(width * dpr));
		const h = Math.max(1, Math.round(height * dpr));
		if (layer.width !== w || layer.height !== h) {
			layer.width = w;
			layer.height = h;
		}
		const view = currentView();
		let blit = blitMatrix(view, w, h, dpr);
		if (!blit) {
			bake(view, w, h, dpr);
			// Drawn for this very view: nothing is asked of it again, so that no rounding can leave the board without its fog
			blit = new DOMMatrix().translate(-marginX, -marginY);
		}
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, w, h);
		ctx.globalCompositeOperation = 'source-over';
		const board = new DOMMatrix().scale(dpr).multiply(view);
		ctx.save();
		// What the host sees through is on the scene alone: round it there is nothing to hide
		const box = translucent && scene();
		if (box) {
			ctx.setTransform(board);
			ctx.beginPath();
			ctx.rect(box.x, box.y, box.w, box.h);
			ctx.clip();
		}
		ctx.setTransform(blit);
		ctx.drawImage(cache, 0, 0);
		prepare(ctx, board);
		for (const op of pending) paintOp(ctx, op);
		ctx.restore();
		if (!translucent) paintVoid(w, h, dpr);
		const token = /** @type {import('./SafeImageComponent.js').SafeImageComponent | null | undefined} */ (own());
		// In the hand it is off the board, and drawn over this
		if (!token || !editor.image.findParent(token) || !inFog(token.getRoom())) return;
		// As js-draw draws on its own canvas: in the screen's units
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.globalCompositeOperation = 'source-over';
		const renderer = new CanvasRenderer(ctx, editor.viewport);
		token.render(renderer);
		// In full: a name cut short would tell of whoever stands beside it in the fog
		token.drawName(renderer);
	}

	function schedule() {
		if (queued || removed) return;
		queued = true;
		requestAnimationFrame(draw);
	}

	/** The view changed: draw, and once it is still, draw exactly. */
	function viewChanged() {
		schedule();
		clearTimeout(settleTimer);
		settleTimer = setTimeout(() => {
			if (currentView().toString() !== cacheView.toString()) cached = null;
			schedule();
		}, SETTLE_MS);
	}

	const unsubscribe = fog.subscribe((list) => {
		const n = cached ? cached.length : -1;
		if (cached && list.length === n + 1 && (n === 0 || (list[0] === cached[0] && list[n - 1] === cached[n - 1]))) {
			// One more operation than the cache shows: draw just that one onto it.
			prepare(cacheCtx, cacheMatrix());
			paintOp(cacheCtx, list[n]);
			cached = list;
		} else cached = null;
		ops = list;
		schedule();
	});
	const listeners = [
		editor.notifier.on(EditorEventType.ViewportChanged, viewChanged),
		editor.notifier.on(EditorEventType.DisplayResized, viewChanged)
	];
	// js-draw learns the canvas size after the fact and does not always announce it.
	const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
		// js-draw redraws at once when the size changes, so the layer is resized and redrawn in the same frame:
		// waiting for the next one would paint a strip of map that has no fog over it.
		viewChanged();
		draw();
	});
	observer?.observe(canvas);
	const theme = matchMedia('(prefers-color-scheme: dark)');
	theme.addEventListener('change', schedule);
	// The token may have been taken in the hand, or put down where it was
	const HAND = /** @type {const} */ (['pointermove', 'pointerup', 'pointercancel']);
	const inHand = (/** @type {PointerEvent} */ event) => void ((event.buttons || event.type !== 'pointermove') && schedule());
	for (const type of HAND) editor.getRootElement().addEventListener(type, inHand, true);
	return {
		update: schedule,
		remove() {
			removed = true;
			clearTimeout(settleTimer);
			unsubscribe();
			observer?.disconnect();
			theme.removeEventListener('change', schedule);
			for (const type of HAND) editor.getRootElement().removeEventListener(type, inHand, true);
			listeners.forEach((listener) => listener.remove());
			layer.remove();
		},
		setHidden(value) {
			hidden = value;
			layer.style.display = value ? 'none' : '';
			schedule();
		},
		setPending(list) {
			pending = list;
			schedule();
		}
	};
}
