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
import { derived, get, writable } from 'svelte/store';
import { on } from 'svelte/events';
import { changeFog, editor as tableEditor, fog as fogOnBoard, ownZ } from '../PortalStore.js';
import { showError } from '../StoreUtils.js';
import { raised, toBack, toFront, tokensOf } from './layers.js';
import { createMapControls } from './map.js';
import { isMap, isToken, seatOfToken, tokenName } from './SafeImageComponent.js';
import { NO_PICTURE, select as selectThings } from './tokens.js';

/**
 * The buttons in `node` pressed with the pointer leave the keys (arrows, Delete, Undo) with the board; the keyboard's focus stays
 * where it is. What a press opens takes the focus after this.
 * @param {HTMLElement} node
 */
export const keysToBoard = (node) =>
	on(node, 'click', (event) => {
		if (event.detail && event.target instanceof Element && event.target.closest('button')) get(tableEditor)?.focus();
	});

/** What takes its keys itself: something that is typed in, a menu, a dialog. */
const TAKES_KEYS = 'input, textarea, select, [contenteditable], [role="menu"], dialog';
/** The keys the board has also while a button or a panel has the focus, with those of Undo and Redo: the others are theirs, or the browser's. */
const BOARD_KEYS = /^(\d|Delete|Backspace|Shift|Control|Meta)$/;

/**
 * The board's keys work without a press on it first: all of them while the focus is on nothing, as after a reload, and those of
 * BOARD_KEYS while it is on a button or a panel, where it stays.
 * @param {import('js-draw').Editor} editor @returns {() => void} Stops it.
 */
export function keysFromPage(editor) {
	const board = editor.getRootElement();
	const area = /** @type {HTMLElement} */ (board.querySelector('.imageEditorRenderArea'));
	/** @param {KeyboardEvent} event */
	function pass(event) {
		const at = event.target;
		if (event.defaultPrevented || !(at instanceof Element) || board.contains(at) || at.closest(TAKES_KEYS) || document.querySelector('dialog:modal')) return;
		if (at !== document.body && !at.matches('.portal-container')) {
			const steps = ['jsdraw.tools.undo', 'jsdaw.tools.redo'].some((name) => editor.shortcuts.matchesShortcut(name, event));
			if (!at.closest('.portal-container') || !(steps || BOARD_KEYS.test(event.key))) return;
		}
		if (!area.dispatchEvent(new KeyboardEvent(event.type, event))) event.preventDefault();
	}
	const stops = [on(document, 'keydown', pass), on(document, 'keyup', pass)];
	return () => stops.forEach((stop) => stop());
}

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
/** The longer side of a scene's first map on the board, whatever the window it was put there from. */
const MAP_SIDE = 1600;
/** How much of the view a picture takes up as it is put on an empty board and on one that is not, and how far from its own a copy stands, in pixels on the screen. */
const ALONE = 2 / 3;
const AMONG = 1 / 3;
const BESIDE = 24;
/** How much of the window the board's contents fill when they are fitted to it, and how large they are drawn for that at most. */
const FILLED = 0.9;
const LARGEST = 2;

/** @typedef {'select'|'pan'|'pen'|'eraser'|'text'|'fog'|'point'|'box'} ToolName */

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
	fog: writable({ mode: /** @type {'paint'|'erase'} */ ('paint'), width: FOG_WIDTHS[1].value, hidden: false }),
	/** What was last copied from a board, as it was then, and the mark it has on the clipboard. @type {{ mark: string, things: import('js-draw').AbstractComponent[] } | null} */
	copied: null
});

/** @typedef {ReturnType<typeof createToolSettings>} ToolSettings */

/**
 * @param {import('js-draw').Editor} editor
 * @param {{
 *   settings: ToolSettings, fogTool: import('./FogTool.js').FogTool | null, pointTool: import('./PointTool.js').PointTool, boxTool: import('./BoxTool.js').BoxTool | null,
 *   grid: ReturnType<typeof import('./GridOverlay.js').addGridOverlay>, fogLayer: { setHidden: (hidden: boolean) => void },
 *   contents: () => import('js-draw').AbstractComponent[], hostTokens: import('./tokens.js').HostTokens | null, fitted?: boolean
 * }} deps `contents`: what is on the board; `fitted`: the view it starts with is the one that shows all of it
 */
export function createBoardControls(editor, { settings, fogTool, pointTool, boxTool, grid, fogLayer, contents, hostTokens, fitted = false }) {
	const controller = editor.toolController;
	/** The first tool of a kind among those that take turns. @template T @param {new (...args: any[]) => T} kind */
	const primary = (kind) => /** @type {T | undefined} */ (/** @type {unknown} */ (controller.getPrimaryTools().find((tool) => tool instanceof kind)));
	const pen = primary(PenTool);
	const eraser = primary(EraserTool);
	const text = primary(TextTool);
	// Written in the table's own type
	text?.setFontFamily(getComputedStyle(document.querySelector('.portal-container') ?? document.body).fontFamily.split(',')[0].trim());
	const select = primary(SelectionTool);
	/** @type {Record<ToolName, import('js-draw').BaseTool | null | undefined>} */
	const tools = { select, pan: primary(PanZoomTool), pen, eraser, text, fog: fogTool, point: pointTool, box: boxTool };

	/**
	 * What is selected: how many things, their colour when it can be changed, the name of one token of the host's, whether it is one
	 * picture that could be the map, and whether it is the map, taken up to be moved.
	 */
	const selection = writable({ count: 0, colour: /** @type {string | null} */ (null), token: /** @type {string | null} */ (null), picture: false, map: false });
	const undoable = writable(false);
	const redoable = writable(false);
	// The fog is the hub's, not the drawing library's: with its brush in hand Undo takes the last of it back
	const canUndo = derived([settings.tool, undoable, fogOnBoard], ([tool, steps, ops]) => (tool === 'fog' ? ops.length > 0 : steps));
	const canRedo = derived([settings.tool, redoable], ([tool, steps]) => tool !== 'fog' && steps);

	/** A box in the middle of the view. @param {Rect2} box @param {number} [side] - its longer side there; as a picture's, unless given */
	const centred = (box, side) => {
		const { visibleRect } = editor.viewport;
		const scale = side ? side / Math.max(box.width, box.height) : (contents().length ? AMONG : ALONE) * Math.min(visibleRect.width / box.width, visibleRect.height / box.height);
		return Mat33.translation(visibleRect.center.minus(box.center)).rightMul(Mat33.scaling2D(scale, box.center));
	};
	/** A picture file as something to put on the board; null when it is none, which is said. @param {File} file */
	async function read(file) {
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
			showError(NO_PICTURE);
			return null;
		}
		return ImageComponent.fromImage(image, Mat33.identity);
	}
	const map = createMapControls(editor, { contents, read, centred: (box) => centred(box, contents().length ? undefined : MAP_SIDE) });

	const selected = () => select?.getSelectedObjects() ?? [];
	const tellSelection = () => {
		const all = selected();
		const inks = all.filter(isRestylableComponent);
		const [first] = all.length === 1 ? all : [];
		map.selected(all);
		selection.set({
			count: all.length,
			colour: all.length && inks.length === all.length ? (inks[0].getStyle().color?.toHexString().slice(0, 7) ?? null) : null,
			token: first && isToken(first) && !seatOfToken(first.getId()) ? tokenName(first) : null,
			picture: first instanceof ImageComponent && !isToken(first) && !isMap(first),
			map: !!first && isMap(first)
		});
	};

	tools[get(settings.tool)]?.setEnabled(true);
	const stops = [
		// Also when something else than the toolbar changes it: a key, a picture just placed
		editor.notifier.on(EditorEventType.ToolEnabled, (/** @type {any} */ event) => {
			const name = /** @type {ToolName | undefined} */ (Object.entries(tools).find(([, tool]) => tool === event.tool)?.[0]);
			if (name) settings.tool.set(name);
		}).remove,
		editor.notifier.on(EditorEventType.SelectionUpdated, tellSelection).remove,
		editor.notifier.on(EditorEventType.UndoRedoStackUpdated, (/** @type {any} */ event) => {
			undoable.set(event.undoStackSize > 0);
			redoable.set(event.redoStackSize > 0);
		}).remove,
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
		}),
		editor.notifier.on(EditorEventType.DisplayResized, resized).remove
	];

	/** What the board's contents take up; none on an empty board. */
	const contentsBox = () => {
		const shown = contents();
		return shown.length ? Rect2.union(...shown.map((comp) => comp.getBBox())) : null;
	};
	/** @param {Mat33} view - from the canvas to the screen */
	const show = (view) => editor.dispatchNoAnnounce(Viewport.transformBy(editor.viewport.screenToCanvasTransform.rightMul(view)));
	/** The view as fit() left it: while it stands, the board stays fitted. @type {Mat33 | null} */
	let fittedView = fitted ? editor.viewport.transform : null;
	let size = editor.viewport.getScreenRectSize();
	/** The board's contents fill the window, centred and upright. Only this seat's view moves (M27). */
	function fit() {
		const box = contentsBox();
		if (!box) return;
		const { x, y } = editor.viewport.getScreenRectSize();
		const scale = Math.min(LARGEST, (FILLED * x) / box.w, (FILLED * y) / box.h);
		show(Mat33.translation(Vec2.of(x / 2, y / 2)).rightMul(Mat33.scaling2D(scale)).rightMul(Mat33.translation(box.center.times(-1))));
		fittedView = editor.viewport.transform;
	}
	/** A panel opened beside the board, or the window changed: what was in the middle stays there, and a fitted board is fitted again. */
	function resized() {
		const before = size;
		size = editor.viewport.getScreenRectSize();
		if (fittedView?.eq(editor.viewport.transform)) fit();
		else if (before.x && before.y) show(Mat33.translation(size.minus(before).times(0.5)).rightMul(editor.viewport.transform));
	}
	/** @param {number} scale */
	function zoom(scale) {
		const { center } = editor.viewport.visibleRect;
		editor.dispatchNoAnnounce(Viewport.transformBy(Mat33.scaling2D(scale, center)));
	}

	/** Things in the middle of the view, over all but the tokens, and selected. @param {import('js-draw').AbstractComponent[]} things */
	async function put(things) {
		const at = centred(Rect2.union(...things.map((thing) => thing.getBBox())));
		const commands = things.flatMap((thing) => [editor.image.addElement(thing), thing.transformBy(at)]);
		await editor.dispatch(uniteCommands([...commands, ...raised(tokensOf(contents()))]));
		selectThings(editor, things);
	}

	/** How far from its own a copy stands. */
	const beside = () => Vec2.of(BESIDE, BESIDE).times(editor.viewport.getSizeOfPixelOnCanvas());
	/** Copies of things, selected: `by` from their own, or beside them. @param {import('js-draw').AbstractComponent[]} things @param {import('js-draw').Vec2} [by] */
	async function addCopies(things, by) {
		const tokens = tokensOf(things);
		const others = things.filter((thing) => !isToken(thing) && !isMap(thing));
		const there = Mat33.translation(by ?? beside());
		const copies = others.map((thing) => {
			ownZ();
			const copy = thing.clone();
			return { copy, command: uniteCommands([editor.image.addElement(copy), copy.transformBy(there)]) };
		});
		const over = others.length ? raised(tokensOf(contents())) : [];
		const made = [...copies, ...(hostTokens?.copies(tokens, by) ?? [])];
		if (!made.length) return;
		await editor.dispatch(uniteCommands([...copies.map((one) => one.command), ...over, ...made.slice(copies.length).map((one) => one.command)]));
		selectThings(editor, made.map((one) => one.copy));
		// The arrows are the copies' now
		editor.focus();
	}

	return {
		selection,
		map,
		put,
		contentsBox,
		canUndo,
		canRedo,
		/** @param {ToolName} name */
		choose: (name) => tools[name]?.setEnabled(true),
		undo: () => void (fogTool?.isEnabled() ? get(canUndo) && changeFog('fogUndo') : editor.history.undo()),
		redo: () => void editor.history.redo(),
		zoomIn: () => zoom(ZOOM),
		zoomOut: () => zoom(1 / ZOOM),
		fit,
		isFitted: () => !!fittedView?.eq(editor.viewport.transform),
		/** Put a picture in the middle of the view, selected, ready to be moved and sized. @param {File} file */
		async addPicture(file) {
			const picture = await read(file);
			if (!picture) return;
			await put([picture]);
			// The arrows and Delete are the picture's now
			editor.focus();
		},
		/** @param {string} colour */
		colourSelection(colour) {
			const inks = selected().filter(isRestylableComponent);
			if (inks.length) editor.dispatch(uniteCommands(inks.map((comp) => comp.updateStyle({ color: Color4.fromHex(colour) }))));
			tellSelection();
		},
		duplicateSelection: () => addCopies(selected()),
		/**
		 * js-draw puts what is selected on the clipboard as a picture and as words, for other programs. It is marked there, so that a
		 * paste here knows it. @param {import('js-draw').CopyEvent} event @returns {boolean} whether there was something to copy
		 */
		copy(event) {
			const mark = `dc-copy-${Math.random()}`;
			/** @param {string} mime @param {string | Promise<Blob>} data */
			const setData = (mime, data) => event.setData(mime, typeof data === 'string' && mime !== 'text/plain' ? data.replace('<svg', `<svg id="${mark}"`) : data);
			if (!select?.onCopy({ ...event, setData })) return false;
			settings.copied = { mark, things: selected().map((thing) => thing.clone()) };
			// The copies took places in the order things lie in
			ownZ();
			return true;
		},
		/**
		 * What was copied from a board of this table comes back as what it was and as large, in the middle of the view.
		 * @param {import('js-draw').PasteEvent} event @returns {boolean} whether that is on the clipboard: js-draw pastes anything else
		 */
		paste({ data }) {
			const { copied } = settings;
			if (!copied || !data.includes(copied.mark)) return false;
			const { center } = Rect2.union(...copied.things.map((thing) => thing.getBBox()));
			let by = editor.viewport.visibleRect.center.minus(center);
			// Not right on what lies there already, its own or an earlier copy; a token finds its own spot
			const first = copied.things.find((thing) => !isToken(thing))?.getBBox().center;
			while (first && contents().some((thing) => thing.getBBox().center.eq(first.plus(by), editor.viewport.getSizeOfPixelOnCanvas()))) by = by.plus(beside());
			addCopies(copied.things, by);
			return true;
		},
		sendSelectionToBack: () => void editor.dispatch(uniteCommands(toBack(contents(), selected()))),
		bringSelectionToFront: () => void editor.dispatch(uniteCommands(toFront(contents(), selected()))),
		/** The one picture that is selected is the map from now on. */
		makeMap() {
			const [picture] = selected();
			select?.clearSelection();
			map.make(picture);
		},
		/** @param {string} name */
		renameToken: (name) => hostTokens?.rename(/** @type {import('./SafeImageComponent.js').SafeImageComponent} */ (selected()[0]), name),
		/** The map's squares are shown to the host while they are set. @param {boolean} on */
		previewSquares: (on) => grid.preview(on),
		/** The host drags a box round the squares of a map with a border. @returns {Promise<boolean>} whether they did */
		async markSquares() {
			const box = await boxTool?.ask();
			if (!box) return false;
			map.mark(box);
			select?.setEnabled(true);
			return true;
		},
		clearSelection: () => select?.clearSelection(),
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
