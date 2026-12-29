// What the table's own toolbar works: the drawing library's tools, chosen by name and set by the options under the toolbar.
import {
	Color4,
	EditorEventType,
	EraserTool,
	Erase,
	ImageComponent,
	Mat33,
	PanZoomTool,
	PenTool,
	Rect2,
	SelectionTool,
	TextTool,
	Vec2,
	Viewport,
	isRestylableComponent,
	makeArrowBuilder,
	makeFreehandLineBuilder,
	makeLineBuilder,
	makeOutlinedCircleBuilder,
	makeOutlinedRectangleBuilder,
	uniteCommands
} from 'js-draw';
import { get, writable } from 'svelte/store';
import { showError } from '../StoreUtils.js';

/** Ink for lines and text. A board shows each in a shade that can be read on it (ink.js). */
export const COLOURS = [
	{ name: 'White', value: '#ffffff' },
	{ name: 'Black', value: '#000000' },
	{ name: 'Red', value: '#e5383b' },
	{ name: 'Orange', value: '#f77f00' },
	{ name: 'Yellow', value: '#ffd60a' },
	{ name: 'Green', value: '#2fb457' },
	{ name: 'Blue', value: '#2f9bff' },
	{ name: 'Purple', value: '#a855f7' }
];
/** What the pen draws. */
export const SHAPES = [
	{ id: 'freehand', name: 'Freehand', icon: 'pencil', factory: makeFreehandLineBuilder },
	{ id: 'line', name: 'Line', icon: 'slash-lg', factory: makeLineBuilder },
	{ id: 'arrow', name: 'Arrow', icon: 'arrow-up-right', factory: makeArrowBuilder },
	{ id: 'rectangle', name: 'Rectangle', icon: 'square', factory: makeOutlinedRectangleBuilder },
	{ id: 'circle', name: 'Circle', icon: 'circle', factory: makeOutlinedCircleBuilder }
];
/** Three sizes of a tool are enough at a table. */
const sizes = (/** @type {number} */ small, /** @type {number} */ medium, /** @type {number} */ large) => [
	{ name: 'Small', value: small },
	{ name: 'Medium', value: medium },
	{ name: 'Large', value: large }
];
export const PEN_WIDTHS = sizes(3, 7, 16);
export const ERASER_WIDTHS = sizes(10, 25, 60);
export const TEXT_SIZES = sizes(20, 36, 64);
export const FOG_WIDTHS = sizes(40, 100, 250);
/** One press of Zoom in. */
const ZOOM = 1.25;
/** How much of the window the board's contents fill when they are fitted to it, and how large they are drawn for that at most. */
const FILLED = 0.9;
const LARGEST = 2;

/** @typedef {'select'|'pan'|'pen'|'eraser'|'text'|'fog'} ToolName */

/**
 * The tool in hand and how each one is set. Made once for the time at the table: a board that is built again (another scene, a
 * reconnection) goes on with them.
 * @param {boolean} isHost
 */
export const createToolSettings = (isHost) => ({
	tool: writable(/** @type {ToolName} */ (isHost ? 'select' : 'pan')),
	pen: writable({ colour: COLOURS[2].value, width: PEN_WIDTHS[1].value, shape: SHAPES[0].id }),
	eraser: writable(ERASER_WIDTHS[1].value),
	text: writable({ colour: COLOURS[0].value, size: TEXT_SIZES[1].value }),
	fog: writable({ mode: /** @type {'paint'|'erase'} */ ('paint'), width: FOG_WIDTHS[1].value, hidden: false })
});

/** @typedef {ReturnType<typeof createToolSettings>} ToolSettings */

/**
 * @param {import('js-draw').Editor} editor
 * @param {{ settings: ToolSettings, fogTool: import('./FogTool.js').FogTool | null, fogLayer: { setHidden: (hidden: boolean) => void }, contents: () => import('js-draw').AbstractComponent[] }} deps
 *   `contents`: what is on the board
 */
export function createBoardControls(editor, { settings, fogTool, fogLayer, contents }) {
	const controller = editor.toolController;
	/** The first tool of a kind among those that take turns. @template T @param {new (...args: any[]) => T} kind */
	const primary = (kind) => /** @type {T | undefined} */ (/** @type {unknown} */ (controller.getPrimaryTools().find((tool) => tool instanceof kind)));
	const pen = primary(PenTool);
	const eraser = primary(EraserTool);
	const text = primary(TextTool);
	const select = primary(SelectionTool);
	/** @type {Record<ToolName, import('js-draw').BaseTool | null | undefined>} */
	const tools = { select, pan: primary(PanZoomTool), pen, eraser, text, fog: fogTool };

	/** What is selected: how many things, and their colour when it can be changed. */
	const selection = writable({ count: 0, colour: /** @type {string | null} */ (null) });
	const canUndo = writable(false);

	const selected = () => select?.getSelectedObjects() ?? [];
	const tellSelection = () => {
		const all = selected();
		const inks = all.filter(isRestylableComponent);
		selection.set({ count: all.length, colour: all.length && inks.length === all.length ? (inks[0].getStyle().color?.toHexString().slice(0, 7) ?? null) : null });
	};

	tools[get(settings.tool)]?.setEnabled(true);
	const stops = [
		// Also when something else than the toolbar changes it: a key, a picture just placed
		editor.notifier.on(EditorEventType.ToolEnabled, (/** @type {any} */ event) => {
			const name = /** @type {ToolName | undefined} */ (Object.entries(tools).find(([, tool]) => tool === event.tool)?.[0]);
			if (name) settings.tool.set(name);
		}).remove,
		editor.notifier.on(EditorEventType.SelectionUpdated, tellSelection).remove,
		editor.notifier.on(EditorEventType.UndoRedoStackUpdated, (/** @type {any} */ event) => canUndo.set(event.undoStackSize > 0)).remove,
		settings.pen.subscribe(({ colour, width, shape }) => {
			pen?.setColor(Color4.fromHex(colour));
			pen?.setThickness(width);
			pen?.setStrokeFactory(SHAPES.find((s) => s.id === shape)?.factory ?? makeFreehandLineBuilder);
		}),
		settings.eraser.subscribe((width) => eraser?.setThickness(width)),
		settings.text.subscribe(({ colour, size }) => {
			text?.setColor(Color4.fromHex(colour));
			text?.setFontSize(size);
		}),
		settings.fog.subscribe(({ mode, width, hidden }) => {
			if (fogTool) Object.assign(fogTool, { mode, width });
			fogLayer.setHidden(hidden);
		})
	];

	/** What the board's contents take up; none on an empty board. */
	const contentsBox = () => {
		const shown = contents();
		return shown.length ? Rect2.union(...shown.map((comp) => comp.getBBox())) : null;
	};
	/** @param {number} scale */
	function zoom(scale) {
		const { center } = editor.viewport.visibleRect;
		editor.dispatchNoAnnounce(Viewport.transformBy(Mat33.scaling2D(scale, center)));
	}

	return {
		selection,
		canUndo,
		/** @param {ToolName} name */
		choose: (name) => tools[name]?.setEnabled(true),
		undo: () => void editor.history.undo(),
		zoomIn: () => zoom(ZOOM),
		zoomOut: () => zoom(1 / ZOOM),
		/** The board's contents come into view; where they are already, the view stays as it is. */
		bringIntoView() {
			const box = contentsBox();
			if (box) editor.dispatchNoAnnounce(editor.viewport.zoomTo(box, false));
		},
		/** The board's contents fill the window, centred and upright. Only this seat's view moves (M27). */
		fit() {
			const box = contentsBox();
			if (!box) return;
			const { viewport } = editor;
			const { x, y } = viewport.getScreenRectSize();
			const scale = Math.min(LARGEST, (FILLED * x) / box.w, (FILLED * y) / box.h);
			const view = Mat33.translation(Vec2.of(x / 2, y / 2)).rightMul(Mat33.scaling2D(scale)).rightMul(Mat33.translation(box.center.times(-1)));
			editor.dispatchNoAnnounce(Viewport.transformBy(viewport.screenToCanvasTransform.rightMul(view)));
		},
		/** Put a picture in the middle of the view, selected, ready to be moved and sized. @param {File} file */
		async addPicture(file) {
			const image = new Image();
			image.src = await new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.onload = () => resolve(String(reader.result));
				reader.onerror = () => reject(reader.error);
				reader.readAsDataURL(file);
			});
			// Said to people who can't see it
			image.alt = file.name.replace(/\.[^.]+$/, '');
			try {
				await image.decode();
			} catch {
				return void showError('That picture could not be used.');
			}
			await editor.addAndCenterComponents([await ImageComponent.fromImage(image, Mat33.identity)]);
			// The arrows and Delete are the picture's now
			editor.focus();
		},
		/** @param {string} colour */
		colourSelection(colour) {
			const inks = selected().filter(isRestylableComponent);
			if (inks.length) editor.dispatch(uniteCommands(inks.map((comp) => comp.updateStyle({ color: Color4.fromHex(colour) }))));
			tellSelection();
		},
		async duplicateSelection() {
			const box = select?.getSelection();
			if (box) editor.dispatch(await box.duplicateSelectedObjects());
		},
		sendSelectionToBack() {
			const change = select?.getSelection()?.sendToBack();
			if (change) editor.dispatch(change);
		},
		deleteSelection() {
			const all = selected();
			select?.clearSelection();
			if (all.length) editor.dispatch(new Erase(all));
			// The button that was pressed goes with the selection
			editor.focus();
		},
		stop: () => stops.forEach((stop) => stop())
	};
}

/** @typedef {ReturnType<typeof createBoardControls>} BoardControls */
