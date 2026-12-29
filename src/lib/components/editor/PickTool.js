import { BaseTool, ImageComponent, Rect2, SelectionTool, TextComponent, Vec2, Viewport } from 'js-draw';

/** Half a selection handle, in pixels on the screen: how far the frame's edge reaches. */
const HANDLE = 15;
/** The side of the square over the frame's first corner that opens the selection's menu, in pixels. */
const MENU = 48;
/** How near a line a press picks it up, in pixels. */
const NEAR = 6;

/**
 * js-draw selects a picture or a text only by its edge, and moves only what is selected already. At a table a thing is picked up
 * where it is pressed: this tool stands before js-draw's, selects what is under the pointer, and leaves the press to the selection
 * tool, which moves what is selected.
 */
export class PickTool extends BaseTool {
	#shift = false;

	/**
	 * @param {import('js-draw').Editor} editor
	 * @param {{ things: () => import('js-draw').AbstractComponent[], otherwise?: import('js-draw').BaseTool }} options
	 *   `things`: what can be picked up, the lowest first; `otherwise`: the tool for a press on anything else, for a player, who has
	 *   no tools to choose from. Without it a thing is picked up only with the selection tool in hand.
	 */
	constructor(editor, { things, otherwise }) {
		super(editor.notifier, 'Pick up');
		this.editor = editor;
		this.things = things;
		this.otherwise = otherwise;
	}

	/** @param {import('js-draw').KeyPressEvent} event */
	onKeyPress(event) {
		this.#shift = !!event.shiftKey;
		return false;
	}

	/** @param {import('js-draw').KeyUpEvent} event */
	onKeyUp(event) {
		this.#shift = !!event.shiftKey;
		return false;
	}

	/** @param {import('js-draw').PointerDownEvt} event */
	onPointerDown({ current, allPointers }) {
		const select = this.editor.toolController.getMatchingTools(SelectionTool)[0];
		if (!select || allPointers.length > 1 || (!this.otherwise && !select.isEnabled())) return false;
		const { inside, handle } = this.#frameAt(select.getSelection(), current.screenPos);
		if (handle) return false;
		const reach = this.editor.viewport.getSizeOfPixelOnCanvas() * NEAR;
		const near = Rect2.fromCorners(current.canvasPos, current.canvasPos).grownBy(reach);
		const pressed = this.things().findLast((thing) =>
			// A picture and a text are pressed anywhere on them, a drawing on its lines
			thing instanceof ImageComponent || thing instanceof TextComponent ? thing.getBBox().containsPoint(current.canvasPos) : thing.intersectsRect(near)
		);
		if (pressed) this.#pick(select, pressed);
		else if (!inside) this.otherwise?.setEnabled(true);
		return false;
	}

	/** @param {SelectionTool} select @param {import('js-draw').AbstractComponent} thing */
	#pick(select, thing) {
		select.setEnabled(true);
		const selected = select.getSelectedObjects();
		if (selected.includes(thing)) return;
		// js-draw brings what is selected into view: that would move the thing from under the pointer that holds it
		const view = this.editor.viewport.canvasToScreenTransform;
		select.setSelection(this.#shift ? [...selected, thing] : [thing]);
		this.editor.dispatchNoAnnounce(Viewport.transformBy(this.editor.viewport.screenToCanvasTransform.rightMul(view)));
	}

	/**
	 * Where a place on the screen is in the frame of what is selected: inside it, or on a handle of its edge or its menu.
	 * @param {ReturnType<SelectionTool['getSelection']>} selection @param {import('js-draw').Point2} at
	 */
	#frameAt(selection, at) {
		if (!selection) return { inside: false, handle: false };
		const frame = selection.getScreenRegion();
		const { x, y } = at.minus(frame.center);
		const angle = -selection.screenRegionRotation;
		const point = Vec2.of(x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)).plus(frame.center);
		const inside = frame.containsPoint(point);
		const edge = frame.grownBy(HANDLE).containsPoint(point) && !frame.grownBy(-HANDLE).containsPoint(point);
		const menu = new Rect2(frame.x - MENU / 4, frame.y - MENU, MENU, MENU).containsPoint(point);
		return { inside, handle: edge || menu };
	}
}
