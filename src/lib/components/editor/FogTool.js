import { BaseTool } from 'js-draw';
import { changeFog } from '../PortalStore.js';

/** The hub takes at most this many points in one operation. */
const MAX_POINTS = 2000;

/**
 * The host's fog brush. A js-draw tool, so it receives pointer positions in canvas coordinates; it
 * draws nothing itself: a stroke is sent to the hub when the pointer is lifted, and the overlay shows
 * it from the hub's list. Until the hub has answered the overlay is given the stroke as pending.
 */
export class FogTool extends BaseTool {
	/**
	 * @param {import('js-draw').Editor} editor
	 * @param {{ setPending: (ops: Record<string, any>[]) => void }} overlay
	 */
	constructor(editor, overlay) {
		super(editor.notifier, 'Fog of war brush');
		this.overlay = overlay;
		/** @type {'paint'|'erase'} */
		this.mode = 'paint';
		/** Brush width in canvas units. */
		this.width = 60;
		/** The stroke being drawn. @type {Record<string, any> | null} */
		this.current = null;
		/** Strokes sent and not yet answered. @type {Set<Record<string, any>>} */
		this.sending = new Set();
	}

	showPending() {
		this.overlay.setPending([...this.sending, ...(this.current ? [this.current] : [])]);
	}

	/** @param {Record<string, any>} op */
	async send(op) {
		this.sending.add(op);
		this.showPending();
		try {
			await changeFog('fogAdd', { op: op.op, width: op.width, points: op.points });
		} finally {
			this.sending.delete(op);
			this.showPending();
		}
	}

	/** @param {import('js-draw').PointerDownEvt} event */
	onPointerDown(event) {
		if (event.allPointers.length !== 1) return false;
		const { x, y } = event.current.canvasPos;
		this.current = { op: this.mode, width: this.width, points: [[x, y]] };
		this.showPending();
		return true;
	}

	/** @param {import('js-draw').PointerMoveEvt} event */
	onPointerMove(event) {
		const stroke = this.current;
		if (!stroke) return;
		const { x, y } = event.current.canvasPos;
		const [lastX, lastY] = stroke.points[stroke.points.length - 1];
		// Points closer than a fraction of the brush add size and no shape.
		if (Math.hypot(x - lastX, y - lastY) < stroke.width / 8) return;
		stroke.points.push([x, y]);
		if (stroke.points.length >= MAX_POINTS) {
			// A longer stroke goes as several operations, each starting where the last ended.
			this.send(stroke);
			this.current = { ...stroke, points: [[x, y]] };
		}
		this.showPending();
	}

	/** @param {import('js-draw').PointerUpEvt} event */
	onPointerUp(event) {
		const stroke = this.current;
		if (!stroke) return;
		this.current = null;
		const { x, y } = event.current.canvasPos;
		const [lastX, lastY] = stroke.points[stroke.points.length - 1];
		// A drag ends where the pointer was lifted; a tap stays one point.
		if (x !== lastX || y !== lastY) stroke.points.push([x, y]);
		this.send(stroke);
	}

	onGestureCancel() {
		this.current = null;
		this.showPending();
	}
}
