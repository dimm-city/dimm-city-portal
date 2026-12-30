import { BaseTool } from 'js-draw';
import { point } from '../PortalStore.js';
import { middleOf } from './squares.js';

/** How far a press moves before it measures, in pixels on the screen. */
const DRAG = 8;

/**
 * Points at a place, or measures from one to another: a press is a point, a drag a line from the middle of one square of the map to the
 * middle of another. It leaves nothing on the board: the overlay shows it here while the pointer is down, and to everyone at the scene
 * for a moment when it is lifted.
 */
export class PointTool extends BaseTool {
	/** Where the pointer went down, on the board and on the screen; null while it is up. @type {{ at: import('js-draw').Point2, screen: import('js-draw').Point2, moved: boolean } | null} */
	#from = null;

	/**
	 * @param {import('js-draw').Editor} editor
	 * @param {{ overlay: ReturnType<typeof import('./PointOverlay.js').addPointOverlay>, map: () => import('./SafeImageComponent.js').SafeImageComponent | null }} options `map`: the scene's
	 */
	constructor(editor, { overlay, map }) {
		super(editor.notifier, 'Point and measure');
		this.overlay = overlay;
		this.map = map;
	}

	/** What the pointer has done until now. @param {import('js-draw').Pointer} current */
	#mark({ canvasPos, screenPos }) {
		const from = /** @type {NonNullable<typeof this.#from>} */ (this.#from);
		from.moved ||= screenPos.minus(from.screen).magnitude() >= DRAG;
		return from.moved ? { from: middleOf(this.map(), from.at), to: middleOf(this.map(), canvasPos) } : { from: from.at, to: from.at };
	}

	/** @param {import('js-draw').PointerDownEvt} event */
	onPointerDown({ current, allPointers }) {
		if (allPointers.length !== 1) return false;
		this.#from = { at: current.canvasPos, screen: current.screenPos, moved: false };
		return true;
	}

	/** @param {import('js-draw').PointerMoveEvt} event */
	onPointerMove({ current }) {
		if (!this.#from) return;
		const mark = this.#mark(current);
		if (this.#from.moved) this.overlay.draw(mark);
	}

	/** @param {import('js-draw').PointerUpEvt} event */
	onPointerUp({ current }) {
		if (!this.#from) return;
		const { from, to } = this.#mark(current);
		this.#from = null;
		this.overlay.draw(null);
		this.overlay.show({ from, to });
		point([from.x, from.y], [to.x, to.y]);
	}

	onGestureCancel() {
		this.#from = null;
		this.overlay.draw(null);
	}
}
