import { BaseTool, Rect2 } from 'js-draw';

/** A box with a side under this, in pixels on the screen, was a press and no box. */
const LEAST = 12;

/** Lets the host drag one box on the board, and leaves nothing on it: `ask` is answered with it. */
export class BoxTool extends BaseTool {
	/** @type {((box: Rect2 | null) => void) | null} */
	#answer = null;
	/** Where the pointer went down; null while it is up. @type {import('js-draw').Point2 | null} */
	#from = null;
	#frame = document.createElement('div');

	/** @param {import('js-draw').Editor} editor */
	constructor(editor) {
		super(editor.notifier, 'Box');
		this.editor = editor;
		this.#frame.className = 'portal-box';
	}

	/** The box the host drags next; none when they take up another tool instead. @returns {Promise<Rect2 | null>} */
	ask() {
		this.setEnabled(true);
		return new Promise((resolve) => (this.#answer = resolve));
	}

	/** @param {boolean} enabled */
	setEnabled(enabled) {
		super.setEnabled(enabled);
		if (!enabled) this.#done(null);
	}

	/** @param {Rect2 | null} box */
	#done(box) {
		this.onGestureCancel();
		this.#answer?.(box);
		this.#answer = null;
	}

	/** @param {import('js-draw').PointerDownEvt} event */
	onPointerDown({ current, allPointers }) {
		if (allPointers.length !== 1) return false;
		this.#from = current.canvasPos;
		this.editor.getRootElement().querySelector('canvas.dryInkCanvas')?.parentElement?.append(this.#frame);
		this.onPointerMove({ current });
		return true;
	}

	/** @param {{ current: import('js-draw').Pointer }} event */
	onPointerMove({ current }) {
		if (!this.#from) return;
		const { topLeft, size } = Rect2.fromCorners(this.editor.viewport.canvasToScreen(this.#from), current.screenPos);
		Object.assign(this.#frame.style, { left: `${topLeft.x}px`, top: `${topLeft.y}px`, width: `${size.x}px`, height: `${size.y}px` });
	}

	/** @param {import('js-draw').PointerUpEvt} event */
	onPointerUp({ current }) {
		if (!this.#from) return;
		const box = Rect2.fromCorners(this.#from, current.canvasPos);
		if (Math.min(box.w, box.h) * this.editor.viewport.getScaleFactor() < LEAST) this.onGestureCancel();
		else this.#done(box);
	}

	onGestureCancel() {
		this.#from = null;
		this.#frame?.remove();
	}
}
