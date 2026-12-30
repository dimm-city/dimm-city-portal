import { EditorEventType, Vec2 } from 'js-draw';
import { GRID, partOf } from './squares.js';

/** The line of the grid on a board with no map. */
const LINE = 'rgba(135, 135, 135, 0.14)';
/** A map's squares, on whatever picture. */
const MAP_LINE = 'rgba(135, 135, 135, 0.65)';

/** Below this many screen pixels per cell the grid is hidden: it would only wash the canvas grey. */
const MIN_CELL_PX = 5;

/**
 * The grid: a map's squares, where the host has them drawn, and on a board with no map a faint one all over it. It is local chrome, drawn as a pointer-transparent layer over the canvas that follows the
 * viewport. It is not a component of the image, so it is never selected, erased, synced or saved, it
 * takes no part in js-draw's z-index bookkeeping, and it is above everything on every client, whoever
 * drew what is under it.
 *
 * The grid is drawn in canvas units (a map's in the map's own) inside a layer that carries the canvas-to-screen matrix as a CSS
 * transform, so it follows translation, zoom and rotation exactly like the drawing does.
 * @param {import('js-draw').Editor} editor
 * @param {() => import('./SafeImageComponent.js').SafeImageComponent | null} getMap - the scene's map
 * @returns {{ update: () => void, remove: () => void, preview: (on: boolean) => void }} `update`: the map may have changed; `preview`: show its
 *   squares here, while the host sets them, whether they are drawn for the table or not
 */
export function addGridOverlay(editor, getMap) {
	const canvas = /** @type {HTMLElement | null} */ (
		editor.getRootElement().querySelector('canvas.dryInkCanvas')
	);
	const area = canvas?.parentElement;
	if (!canvas || !area) return { update() {}, remove() {}, preview() {} };

	// The clip box sits exactly over the canvas; the grid layer inside it is in canvas coordinates.
	const clip = document.createElement('div');
	clip.className = 'dc-grid-overlay';
	Object.assign(clip.style, { position: 'absolute', overflow: 'hidden', pointerEvents: 'none' });
	const layer = document.createElement('div');
	Object.assign(layer.style, { position: 'absolute', transformOrigin: '0 0', pointerEvents: 'none' });
	clip.appendChild(layer);
	area.style.position = 'relative';
	area.appendChild(clip);

	let previewed = false;
	const update = () => {
		const { viewport } = editor;
		const map = getMap();
		const across = map?.map && (map.map.lines || previewed) ? map.map.across : null;
		// What the grid covers, in the units it is drawn in, and how they come to the screen
		const box = map ? partOf(map) : viewport.visibleRect;
		const matrix = map ? viewport.transform.rightMul(map.image.transform) : viewport.transform;
		const cell = map ? (across ? box.w / across : 0) : GRID;
		const scale = matrix.transformVec3(Vec2.unitX).magnitude();
		clip.style.left = canvas.offsetLeft + 'px';
		clip.style.top = canvas.offsetTop + 'px';
		clip.style.width = canvas.clientWidth + 'px';
		clip.style.height = canvas.clientHeight + 'px';
		if (!(cell * scale >= MIN_CELL_PX)) {
			clip.style.display = 'none';
			return;
		}
		clip.style.display = '';
		const m = matrix.toArray(); // row-major 3x3: screen = M * canvas
		const line = 1 / scale; // about one screen pixel
		const colour = map ? MAP_LINE : LINE;
		// The layer's own origin is the box's corner, so fold that corner into the translation.
		const tx = m[2] + m[0] * box.x + m[1] * box.y;
		const ty = m[5] + m[3] * box.x + m[4] * box.y;
		Object.assign(layer.style, {
			left: '0px',
			top: '0px',
			// The last line of a map's squares is one more
			width: box.w + line + 'px',
			height: box.h + line + 'px',
			transform: `matrix(${m[0]}, ${m[3]}, ${m[1]}, ${m[4]}, ${tx}, ${ty})`,
			backgroundImage: `linear-gradient(to right, ${colour} ${line}px, transparent ${line}px), linear-gradient(to bottom, ${colour} ${line}px, transparent ${line}px)`,
			backgroundSize: `${cell}px ${cell}px`,
			backgroundPosition: map ? '0 0' : `${-box.x}px ${-box.y}px`
		});
	};
	update();
	const listeners = [
		editor.notifier.on(EditorEventType.ViewportChanged, update),
		editor.notifier.on(EditorEventType.DisplayResized, update)
	];
	// js-draw learns the canvas size after the fact and does not always announce it.
	const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
	observer?.observe(canvas);
	return {
		update,
		preview(on) {
			previewed = on;
			update();
		},
		remove() {
			observer?.disconnect();
			listeners.forEach((listener) => listener.remove());
			clip.remove();
		}
	};
}
