import { BaseTool, ImageComponent, Mat33, Rect2, SelectionTool, TextComponent } from 'js-draw';
import { isToken } from './SafeImageComponent.js';
import { oneSquare } from './squares.js';

/** How near a line a press picks it up, and how far the pointer may slip in a press, in pixels. */
export const NEAR = 6;
/** Which way an arrow key goes. @type {Record<string, [number, number]>} */
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * js-draw selects a picture or a text only by its edge, and moves only what is selected already. At a table a thing is picked up
 * where it is pressed: this tool stands before js-draw's, selects what is under the pointer, and leaves the press to the selection
 * tool, which moves what is selected.
 */
export class PickTool extends BaseTool {
	#shift = false;
	/** The last press, where it found nothing to pick up and nothing was selected. @type {import('js-draw').Pointer | null} */
	missed = null;

	/**
	 * @param {import('js-draw').Editor} editor
	 * @param {{
	 *   things: () => import('js-draw').AbstractComponent[], map: () => import('./SafeImageComponent.js').SafeImageComponent | null,
	 *   keeps?: (event: import('js-draw').KeyPressEvent) => boolean, released?: (event: import('js-draw').KeyUpEvent) => boolean,
	 *   copied?: (event: import('js-draw').CopyEvent) => boolean, pasted?: (event: import('js-draw').PasteEvent) => boolean,
	 *   putDown: () => void, otherwise?: import('js-draw').BaseTool
	 * }} options
	 *   `things`: what can be picked up, the lowest first; `map`: the scene's; `keeps`: a key that js-draw is not to have; `released`: does
	 *   what the table has in place of js-draw's own for a key that is let go, and says whether it did; `copied` and `pasted`: the same for
	 *   what goes to the clipboard and comes from it; `putDown`: Escape with nothing selected; `otherwise`: the tool for a press on anything else, for a player, who needs no tool in hand to move their token. Without it a thing is picked up only with the selection tool in hand.
	 */
	constructor(editor, { things, map, keeps = () => false, released = () => false, copied = () => false, pasted = () => false, putDown, otherwise }) {
		super(editor.notifier, 'Pick up');
		this.editor = editor;
		this.things = things;
		this.map = map;
		this.keeps = keeps;
		this.released = released;
		this.onCopy = copied;
		this.onPaste = pasted;
		this.putDown = putDown;
		this.otherwise = otherwise;
	}

	/** @param {import('js-draw').KeyPressEvent} event */
	onKeyPress(event) {
		this.#shift = !!event.shiftKey;
		return this.keeps(event) || this.#letGo(event) || this.#step(event);
	}

	/** Escape lets go of what is selected, or else of the tool in hand. @param {import('js-draw').KeyPressEvent} event */
	#letGo({ key }) {
		if (key !== 'Escape') return false;
		const select = this.editor.toolController.getMatchingTools(SelectionTool)[0];
		if (select?.getSelection()) select.clearSelection();
		else this.putDown();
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

	/** The selection tool, where a press picks things up. */
	#hand() {
		const select = this.editor.toolController.getMatchingTools(SelectionTool)[0];
		return select && (select.isEnabled() || this.otherwise?.isEnabled()) ? select : null;
	}

	/** @param {import('js-draw').Point2} at */
	#thingAt(at) {
		const near = Rect2.fromCorners(at, at).grownBy(this.editor.viewport.getSizeOfPixelOnCanvas() * NEAR);
		return this.things().findLast((thing) => {
			// A name beside another token is not in its way
			if (isToken(thing)) return thing.getPictureBBox().containsPoint(at);
			// A picture and a text are pressed anywhere on them, a drawing on its lines
			return thing instanceof ImageComponent || thing instanceof TextComponent ? thing.getBBox().containsPoint(at) : thing.intersectsRect(near);
		});
	}

	/** Whether a press at a place takes something up, or all that is selected. @param {import('js-draw').Point2} at */
	picks = (at) => {
		const select = this.#hand();
		return !!select && (!!this.#thingAt(at) || !!select.getSelection()?.region.containsPoint(at));
	};

	/** @param {import('js-draw').PointerDownEvt} event */
	onPointerDown({ current, allPointers }) {
		const select = this.#hand();
		this.missed = null;
		if (!select || allPointers.length > 1) return false;
		const frame = /** @type {any} */ (select.getSelection());
		if (frame?.childwidgets.some((/** @type {any} */ handle) => handle.containsPoint(current.canvasPos))) return false;
		const pressed = this.#thingAt(current.canvasPos);
		if (!pressed && !frame) this.missed = current;
		if (pressed) this.#pick(select, pressed);
		else if (!frame?.region.containsPoint(current.canvasPos)) this.otherwise?.setEnabled(true);
		return false;
	}

	/** @param {SelectionTool} select @param {import('js-draw').AbstractComponent} thing */
	#pick(select, thing) {
		select.setEnabled(true);
		const selected = select.getSelectedObjects();
		if (selected.includes(thing)) return;
		select.setSelection(this.#shift ? [...selected, thing] : [thing]);
	}
}
