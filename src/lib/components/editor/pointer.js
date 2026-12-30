// The pointer over the board says which tool is in hand: js-draw has the arrow for all of them.
import { EditorEventType, Vec2 } from 'js-draw';
import { on } from 'svelte/events';

/** @type {Partial<Record<import('./tools.js').ToolName, string>>} */
const CURSORS = { pan: 'grab', pen: 'crosshair', eraser: 'crosshair', text: 'text', fog: 'crosshair', point: 'crosshair', box: 'crosshair' };

/**
 * A tool with a tip has an outline round the pointer as well, as large as what a press takes there: the fog brush is round, js-draw's eraser square.
 * A finger has neither pointer nor outline.
 * @param {import('js-draw').Editor} editor
 * @param {{ settings: import('./tools.js').ToolSettings, picks: (at: import('js-draw').Point2) => boolean, stopped: import('svelte/store').Readable<boolean> }} options
 *   `picks`: whether a press at a place on the board takes something up to move it; `stopped`: play stands still, and only the view moves
 * @returns {() => void} stops it
 */
export function showPointer(editor, { settings, picks, stopped }) {
	// The frame of what is selected lies beside the canvases, not among them
	const board = editor.getRootElement();
	const area = /** @type {HTMLElement} */ (board.querySelector('.imageEditorRenderArea'));
	const tip = document.createElement('div');
	tip.className = 'portal-tip';
	area.append(tip);

	/** @type {import('./tools.js').ToolName} */
	let tool = 'select';
	const width = { eraser: 0, fog: 0 };
	let still = false;
	/** Where the mouse or the pen is over the board, in pixels on the screen; null while it is not. @type {import('js-draw').Point2 | null} */
	let at = null;
	/** What the pointer was as it was pressed: it stays that until it is let go, wherever it goes. */
	let held = '';
	let queued = 0;

	function draw() {
		queued = 0;
		const drawn = still || !at ? 0 : tool === 'eraser' ? width.eraser : tool === 'fog' ? width.fog * editor.viewport.getScaleFactor() : 0;
		tip.hidden = !drawn;
		if (drawn && at) Object.assign(tip.style, { width: `${drawn}px`, height: `${drawn}px`, borderRadius: tool === 'fog' ? '50%' : '', transform: `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)` });
		const moves = !still && !!at && (tool === 'select' || tool === 'pan') && picks(editor.viewport.screenToCanvas(at));
		board.style.cursor = held || (still && tool !== 'pan' ? '' : moves ? 'move' : (CURSORS[tool] ?? ''));
	}
	const changed = () => void (queued ||= requestAnimationFrame(draw));

	/** @param {PointerEvent} event */
	function moved(event) {
		const { left, top } = area.getBoundingClientRect();
		at = event.pointerType === 'touch' ? null : Vec2.of(event.clientX - left, event.clientY - top);
		changed();
	}
	const stops = [
		// Before js-draw, which takes the events of a press for itself
		on(board, 'pointermove', moved, { capture: true }),
		on(
			board,
			'pointerdown',
			(event) => {
				moved(event);
				if (at) held = board.style.cursor.replace(/^grab$/, 'grabbing');
			},
			{ capture: true }
		),
		...['pointerup', 'pointercancel'].map((name) =>
			on(document, /** @type {'pointerup'} */ (name), () => {
				held = '';
				changed();
			})
		),
		on(board, 'pointerleave', () => {
			at = null;
			changed();
		}),
		settings.tool.subscribe((name) => {
			tool = name;
			changed();
		}),
		settings.eraser.subscribe((size) => {
			width.eraser = size;
			changed();
		}),
		settings.fog.subscribe((fog) => {
			width.fog = fog.width;
			changed();
		}),
		stopped.subscribe((is) => {
			still = is;
			changed();
		}),
		editor.notifier.on(EditorEventType.ViewportChanged, changed).remove
	];
	return () => {
		cancelAnimationFrame(queued);
		stops.forEach((stop) => stop());
		tip.remove();
	};
}
