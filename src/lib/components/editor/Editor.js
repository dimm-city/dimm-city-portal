import Editor, {
	ImageComponent,
	Mat33,
	PanZoomTool,
	PenTool,
	SelectionTool,
	SelectAllShortcutHandler,
	SerializableCommand,
	ToolSwitcherShortcut,
	UndoRedoShortcut,
	invertCommand,
	EditorEventType,
	InputEvtType,
	Duplicate,
	Erase,
	Color4,
	Viewport,
	BackgroundComponentBackgroundType,
	Rect2,
	getLocalizationTable
} from 'js-draw';
import { BoardIcons } from './boardIcons.js';
import {
	postSerializedCommand,
	putPicture,
	editor,
	fog,
	player,
	departures,
	canvasCurrent,
	othersChanges,
	snapshotWanted,
	tokenWanted,
	sendSnapshot,
	setBeforeOthers,
	setRebuildHandler,
	ownZ,
	playStopped,
	preparing
} from '../PortalStore.js';
import { showWarning } from '../StoreUtils.js';
import { inWords } from '../refusals.js';
import { on } from 'svelte/events';
import { derived, get } from 'svelte/store';
import { keepInkReadable } from './ink.js';
import { SafeImageComponent, drawTokenLabelsAs, onPictureLoaded } from './SafeImageComponent.js';
import { addedImages } from '../pictureFit.js';
import { addGridOverlay } from './GridOverlay.js';
import { addFogOverlay } from './FogOverlay.js';
import { allHidden } from './fogAt.js';
import { FogTool } from './FogTool.js';
import { PickTool } from './PickTool.js';
import { BoxTool } from './BoxTool.js';
import { addPointOverlay } from './PointOverlay.js';
import { PointTool } from './PointTool.js';
import { createBoardControls, keysFromPage } from './tools.js';
import { HostTokens, TokenController } from './tokens.js';
import { followBoard, giveWay, keepTokensOnTop, mapOf, tableSelections } from './layers.js';
import { KeptStep } from './keptHistory.js';
import { cancelQuestions } from '../confirm.js';
import { backgroundOf, canvasComponents, loadScene, saveScene, sceneComponents, sharedComponents } from './scene.js';

/** A picture written into a command or an element, as js-draw's Insert image and paste make one. */
const DATA_IMAGE = /^data:image\//;
/** While the hub wants a snapshot, how often the host looks for a quiet moment to take it. */
const SNAPSHOT_POLL_MS = 500;

/** What js-draw's keys do to a selection and a player's do not. */
const PLAYER_HAS_NOT = ['duplicateSelection', 'sendToBack', 'rotateCCW', 'rotateCW', ...['shrink', 'stretch'].flatMap((change) => ['x', 'y', 'xy'].map((side) => `${change}.${side}`))].map(
	(name) => `jsdraw.tools.SelectionTool.${name}`
);

/**
 * Tools a player keeps: moving the view, selecting (and so moving their token) and the keyboard
 * shortcuts that act on those. Everything else, drawing, erasing, text, paste, is removed.
 * @param {import('js-draw').Editor} _editor
 */
function restrictToolsForPlayer(_editor) {
	const controller = _editor.toolController;
	const allowed = [PanZoomTool, SelectionTool, SelectAllShortcutHandler, UndoRedoShortcut, ToolSwitcherShortcut];
	// `tools` is not part of the public API; `getPrimaryTools` and `getMatchingTools` only see part of it.
	// @ts-ignore
	const all = /** @type {import('js-draw').BaseTool[]} */ ([...controller.tools]);
	controller.removeAndDestroyTools(all.filter((tool) => !allowed.some((kind) => tool instanceof kind)));
}

/**
 * Build the editor for the current session, wire it to the hub and return a handle to take it down again.
 * One instance per session: nothing here is module state, so a second session starts clean.
 * @param {HTMLElement} editorElement
 * @param {{
 *   backgroundImageUrl?: string,
 *   isHost: boolean,
 *   settings: import('./tools.js').ToolSettings,
 *   viewport?: import('js-draw').Mat33,
 *   fitted?: boolean,
 *   kept?: import('js-draw').Command[],
 *   rebuild: (viewport: import('js-draw').Mat33, fitted: boolean) => void,
 *   onempty: (empty: boolean) => void,
 *   onhidden: (hidden: boolean) => void
 * }} options `rebuild` is called, once, when the canvas has to be rebuilt from the hub's log: the caller
 * destroys this instance and creates a fresh one, which it is given this one's view to restore (`viewport`, `fitted` when it shows all of the board). `kept` are the steps an earlier editor of
 * this board left to be undone (keptHistory.js). `onempty` is told whether the
 * board holds nothing, once the canvas has caught up with the hub and after each change to it; `onhidden`, whether fog hides all of it.
 */
export function createPortalEditor(editorElement, { backgroundImageUrl = '', isHost, settings, viewport, fitted, kept = [], rebuild, onempty, onhidden }) {
	const _editor = new Editor(editorElement, {
		wheelEventsEnabled: 'only-if-focused',
		// A player's token is moved, not turned, sized or copied
		keyboardShortcutOverrides: isHost ? {} : Object.fromEntries(PLAYER_HAS_NOT.map((id) => [id, []])),
		iconProvider: new BoardIcons(),
		localization: getLocalizationTable(['en'])
	});

	let destroyed = false;
	const stopInk = keepInkReadable(_editor, () => [...chrome, ...sceneComponents(_editor, chrome)].filter((comp) => comp instanceof ImageComponent).map((comp) => comp.getBBox()));
	/** Counts every command that enters or leaves the undo history, so "is this still the latest?" is a comparison. */
	let operations = 0;
	/** What can be undone, oldest first: js-draw does not show its own. @type {import('js-draw').Command[]} */
	const steps = [];
	/** While above zero, commands run by this code are not sent to the hub. */
	let suppress = 0;
	/** @type {{ remove: () => void }[]} */
	const listeners = [];
	/** Components that exist only on this client: the optional backdrop. Never synced or saved. @type {Set<import('js-draw').AbstractComponent>} */
	const chrome = new Set();
	/** What is on the board. */
	const contents = () => canvasComponents(_editor, chrome);
	/** @type {TokenController | null} */
	let tokens = null;
	/** Changes of this editor whose answer has not been dealt with yet (a refused one is put right after it arrives). */
	let unsettled = 0;
	/** Place this seat's token, if the hub asks for it and the board is ready. */
	let placeWanted = () => {};
	/** Scene loads under way: the hub has groups of elements that this canvas does not hold yet. */
	let loading = 0;

	// --- Local chrome. Nothing here may reach the hub, so it all bypasses CommandDone.
	_editor.dispatchNoAnnounce(
		_editor.setBackgroundStyle({
			color: Color4.transparent,
			type: BackgroundComponentBackgroundType.None,
			autoresize: true
		})
	);
	const grid = addGridOverlay(_editor, () => mapOf(contents()));
	const fogLayer = addFogOverlay(_editor, { translucent: isHost, own: () => tokens?.getToken() });
	const points = addPointOverlay(_editor, () => mapOf(contents()));
	const stopPictures = onPictureLoaded(() => {
		_editor.queueRerender();
		fogLayer.update();
	});
	// The look of a seat's name under its token: an element of the library's type and colour tokens (Editor.css), never shown.
	const labelLook = document.createElement('span');
	labelLook.className = 'portal-token-label';
	labelLook.hidden = true;
	editorElement.appendChild(labelLook);
	const stopLabels = drawTokenLabelsAs(labelLook, _editor);
	if (viewport) _editor.dispatchNoAnnounce(Viewport.transformBy(viewport));

	if (backgroundImageUrl) addBackdrop(backgroundImageUrl);

	/** @param {string} url */
	async function addBackdrop(url) {
		try {
			const image = new Image();
			image.crossOrigin = 'anonymous'; // Allows CORS images without tainting the canvas
			image.src = url;
			const comp = await ImageComponent.fromImage(image, Mat33.identity);
			if (destroyed) return;
			comp.isSelectable = () => false;
			chrome.add(comp);
			_editor.dispatchNoAnnounce(_editor.image.addElement(comp));
		} catch (e) {
			console.warn('Could not load the background image', e);
		}
	}

	// --- Sending local changes to the hub

	/**
	 * The commands to post for something the user just did or undid.
	 * js-draw's `duplicate` command names the copies' ids but carries no content: a client that receives it builds
	 * each copy from its own copy of the original, so a copy is skipped where the original is gone and made from
	 * the moved element where it has moved. Its inverse removes nothing on a client that only deserialized it
	 * (the copies are new objects there). So post the copies themselves: an add for each, and an erase of them on undo.
	 * @param {import('js-draw').Command} command
	 * @param {boolean} undone
	 * @returns {Record<string, any>[]}
	 */
	function serializedFor(command, undone) {
		if (command instanceof KeptStep && command.command) return serializedFor(command.command, undone);
		if (command instanceof Duplicate) {
			if (undone) return [new Erase(command.duplicates).serialize()];
			return command.duplicates.map((copy) => _editor.image.addElement(copy).serialize());
		}
		if (!(command instanceof SerializableCommand)) {
			console.warn('Not shared: not a serializable command', command);
			return [];
		}
		return [undone ? invertCommand(command).serialize() : command.serialize()];
	}

	/**
	 * @param {import('js-draw').Command} command
	 * @param {boolean} undone
	 * @param {number} operation - This command's place in `operations`.
	 */
	function share(command, undone, operation) {
		let serialized;
		try {
			serialized = serializedFor(command, undone);
		} catch (e) {
			console.warn('Could not share a change', e);
			return;
		}
		/** @param {Record<string, any>[]} datas */
		const post = (datas) =>
			datas.map((data) =>
				postSerializedCommand(data).then((result) => {
					// The hub's answer is the only source of the player's token id.
					if (result && 'tokenComponentId' in result) {
						player.update((p) => ({ ...p, tokenComponentId: result.tokenComponentId ?? null }));
					}
					return result;
				})
			);
		// A picture is a file of the table: one the user put on the board as a data URL (js-draw's Insert image, a paste) is put
		// first and the command names it. Changes go to the hub in the order they were made, so one made meanwhile waits its turn.
		const embedded = serialized.flatMap(addedImages).filter((elem) => DATA_IMAGE.test(elem.data.src));
		/** @type {Promise<Promise<any>[]>} */
		let posts;
		if (!embedded.length && filing === null) posts = Promise.resolve(post(serialized));
		else {
			const turn = (filing ?? Promise.resolve()).then(() => filed(embedded)).then((error) => (error ? [Promise.resolve({ ok: false, error })] : post(serialized)));
			posts = turn;
			filing = turn.then(() => {});
			const mine = filing;
			filing.then(() => {
				if (filing === mine) filing = null;
			});
		}
		unsettled++;
		posts.then((p) => Promise.all(p)).then((results) => {
			try {
				if (destroyed) return;
				// A dropped change belongs to an editor that was restarted or left: nothing to put right.
				const refused = results.filter((r) => !r.ok && !r.dropped);
				if (refused.length) {
					const resync = refused.some((r) => r.resync);
					onRefused(refused[0].error, command, undone, operation, refused.length === results.length, resync);
				}
				tokens?.posted();
			} finally {
				unsettled--;
			}
		});
	}

	/** While embedded pictures are being put, the turn that changes made meanwhile wait for; null when none. @type {Promise<void> | null} */
	let filing = null;
	/** The file each embedded picture was put as, so the same picture is put once. @type {Map<string, string>} */
	const putAs = new Map();

	/**
	 * Put each embedded picture as a file and name it in the element, and in the component on this canvas (what a snapshot saves).
	 * @param {Record<string, any>[]} images - serialized image elements, changed in place
	 * @returns {Promise<string | null>} why one could not be put, or null
	 */
	async function filed(images) {
		for (const elem of images) {
			const src = elem.data.src;
			let file = putAs.get(src);
			if (!file) {
				const put = await putPicture(await (await fetch(src)).blob());
				if (!put.ok) return put.error;
				file = put.file;
				putAs.set(src, file);
			}
			elem.data.src = `file:${file}`;
			const comp = /** @type {any} */ (_editor.image.lookupElement(elem.id));
			if (comp?.image?.base64Url === src) comp.image.base64Url = elem.data.src;
		}
		return null;
	}

	/**
	 * @param {import('js-draw').Command} command
	 * @param {boolean} undone
	 */
	function track(command, undone) {
		// The next element this page adds is in its own z-index class (`ownZ`).
		ownZ();
		const operation = ++operations;
		if (undone) steps.pop();
		else steps.push(command);
		if (suppress > 0 || destroyed) return;
		share(command, undone, operation);
	}

	listeners.push(
		_editor.notifier.on(EditorEventType.CommandDone, (evt) => {
			// @ts-ignore
			track(evt.command, false);
		}),
		_editor.notifier.on(EditorEventType.CommandUndone, (evt) => {
			// @ts-ignore
			track(evt.command, true);
		})
	);

	// --- Putting the canvas back when the hub does not take a change

	/** Why, for each change that a rebuild puts right. @type {Set<string>} */
	const refusals = new Set();
	/** @type {ReturnType<typeof setTimeout> | null} */
	let rebuildTimer = null;

	/**
	 * @param {string | undefined} reason
	 * @param {import('js-draw').Command} command - What was refused.
	 * @param {boolean} undone - True when the refused post was an undo.
	 * @param {number} operation
	 * @param {boolean} everyPostRefused - False when part of a multi-command change did reach the hub.
	 * @param {boolean} resync - The hub no longer knows this editor instance: only a rebuild (a new instance) helps.
	 */
	function onRefused(reason, command, undone, operation, everyPostRefused, resync) {
		// Cheap and exact: nothing has happened since, so take back just that one step.
		if (!resync && !rebuildTimer && everyPostRefused && operation === operations) {
			suppress++;
			try {
				for (const tool of _editor.toolController.getMatchingTools(SelectionTool)) tool.clearSelection();
				if (undone) _editor.history.redo();
				else _editor.history.undo();
				showWarning(`${reason ? `${inWords(reason)} ` : ''}That change was undone.`);
				return;
			} catch (e) {
				console.warn('Could not take back the refused change; rebuilding', e);
			} finally {
				suppress--;
			}
		}
		if (reason) refusals.add(inWords(reason));
		// Several refusals together are put right once.
		if (!rebuildTimer) rebuildTimer = setTimeout(rebuildFromHub, 50);
	}

	function rebuildFromHub() {
		rebuildTimer = null;
		if (destroyed) return;
		showWarning([...refusals, 'Some changes were undone.'].join(' '));
		refusals.clear();
		rebuild(_editor.viewport.transform, controls.isFitted());
	}

	// --- Tools

	tokens = isHost ? null : new TokenController(_editor);
	const hostTokens = isHost ? new HostTokens(_editor) : null;
	tableSelections(_editor, { contents, handles: isHost });
	if (isHost) keepTokensOnTop(_editor);

	if (!isHost) {
		restrictToolsForPlayer(_editor);

		// The hub asks for this seat's token on the scene (M16): placed once the canvas has caught up and there is something to stand on
		placeWanted = () => {
			if (destroyed || !get(tokenWanted) || !get(canvasCurrent)) return;
			const shown = contents();
			if (!shown.length) return;
			tokenWanted.set(false);
			tokens?.placeOnScene(Rect2.union(...shown.map((comp) => comp.getBBox()))).then(() => {
				const token = tokens?.getToken();
				if (!destroyed && token && !_editor.viewport.visibleRect.containsRect(token.getBBox())) controls.fit();
			});
		};
		listeners.push({ remove: tokenWanted.subscribe(placeWanted) });

		// A player may select only their own token, however they got there (tap, band, select all).
		let filtering = false;
		listeners.push(
			_editor.notifier.on(EditorEventType.SelectionUpdated, (evt) => {
				// @ts-ignore
				const selected = /** @type {import('js-draw').AbstractComponent[]} */ (evt.selectedComponents);
				if (filtering || !tokens || selected.length === 0) return;
				const token = tokens.getToken();
				if (selected.length === 1 && selected[0] === token) return;
				filtering = true;
				try {
					// @ts-ignore
					const tool = /** @type {import('js-draw').SelectionTool} */ (evt.tool);
					if (token && selected.includes(token)) tool.setSelection([token]);
					else tool.clearSelection();
				} finally {
					filtering = false;
				}
			})
		);
	}

	if (isHost) {
		// The token of a player who was removed leaves the board with them, once play goes on and the canvas is the table's and
		// has caught up with the hub (a fresh editor is empty until then). The host can undo it; with two host tabs the first one may already have done it.
		canvasCurrent.set(false);
		// What an earlier editor of this board did can be undone here once the board is as it left it
		const resume = canvasCurrent.subscribe((current) => {
			if (!current || destroyed) return;
			suppress++;
			for (const step of kept.splice(0)) _editor.history.push(step, false);
			suppress--;
		});
		listeners.push({ remove: resume });
		const unsubscribe = derived([departures, canvasCurrent, preparing, playStopped], ([left, current, aside, stopped]) => (current && !aside && !stopped ? left : [])).subscribe(
			(left) => {
				if (left.length === 0) return;
				departures.set([]);
				const tokens = left.map((id) => _editor.image.lookupElement(id)).filter((comp) => comp !== null);
				if (!destroyed && tokens.length) _editor.dispatch(new Erase(tokens));
			}
		);
		listeners.push({ remove: unsubscribe });
	}

	// --- Snapshots. Every editor can be told it is behind one (the hub compacted while it was away) and is then
	// rebuilt like after a refusal; only the host takes them.

	listeners.push({ remove: setBeforeOthers((data) => giveWay(_editor, data)) });
	listeners.push({
		remove: setRebuildHandler((message) => {
			if (destroyed) return;
			if (message) showWarning(message);
			rebuild(_editor.viewport.transform, controls.isFitted());
		})
	});

	if (isHost) {
		/** @type {any} */
		const inner = _editor;
		/** Commands js-draw is still applying over several animation frames (`asyncApplyOrUnapplyCommands`). */
		let applying = 0;
		const applyInChunks = _editor.asyncApplyOrUnapplyCommands.bind(_editor);
		_editor.asyncApplyOrUnapplyCommands = async (commands, apply, chunkSize) => {
			applying++;
			try {
				return await applyInChunks(commands, apply, chunkSize);
			} finally {
				applying--;
			}
		};
		// js-draw does not say whether a pointer is down or a text input is open. These are the fields it
		// keeps that in; if an upgrade moves them, nothing is ever quiet (and a test says so).
		const textTools = _editor.toolController
			.getPrimaryTools()
			.filter((tool) => 'textInputElem' in tool && 'removeExistingCommand' in tool);
		const readable =
			textTools.length === 1 &&
			typeof (/** @type {any} */ (textTools[0]).flushInput) === 'function' &&
			typeof inner.pointers === 'object' &&
			inner.pointers !== null &&
			'activeTool' in _editor.toolController;
		if (!readable) console.error('Cannot read the editor\'s pointer and text state; no snapshot will be taken.');

		// js-draw erases the text it edits from the canvas while the input is open. When the input ends with
		// no text in it, it leaves the text erased here and tells nobody: this canvas would differ from the
		// log for good. Share the removal, which is what emptying the text means.
		if (readable) {
			const text = /** @type {any} */ (textTools[0]);
			const flush = text.flushInput.bind(text);
			const shareRemoval = (/** @type {any} */ pending) => {
				if (text.removeExistingCommand !== pending) return;
				text.removeExistingCommand = null;
				_editor.dispatch(pending);
			};
			text.flushInput = (/** @type {boolean | undefined} */ removeInput) => {
				const pending = text.textInputElem ? text.removeExistingCommand : null;
				flush(removeInput);
				if (!pending || text.removeExistingCommand !== pending) return;
				// `removeInput === false` is the blur path. Escape also gets here, because removing the input
				// blurs it synchronously, and js-draw then puts the text back: give it the chance before sharing.
				if (removeInput === false) queueMicrotask(() => shareRemoval(pending));
				else shareRemoval(pending);
			};
		}

		/**
		 * Nothing is unanswered or unsettled, nothing is being applied, no tool holds a change of its own and no
		 * scene load is running: what the canvas shows is what the commands made.
		 */
		const quiet = () =>
			!destroyed &&
			readable &&
			unsettled === 0 &&
			rebuildTimer === null &&
			applying === 0 &&
			loading === 0 &&
			// a pointer is down: the selection tool has taken its elements off the image, the eraser has applied its erasing
			Object.keys(inner.pointers).length === 0 &&
			/** @type {any} */ (_editor.toolController).activeTool === null &&
			// a text input is open: the text tool has erased the text it edits, locally; or it has left it erased
			textTools.every((tool) => {
				const text = /** @type {any} */ (tool);
				return !text.textInputElem && !text.removeExistingCommand;
			});

		const compact = () => {
			if (quiet()) sendSnapshot(() => sharedComponents(_editor, chrome).map((comp) => comp.serialize()));
		};
		/** @type {ReturnType<typeof setInterval> | null} */
		let timer = null;
		const unsubscribe = snapshotWanted.subscribe((wanted) => {
			if (wanted && !timer) timer = setInterval(compact, SNAPSHOT_POLL_MS);
			if (!wanted && timer) {
				clearInterval(timer);
				timer = null;
			}
		});
		listeners.push({
			remove: () => {
				unsubscribe();
				if (timer) clearInterval(timer);
			}
		});
	}

	/** The host's fog brush: a primary tool, so choosing it puts the pen down. */
	const fogTool = isHost ? new FogTool(_editor, fogLayer) : null;
	if (fogTool) {
		fogTool.setEnabled(false);
		_editor.toolController.addPrimaryTool(fogTool);
		// js-draw comes with three pens: the table has one, set in its options
		_editor.toolController.removeAndDestroyTools(_editor.toolController.getMatchingTools(PenTool).slice(1));
	}
	const map = () => mapOf(contents());
	const pointTool = new PointTool(_editor, { overlay: points, map });
	pointTool.setEnabled(false);
	_editor.toolController.addPrimaryTool(pointTool);
	const boxTool = isHost ? new BoxTool(_editor) : null;
	if (boxTool) {
		boxTool.setEnabled(false);
		_editor.toolController.addPrimaryTool(boxTool);
	}
	const controls = createBoardControls(_editor, { settings, fogTool, pointTool, boxTool, grid, fogLayer, contents, hostTokens, fitted });
	// What the host pastes: a picture is one of the table's own, as it is everywhere else
	if (isHost) _editor.addAndCenterComponents = (components) => controls.put(components.map((comp) => (comp instanceof ImageComponent ? new SafeImageComponent(comp.image) : comp)));
	// A player has no tool for it: their token moves where they drag it, and a drag anywhere else moves their view. No key
	// takes the token off the board. The host's selection tool picks up what it presses, but for the map
	const pan = _editor.toolController.getPrimaryTools().find((tool) => tool instanceof PanZoomTool);
	/** @param {string} name - js-draw's own @param {import('js-draw').KeyPressEvent | import('js-draw').KeyUpEvent} event */
	const pressed = (name, event) => _editor.shortcuts.matchesShortcut(`jsdraw.tools.${name}`, event);
	_editor.toolController.addTool(
		new PickTool(
			_editor,
			isHost
				? {
						map,
						things: () => contents().filter((comp) => comp.isSelectable()),
						// With the fog brush in hand Undo is the fog's, as the button's is, and there is no Redo (js-draw's own name for that key)
						keeps: (event) => {
							if (!fogTool?.isEnabled()) return false;
							if (pressed('undo', event)) controls.undo();
							else if (!_editor.shortcuts.matchesShortcut('jsdaw.tools.redo', event)) return false;
							return true;
						},
						// js-draw's own come as the key is let go
						released: (event) => {
							if (pressed('SelectionTool.duplicateSelection', event)) controls.duplicateSelection();
							else if (pressed('SelectionTool.sendToBack', event)) controls.sendSelectionToBack();
							else return false;
							return true;
						},
						copied: controls.copy,
						pasted: controls.paste
					}
				: {
						map,
						things: () => [tokens?.getToken()].filter((token) => !!token),
						keeps: (event) =>
							['Delete', 'Backspace'].includes(event.key) || (pressed('undo', event) && _editor.history.undoStackSize <= (tokens?.placedAt ?? 0)),
						otherwise: pan
					}
		),
		{ addToFront: true }
	);
	listeners.push({ remove: keysFromPage(_editor) });
	// js-draw has no Cut: what it copies is deleted
	if (isHost)
		listeners.push({
			remove: on(document, 'cut', (event) => {
				// @ts-ignore js-draw asks the same for a copy
				if (!_editor.isEventSink(document.activeElement)) return;
				/** @param {string} mime @param {string | Promise<Blob>} data */
				const setData = (mime, data) => void (typeof data === 'string' && event.clipboardData?.setData(mime, data));
				if (!_editor.toolController.dispatchInputEvent({ kind: InputEvtType.CopyEvent, setData })) return;
				event.preventDefault();
				controls.deleteSelection();
			})
		});

	// A seat's view opens on what the board holds once its canvas has caught up with the hub; a rebuild keeps the view it had
	if (!viewport) {
		let opened = false;
		listeners.push({
			remove: canvasCurrent.subscribe((current) => {
				if (!current || opened || destroyed) return;
				opened = true;
				controls.fit();
			})
		});
	}
	const lookForFog = () => onhidden(allHidden(get(fog), controls.contentsBox() ?? _editor.viewport.visibleRect));
	listeners.push({ remove: fog.subscribe(lookForFog) });
	let bare = false;
	/** @param {boolean} [byOthers] */
	const boardChanged = (byOthers = false) => {
		if (destroyed || !get(canvasCurrent)) return;
		followBoard(_editor);
		controls.map.changed();
		grid.update();
		fogLayer.update();
		lookForFog();
		const nothing = !contents().length;
		// The first thing somebody puts on an empty board comes into view, where this seat does not see all of it already
		if (byOthers && bare && !nothing && !_editor.viewport.visibleRect.containsRect(/** @type {Rect2} */ (controls.contentsBox()))) controls.fit();
		bare = nothing;
		onempty(!backgroundImageUrl && nothing);
		placeWanted();
	};
	listeners.push({ remove: canvasCurrent.subscribe(() => boardChanged()) }, { remove: othersChanges.subscribe(() => boardChanged(true)) });
	for (const change of [EditorEventType.CommandDone, EditorEventType.CommandUndone]) listeners.push(_editor.notifier.on(change, () => boardChanged()));
	// While play stands still the hub takes no change: js-draw's read-only mode switches off the tools that make one, and
	// leaves the view free to move
	listeners.push({
		remove: playStopped.subscribe((stopped) => {
			if (stopped && !isHost) controls.choose('pan');
			_editor.setReadOnly(stopped);
		})
	});

	editor.set(_editor);

	/** @param {string} colour */
	const setBackground = (colour) =>
		void _editor.dispatch(_editor.setBackgroundStyle({ color: Color4.fromHex(colour), type: BackgroundComponentBackgroundType.SolidColor, autoresize: true }));

	/** What loading a scene needs of this editor (scene.js). */
	const loader = {
		fit: () => !destroyed && controls.fit(),
		setBackground,
		isDestroyed: () => destroyed,
		hold: () => {
			loading++;
			return () => {
				loading--;
			};
		},
		/** @param {import('js-draw').Command} command */
		applyPosted: (command) => {
			suppress++;
			try {
				_editor.dispatch(command);
			} finally {
				suppress--;
			}
		}
	};

	return {
		controls,
		tokens,
		hostTokens,
		/** What can be undone: the editor and its steps, oldest first; steps that were not taken up yet are still there. */
		history: () => ({ editor: _editor, steps: [...kept, ...steps] }),
		/** Download the scene on the table as a file. */
		saveScene: () => saveScene(_editor, chrome),
		/** The colour the host gave the board; null when it has the page's. */
		background: () => backgroundOf(_editor),
		/** Add what a scene file holds to the board. @param {import('./scene.js').SceneFile} scene */
		loadScene: (scene) => loadScene(_editor, chrome, scene, loader),
		/** Give the board a colour of its own. @param {string} colour */
		setBackground,
		destroy() {
			if (destroyed) return;
			destroyed = true;
			stopPictures();
			stopLabels();
			stopInk();
			labelLook.remove();
			cancelQuestions();
			if (rebuildTimer) clearTimeout(rebuildTimer);
			grid.remove();
			fogLayer.remove();
			points.remove();
			listeners.forEach((listener) => listener.remove());
			controls.stop();
			_editor.remove();
			if (get(editor) === _editor) editor.set(null);
		}
	};
}
