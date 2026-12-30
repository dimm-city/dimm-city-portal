import { BaseTool, Rect2 } from 'js-draw';

/** A box with a side under this, in pixels on the screen, was a press and no box. */
const LEAST = 12;

/** The frame that is seen while a box is dragged over the board. @param {import('js-draw').Editor} editor */
export function boxFrame(editor) {
	const frame = document.createElement('div');
	frame.className = 'portal-box';
	return {
		/** @param {Rect2} box - on the board */
		show(box) {
			const { x, y, w, h } = box.transformedBoundingBox(editor.viewport.canvasToScreenTransform);
			Object.assign(frame.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
			if (!frame.isConnected) editor.getRootElement().querySelector('canvas.dryInkCanvas')?.parentElement?.append(frame);
		},
		hide: () => frame.remove()
	};
}

/** Lets the host drag one box on the board, and leaves nothing on it: `ask` is answered with it. */
export class BoxTool extends BaseTool {
	/** @type {((box: Rect2 | null) => void) | null} */
	#answer = null;
	/** Where the pointer went down; null while it is up. @type {import('js-draw').Point2 | null} */
	#from = null;
	/** @type {ReturnType<typeof boxFrame> | undefined} */
	#frame;

	/** @param {import('js-draw').Editor} editor */
	constructor(editor) {
		super(editor.notifier, 'Box');
		this.editor = editor;
		this.#frame = boxFrame(editor);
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
		this.onPointerMove({ current });
		return true;
	}

	/** @param {{ current: import('js-draw').Pointer }} event */
	onPointerMove({ current }) {
		if (this.#from) this.#frame?.show(Rect2.fromCorners(this.#from, current.canvasPos));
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
		this.#frame?.hide();
	}
}
