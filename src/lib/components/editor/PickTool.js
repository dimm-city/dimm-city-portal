import { BaseTool, ImageComponent, Mat33, Rect2, SelectionTool, TextComponent, Vec2 } from 'js-draw';
import { isToken } from './SafeImageComponent.js';
import { oneSquare } from './squares.js';

/** Half a selection handle, in pixels on the screen: how far the frame's edge reaches. */
const HANDLE = 15;
/** How near a line a press picks it up, in pixels. */
const NEAR = 6;
/** Which way an arrow key goes. @type {Record<string, [number, number]>} */
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * js-draw selects a picture or a text only by its edge, and moves only what is selected already. At a table a thing is picked up
 * where it is pressed: this tool stands before js-draw's, selects what is under the pointer, and leaves the press to the selection
 * tool, which moves what is selected.
 */
export class PickTool extends BaseTool {
	#shift = false;

	/**
	 * @param {import('js-draw').Editor} editor
	 * @param {{
	 *   things: () => import('js-draw').AbstractComponent[], map: () => import('./SafeImageComponent.js').SafeImageComponent | null,
	 *   keeps?: (event: import('js-draw').KeyPressEvent) => boolean, released?: (event: import('js-draw').KeyUpEvent) => boolean,
	 *   otherwise?: import('js-draw').BaseTool
	 * }} options
	 *   `things`: what can be picked up, the lowest first; `map`: the scene's; `keeps`: a key that js-draw is not to have; `released`: does
	 *   what the table has in place of js-draw's own for a key that is let go, and says whether it did; `otherwise`: the tool for a press
	 *   on anything else, for a player, who needs no tool in hand to move their token. Without it a thing is picked up only with the selection tool in hand.
	 */
	constructor(editor, { things, map, keeps = () => false, released = () => false, otherwise }) {
		super(editor.notifier, 'Pick up');
		this.editor = editor;
		this.things = things;
		this.map = map;
		this.keeps = keeps;
		this.released = released;
		this.otherwise = otherwise;
	}

	/** @param {import('js-draw').KeyPressEvent} event */
	onKeyPress(event) {
		this.#shift = !!event.shiftKey;
		return this.keeps(event) || this.#letGo(event) || this.#step(event);
	}

	/** Escape lets go of what is selected. @param {import('js-draw').KeyPressEvent} event */
	#letGo({ key }) {
		const select = this.editor.toolController.getMatchingTools(SelectionTool)[0];
		if (key !== 'Escape' || !select?.getSelection()) return false;
		select.clearSelection();
		return true;
	}

	/** An arrow moves a token by a square of the map, where it has them. @param {import('js-draw').KeyPressEvent} event */
	#step({ key, ctrlKey, altKey }) {
		const way = ARROWS[key];
		const map = this.map();
		const selection = this.editor.toolController.getMatchingTools(SelectionTool)[0]?.getSelection();
		if (!way || ctrlKey || altKey || !map?.map?.across || !selection?.getSelectedObjects().every(isToken)) return false;
		selection.setTransform(Mat33.translation(oneSquare(map, ...way)));
		selection.finalizeTransform();
		return true;
	}

	/** @param {import('js-draw').KeyUpEvent} event */
	onKeyUp(event) {
		this.#shift = !!event.shiftKey;
		return this.released(event);
	}

	/** js-draw's menu has nothing the options under the bar have not. */
	onContextMenu() {
		return true;
	}

	/** @param {import('js-draw').PointerDownEvt} event */
	onPointerDown({ current, allPointers }) {
		const select = this.editor.toolController.getMatchingTools(SelectionTool)[0];
		if (!select || allPointers.length > 1 || !(select.isEnabled() || this.otherwise?.isEnabled())) return false;
		const { inside, handle } = this.#frameAt(select.getSelection(), current.screenPos);
		if (handle) return false;
		const reach = this.editor.viewport.getSizeOfPixelOnCanvas() * NEAR;
		const near = Rect2.fromCorners(current.canvasPos, current.canvasPos).grownBy(reach);
		const pressed = this.things().findLast((thing) => {
			// A name beside another token is not in its way
			if (isToken(thing)) return thing.getPictureBBox().containsPoint(current.canvasPos);
			// A picture and a text are pressed anywhere on them, a drawing on its lines
			return thing instanceof ImageComponent || thing instanceof TextComponent ? thing.getBBox().containsPoint(current.canvasPos) : thing.intersectsRect(near);
		});
		if (pressed) this.#pick(select, pressed);
		else if (!inside) this.otherwise?.setEnabled(true);
		return false;
	}

	/** @param {SelectionTool} select @param {import('js-draw').AbstractComponent} thing */
	#pick(select, thing) {
		select.setEnabled(true);
		const selected = select.getSelectedObjects();
		if (selected.includes(thing)) return;
		select.setSelection(this.#shift ? [...selected, thing] : [thing]);
	}

	/**
	 * Where a place on the screen is in the frame of what is selected: inside it, or on a handle of its edge. A player's token has none.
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
		return { inside, handle: edge && !this.otherwise };
	}
}
