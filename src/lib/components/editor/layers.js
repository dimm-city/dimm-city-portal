// What lies on what at a table: the map under everything, the tokens over everything, and in between the pictures, drawings and texts
// in the order they came. js-draw knows only that order, and brings what is moved to the top of it: here a thing that is moved stays
// where it is in it, and what is put on the board goes under the tokens.
import { Mat33, Rect2, SelectionTool, Viewport, uniteCommands } from 'js-draw';
import { ownZ } from '../PortalStore.js';
import { isMap, isToken } from './SafeImageComponent.js';
import { toSquare } from './squares.js';

/** @typedef {import('js-draw').AbstractComponent} Component */
/** @typedef {import('./SafeImageComponent.js').SafeImageComponent} SafeImageComponent */

/** Under this side, in pixels on the screen, a frame's handles would lie over what it is round: half of it is a handle's room. */
const SMALL = 40;

/** @param {Component[]} contents - what is on the board */
export const tokensOf = (contents) => /** @type {SafeImageComponent[]} */ (contents.filter(isToken));
/** The scene's map; none on an empty board, or where it was put before a map was told from a picture. @param {Component[]} contents */
export const mapOf = (contents) => /** @type {SafeImageComponent | undefined} */ (contents.find(isMap)) ?? null;

/** Put things over all others, in the order they lie. @param {Component[]} things */
export const raised = (things) =>
	[...things]
		.sort((a, b) => a.getZIndex() - b.getZIndex())
		.map((thing) => {
			ownZ();
			return thing.transformBy(Mat33.identity);
		});

/** Commands that put `things` over all others but the tokens. @param {Component[]} contents @param {Component[]} things */
export const toFront = (contents, things) => [...raised(things.filter((thing) => !isToken(thing))), ...raised(contents.filter((thing) => isToken(thing) && !things.includes(thing))), ...raised(things.filter(isToken))];

/** Under everything on the board. @param {Component[]} contents */
export const bottomOf = (contents) => Math.min(0, ...contents.map((thing) => Math.floor(thing.getZIndex()))) - 1;

/** Commands that put `things` under all others but the map. @param {Component[]} contents @param {Component[]} things */
export function toBack(contents, things) {
	let z = bottomOf(contents);
	const map = mapOf(contents);
	const order = [...things].filter((thing) => thing !== map).sort((a, b) => b.getZIndex() - a.getZIndex());
	return [...order, ...(map ? [map] : [])].map((thing) => thing.setZIndex(z--));
}

/** What is put on the board goes under the tokens it would cover, in the same step. @param {import('js-draw').Editor} editor */
export function keepTokensOnTop(editor) {
	const dispatch = editor.dispatch.bind(editor);
	editor.dispatch = (command, addToHistory) => {
		// js-draw's own command for a line, a shape or a text; what this table puts on the board sees to it itself
		const added = /** @type {{ element?: Component }} */ (command).element;
		const covered = added && !isToken(added) ? tokensOf(editor.image.getAllComponents()).filter((token) => token.getBBox().intersects(added.getBBox())) : [];
		return dispatch(covered.length ? uniteCommands([/** @type {import('js-draw').SerializableCommand} */ (command), ...raised(covered)]) : command, addToHistory);
	};
}

/** Whether what is selected is in the hand: moved, turned or sized, and not put down yet. @param {any} selection */
const inHand = (selection) => !!selection && (selection.backgroundDragging || !!selection.activeHandle);

/** Once nothing is in the hand here: until it is put down it is off the board. @param {import('js-draw').Editor} editor */
export async function putDown(editor) {
	while (editor.toolController.getMatchingTools(SelectionTool).some((tool) => inHand(tool.getSelection()))) await new Promise(requestAnimationFrame);
}

/**
 * Somebody else moves or deletes what is in the hand here: it is let go, back where it was, and their change stands. The two moves
 * would add up, and leave it where neither put it. @param {import('js-draw').Editor} editor @param {Record<string, any>} data - their command
 */
export function giveWay(editor, data) {
	for (const tool of /** @type {any[]} */ (editor.toolController.getMatchingTools(SelectionTool))) {
		const selection = tool.getSelection();
		if (!inHand(selection)) continue;
		const said = JSON.stringify(data);
		if (selection.getSelectedObjects().some((/** @type {Component} */ thing) => said.includes(thing.getId()))) tool.onGestureCancel();
	}
}

/** What is selected goes where a change by anybody, an undo too, moves it, and is let go when it is taken off the board. @param {import('js-draw').Editor} editor */
export function followBoard(editor) {
	for (const tool of /** @type {any[]} */ (editor.toolController.getMatchingTools(SelectionTool))) {
		const selection = tool.getSelection();
		// In a drag the things are off the board until they are put down
		if (!selection || inHand(selection)) continue;
		const things = selection.getSelectedObjects();
		const left = things.filter((/** @type {Component} */ thing) => editor.image.findParent(thing));
		if (left.length < things.length) tool.setSelection(left);
		else {
			selection.recomputeRegion();
			selection.updateUI();
		}
	}
}

/**
 * What a selection does at a table that js-draw's own does not: what is moved stays where it lies in the order, a press that moves
 * nothing is no change, and a token that is put down fills whole squares of the map. A token is made larger by its corner and never
 * stretched to one side. A player's token is moved and nothing else: it has no handles. js-draw's menu is on none: the options under the bar are the selection's.
 * @param {import('js-draw').Editor} editor @param {{ contents: () => Component[], handles: boolean }} options
 */
export function tableSelections(editor, { contents, handles }) {
	/** @param {any} selection */
	const settle = (selection) => {
		const overAll = selection.getDeltaZIndexToMoveSelectionToTop.bind(selection);
		selection.getDeltaZIndexToMoveSelectionToTop = () => {
			const things = selection.getSelectedObjects();
			// A token that is moved under a drawing made since goes over it
			const under = things.every(isToken) && editor.image.getComponentsIntersecting(selection.region).some((comp) => !isToken(comp) && comp.getZIndex() > things[0].getZIndex());
			return under ? overAll() : 0;
		};
		const finalize = selection.finalizeTransform.bind(selection);
		selection.finalizeTransform = () => {
			const things = selection.getSelectedObjects();
			const moved = selection.getTransform();
			if (moved.eq(Mat33.identity)) return;
			if (selection.backgroundDragging && things.every(isToken)) {
				const by = toSquare(mapOf(contents()), things[0].getPictureBBox().transformedBoundingBox(moved));
				selection.setTransform(Mat33.translation(by).rightMul(moved), false);
			}
			// A move by the keys leaves its preview over the board, where an undo would show the thing in both places
			editor.clearWetInk();
			return finalize();
		};
		const none = `.selection-tool-selection-menu${selection.getSelectedObjects().every(isToken) ? ', .selection-tool-resize-x, .selection-tool-resize-y' : ''}`;
		const kept = selection.childwidgets.filter((/** @type {any} */ widget) => handles && !widget.element.matches(none));
		for (const widget of selection.childwidgets) if (!kept.includes(widget)) widget.remove();
		selection.childwidgets = kept;
		// The frame is round a token's picture: the room for its name under it is not the token
		selection.computeTightBoundingBox = () => Rect2.union(...selection.getSelectedObjects().map((/** @type {Component} */ thing) => (isToken(thing) ? /** @type {SafeImageComponent} */ (thing).getPictureBBox() : thing.getBBox())));
		// Something small has room for its handles, and so has a token: the one at the top and the one at the lower right stand clear of
		// it and of its name, at any zoom; js-draw keeps far more, also after a zoom in
		selection.padRegion = () => {
			const box = selection.selectionTightBoundingBox ?? selection.originalRegion;
			const small = SMALL * editor.viewport.getSizeOfPixelOnCanvas();
			const tokens = tokensOf(selection.getSelectedObjects());
			const all = Rect2.union(box, ...tokens.map((token) => token.getNameBBox()));
			const beyond = all.bottomRight.minus(box.bottomRight);
			const names = Math.max(box.y - all.y, Math.min(beyond.x, beyond.y));
			selection.originalRegion = handles && (tokens.length || Math.min(box.w, box.h) < small) ? box.grownBy(small / 2 + names) : box;
			selection.updateUI();
		};
		// It grows from its own corner, not from that of the frame round it
		const { resize } = selection.transformers;
		const measure = resize.computeOriginAndScaleRate.bind(resize);
		resize.computeOriginAndScaleRate = () => {
			measure();
			resize.transformOrigin = selection.selectionTightBoundingBox.getClosestPointOnBoundaryTo(resize.transformOrigin);
		};
		selection.recomputeRegion();
		selection.updateUI();
	};
	for (const tool of /** @type {any[]} */ (editor.toolController.getMatchingTools(SelectionTool))) {
		const make = tool.makeSelectionBox.bind(tool);
		tool.makeSelectionBox = (/** @type {Component[]} */ things) => {
			make(things);
			settle(tool.getSelection());
		};
		// What is selected comes into view where nothing of it is, and is never made larger or smaller
		tool.zoomToSelection = () => {
			const { visibleRect } = editor.viewport;
			const box = tool.getSelection()?.region;
			if (box && !visibleRect.intersects(box)) editor.dispatchNoAnnounce(Viewport.transformBy(Mat33.translation(visibleRect.center.minus(box.center))));
		};
	}
}
