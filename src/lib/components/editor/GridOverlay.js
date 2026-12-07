import { EditorEventType, Viewport } from 'js-draw';

/** Size of a grid cell in canvas units (the same as js-draw's own grid). */
const CELL = Viewport.getGridSize(2);
const LINE = 'rgba(135, 135, 135, 0.14)';

/** Below this many screen pixels per cell the grid is hidden: it would only wash the canvas grey. */
const MIN_CELL_PX = 5;

/**
 * The grid is local chrome, drawn as a pointer-transparent layer over the canvas that follows the
 * viewport. It is not a component of the image, so it is never selected, erased, synced or saved, it
 * takes no part in js-draw's z-index bookkeeping, and it is above everything on every client, whoever
 * drew what is under it.
 *
 * The grid is drawn in canvas units inside a layer that carries the viewport's own canvas-to-screen
 * matrix as a CSS transform, so it follows translation, zoom and rotation exactly like the drawing does.
 * @param {import('js-draw').Editor} editor
 * @returns {{ remove: () => void }}
 */
export function addGridOverlay(editor) {
	const canvas = /** @type {HTMLElement | null} */ (
		editor.getRootElement().querySelector('canvas.dryInkCanvas')
	);
	const area = canvas?.parentElement;
	if (!canvas || !area) return { remove() {} };

	// The clip box sits exactly over the canvas; the grid layer inside it is in canvas coordinates.
	const clip = document.createElement('div');
	clip.className = 'dc-grid-overlay';
	Object.assign(clip.style, { position: 'absolute', overflow: 'hidden', pointerEvents: 'none' });
	const layer = document.createElement('div');
	Object.assign(layer.style, { position: 'absolute', transformOrigin: '0 0', pointerEvents: 'none' });
	clip.appendChild(layer);
	area.style.position = 'relative';
	area.appendChild(clip);

	const update = () => {
		const viewport = editor.viewport;
		const scale = viewport.getScaleFactor();
		clip.style.left = canvas.offsetLeft + 'px';
		clip.style.top = canvas.offsetTop + 'px';
		clip.style.width = canvas.clientWidth + 'px';
		clip.style.height = canvas.clientHeight + 'px';
		if (!(CELL * scale >= MIN_CELL_PX)) {
			clip.style.display = 'none';
			return;
		}
		clip.style.display = '';
		// Cover everything visible (the visible rect is the bounding box of the possibly rotated screen).
		const visible = viewport.visibleRect;
		const m = viewport.transform.toArray(); // row-major 3x3: screen = M * canvas
		const line = 1 / scale; // about one screen pixel
		// The layer's own origin is the visible rect's corner, so fold that corner into the translation.
		const tx = m[2] + m[0] * visible.x + m[1] * visible.y;
		const ty = m[5] + m[3] * visible.x + m[4] * visible.y;
		Object.assign(layer.style, {
			left: '0px',
			top: '0px',
			width: visible.w + 'px',
			height: visible.h + 'px',
			transform: `matrix(${m[0]}, ${m[3]}, ${m[1]}, ${m[4]}, ${tx}, ${ty})`,
			backgroundImage: `linear-gradient(to right, ${LINE} ${line}px, transparent ${line}px), linear-gradient(to bottom, ${LINE} ${line}px, transparent ${line}px)`,
			backgroundSize: `${CELL}px ${CELL}px`,
			backgroundPosition: `${-visible.x}px ${-visible.y}px`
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
		remove() {
			observer?.disconnect();
			listeners.forEach((listener) => listener.remove());
			clip.remove();
		}
	};
}
