import { EditorEventType, Vec2, Viewport } from 'js-draw';

/** Size of a grid cell in canvas units (the same as js-draw's own grid). */
const CELL = Viewport.getGridSize(2);
const LINE = 'rgba(135, 135, 135, 0.14)';

/**
 * The grid is local chrome, drawn as a pointer-transparent layer over the canvas that follows the
 * viewport. It is not a component of the image, so it is never selected, erased, synced or saved, it
 * takes no part in js-draw's z-index bookkeeping, and it is above everything on every client, whoever
 * drew what is under it.
 * @param {import('js-draw').Editor} editor
 * @returns {{ remove: () => void }}
 */
export function addGridOverlay(editor) {
	const canvas = /** @type {HTMLElement | null} */ (
		editor.getRootElement().querySelector('canvas.dryInkCanvas')
	);
	const area = canvas?.parentElement;
	if (!canvas || !area) return { remove() {} };

	const overlay = document.createElement('div');
	overlay.className = 'dc-grid-overlay';
	Object.assign(overlay.style, {
		position: 'absolute',
		pointerEvents: 'none',
		backgroundImage: `linear-gradient(to right, ${LINE} 1px, transparent 1px), linear-gradient(to bottom, ${LINE} 1px, transparent 1px)`
	});
	area.style.position = 'relative';
	area.appendChild(overlay);

	const update = () => {
		const scale = editor.viewport.getScaleFactor();
		const origin = editor.viewport.canvasToScreen(Vec2.zero);
		const size = CELL * scale;
		overlay.style.left = canvas.offsetLeft + 'px';
		overlay.style.top = canvas.offsetTop + 'px';
		overlay.style.width = canvas.clientWidth + 'px';
		overlay.style.height = canvas.clientHeight + 'px';
		overlay.style.backgroundSize = `${size}px ${size}px`;
		overlay.style.backgroundPosition = `${origin.x}px ${origin.y}px`;
	};
	update();
	const listeners = [
		editor.notifier.on(EditorEventType.ViewportChanged, update),
		editor.notifier.on(EditorEventType.DisplayResized, update)
	];
	return {
		remove() {
			listeners.forEach((listener) => listener.remove());
			overlay.remove();
		}
	};
}
