import Editor, {
	HandToolWidget,
	ImageComponent,
	makeEdgeToolbar,
	Mat33,
	PanZoomTool,
	SelectionTool,
	SelectionToolWidget,
	SelectAllShortcutHandler,
	SerializableCommand,
	ToolbarShortcutHandler,
	ToolSwitcherShortcut,
	UndoRedoShortcut,
	invertCommand,
	EditorEventType,
	Duplicate,
	Erase,
	Color4,
	Viewport,
	BackgroundComponentBackgroundType,
	DocumentPropertiesWidget,
	InsertImageWidget,
	Rect2
} from 'js-draw';
import { BootstrapIconProvider } from '../icons/BootstrapIconProvider.js';
import {
	copySessionUrl,
	hostPageLink,
	endSession,
	apiTable,
	leaveSession,
	tableLocked,
	showPlayerList,
	postSerializedCommand,
	putPicture,
	chatOpen,
	chatUnread,
	editor,
	player,
	departures,
	canvasCurrent,
	snapshotWanted,
	tokenWanted,
	sendSnapshot,
	setRebuildHandler,
	ownZ,
	playStopped
} from '../PortalStore.js';
import { showWarning } from '../StoreUtils.js';
import { inWords } from '../refusals.js';
import { toast, toasts } from '../toast.js';
import {
	ChatIcon,
	DiceIcon,
	FitIcon,
	PlayerIcon
} from '../icons/DCIconProvider.js';
import { derived, get } from 'svelte/store';
import { keepInkReadable } from './ink.js';
import { drawTokenLabelsAs, onPictureLoaded } from './SafeImageComponent.js';
import { addedImages } from '../pictureFit.js';
import { addGridOverlay } from './GridOverlay.js';
import { addFogOverlay } from './FogOverlay.js';
import { FogTool, FogWidget } from './FogTool.js';
import { MENU_WORDS, tendColourPicker } from './menus.js';
import { SvelteWidget } from './SvelteWidget.js';
import { TokenController } from './tokens.js';
import { ask, cancelQuestions } from '../confirm.js';
import { canvasComponents, loadScene, saveScene } from './scene.js';
import TokenSelector from './TokenSelector.svelte';
import DiceMenu from './DiceMenu.svelte';
import ToolbarMenu from './ToolbarMenu.svelte';
import { mount, unmount } from 'svelte';

/** A picture written into a command or an element, as js-draw's Insert image and paste make one. */
const DATA_IMAGE = /^data:image\//;
/** While the hub wants a snapshot, how often the host looks for a quiet moment to take it. */
const SNAPSHOT_POLL_MS = 500;

/** "Ari", "Ari and Bo", "Ari, Bo and Cy". @param {string[]} names */
const nameList = (names) =>
	names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * Tools a player keeps: moving the view, selecting (and so moving their token) and the keyboard
 * shortcuts that act on those. Everything else, drawing, erasing, text, paste, is removed.
 * @param {import('js-draw').Editor} _editor
 */
function restrictToolsForPlayer(_editor) {
	const controller = _editor.toolController;
	const allowed = [PanZoomTool, SelectionTool, SelectAllShortcutHandler, UndoRedoShortcut, ToolbarShortcutHandler, ToolSwitcherShortcut];
	// `tools` is not part of the public API; `getPrimaryTools` and `getMatchingTools` only see part of it.
	// @ts-ignore
	const all = /** @type {import('js-draw').BaseTool[]} */ ([...controller.tools]);
	controller.removeAndDestroyTools(all.filter((tool) => !allowed.some((kind) => tool instanceof kind)));
}

/**
 * js-draw's page menu without two lines that were not true of the table: its Grid box, never ticked, since the grid
 * is the table's own layer and always drawn, and About, the drawing library's credits.
 */
class PageWidget extends DocumentPropertiesWidget {
	/** @param {HTMLElement} dropdown @param {any} helpDisplay */
	fillDropdown(dropdown, helpDisplay) {
		const filled = super.fillDropdown(dropdown, helpDisplay);
		dropdown.querySelector('.about-button')?.remove();
		for (const label of dropdown.querySelectorAll('label')) {
			if (label.textContent === this.localizationTable.useGridOption) label.parentElement?.remove();
		}
		return filled;
	}
}

/**
 * Build the editor for the current session, wire it to the hub and return a handle to take it down again.
 * One instance per session: nothing here is module state, so a second session starts clean.
 * @param {HTMLElement} editorElement
 * @param {{
 *   backgroundImageUrl?: string,
 *   isHost: boolean,
 *   viewport?: import('js-draw').Mat33,
 *   rebuild: (viewport: import('js-draw').Mat33) => void,
 *   onempty: (empty: boolean) => void
 * }} options `rebuild` is called, once, when the canvas has to be rebuilt from the hub's log: the caller
 * destroys this instance and creates a fresh one, which it is given this one's view to restore. `onempty` is told whether the
 * board holds nothing, once the canvas has caught up with the hub and after each change to it.
 */
export function createPortalEditor(editorElement, { backgroundImageUrl = '', isHost, viewport, rebuild, onempty }) {
	const _editor = new Editor(editorElement, {
		wheelEventsEnabled: 'only-if-focused',
		iconProvider: new BootstrapIconProvider(),
		localization: MENU_WORDS
	});

	let destroyed = false;
	const stopPictures = onPictureLoaded(() => void _editor.queueRerender());
	// The look of a seat's name under its token: an element of the library's type and colour tokens (Editor.css), never shown.
	const labelLook = document.createElement('span');
	labelLook.className = 'portal-token-label';
	labelLook.hidden = true;
	editorElement.appendChild(labelLook);
	const stopLabels = drawTokenLabelsAs(labelLook);
	const stopInk = keepInkReadable(_editor);
	/** Counts every command that enters or leaves the undo history, so "is this still the latest?" is a comparison. */
	let operations = 0;
	/** While above zero, commands run by this code are not sent to the hub. */
	let suppress = 0;
	/** @type {{ remove: () => void }[]} */
	const listeners = [];
	/** Components that exist only on this client: the optional backdrop. Never synced or saved. @type {Set<import('js-draw').AbstractComponent>} */
	const chrome = new Set();
	/** @type {import('js-draw').AbstractToolbar | null} */
	let toolbar = null;
	/** @type {TokenController | null} */
	let tokens = null;
	/** Changes of this editor whose answer has not been dealt with yet (a refused one is put right after it arrives). */
	let unsettled = 0;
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
	const grid = addGridOverlay(_editor);
	const fogLayer = addFogOverlay(_editor, { translucent: isHost });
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
		rebuild(_editor.viewport.transform);
	}

	// --- Toolbar

	/** @type {import('js-draw').SelectionTool | undefined} */
	const selectionTool = _editor.toolController.getMatchingTools(SelectionTool).at(0);
	tokens = isHost ? null : new TokenController(_editor);

	if (!isHost) {
		restrictToolsForPlayer(_editor);

		// The hub asks for this seat's token on the scene the host loaded (M16): placed once the canvas has caught up
		const wanted = derived([tokenWanted, canvasCurrent], ([want, current]) => want && current);
		listeners.push({
			remove: wanted.subscribe((now) => {
				if (!now || !tokens || destroyed) return;
				tokenWanted.set(false);
				const shown = canvasComponents(_editor, chrome);
				if (shown.length) tokens.placeOnScene(Rect2.union(...shown.map((comp) => comp.getBBox())));
			})
		});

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
		// Players left for good: one toast names every leaver not yet dealt with and offers to take their tokens off the
		// board, once the canvas has caught up with the hub (a fresh editor is empty until then). A further leaver
		// replaces that toast with one that names them too; a toast with an action stays until it is answered, so one
		// toast for all of them leaves room for the table's other toasts. Offered once: the store is emptied as it is
		// read, and answering or dismissing the toast deals with everyone it named. The toast goes with the editor.
		canvasCurrent.set(false);
		/** @type {{ name: string, tokenComponentId: string }[]} */
		let leavers = [];
		/** @type {number | null} */
		let offerId = null;
		listeners.push({ remove: () => offerId !== null && toasts.dismiss(offerId) });
		const unsubscribe = derived([departures, canvasCurrent], ([left, current]) => (current ? left : [])).subscribe(
			(left) => {
				if (left.length === 0) return;
				departures.set([]);
				if (destroyed) return;
				// The toast was answered or dismissed: those it named are dealt with.
				if (!toasts.items.some((item) => item.id === offerId)) leavers = [];
				// With two host tabs the first one may already have removed a token.
				const added = left.filter(({ tokenComponentId }) => _editor.image.lookupElement(tokenComponentId));
				if (added.length === 0) return;
				leavers = [...leavers, ...added];
				const named = leavers;
				const offer = () => {
					leavers = [];
					// Pressed while the page went on: a token may be gone.
					const still = named
						.map(({ tokenComponentId }) => _editor.image.lookupElement(tokenComponentId))
						.filter((comp) => comp !== null);
					if (!destroyed && still.length) _editor.dispatch(new Erase(still));
				};
				if (offerId !== null) toasts.dismiss(offerId);
				offerId = toast.push(`${nameList(named.map(({ name }) => name))} left the table.`, {
					action: { label: named.length === 1 ? 'Remove token' : 'Remove tokens', onaction: offer }
				});
			}
		);
		listeners.push({ remove: unsubscribe });
	}

	// --- Snapshots. Every editor can be told it is behind one (the hub compacted while it was away) and is then
	// rebuilt like after a refusal; only the host takes them.

	listeners.push({
		remove: setRebuildHandler((message) => {
			if (destroyed) return;
			showWarning(message ?? 'The board was updated while you were away.');
			rebuild(_editor.viewport.transform);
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
			if (quiet()) sendSnapshot(() => canvasComponents(_editor, chrome).map((comp) => comp.serialize()));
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

	/** The host's fog brush: a primary tool, so choosing it switches the pen off. */
	const fogTool = isHost ? new FogTool(_editor, fogLayer) : null;
	if (fogTool) {
		fogTool.setEnabled(false);
		_editor.toolController.addPrimaryTool(fogTool);
	}

	toolbar = makeEdgeToolbar(_editor);
	listeners.push({ remove: tendColourPicker(_editor) });
	/**
	 * The session's own entries, in one menu (Editor.css shows it on a wide window): what ends the session or leaves it is last.
	 * `board`: off while play stands still. @type {{ label: string, onselect: () => void, board?: boolean }[]}
	 */
	const session = [{ label: 'Players', onselect: () => showPlayerList.set(true) }];
	if (isHost) {
		session.push({ label: 'Invite', onselect: copySessionUrl });
		// The host's page for this table, in a tab of its own, where the site serves it
		const manage = hostPageLink();
		if (manage) session.push({ label: 'Manage table (new tab)', onselect: () => window.open(manage, '_blank', 'noopener') });
		session.push({ label: 'Save scene', onselect: () => saveScene(_editor, chrome) });
		// A loaded scene is shown whole
		session.push({
			label: 'Load scene',
			board: true,
			onselect: () =>
				loadScene(_editor, chrome, {
					fit: () => fitBoard(),
					isDestroyed: () => destroyed,
					hold: () => {
						loading++;
						return () => {
							loading--;
						};
					},
					applyPosted: (command) => {
						suppress++;
						try {
							_editor.dispatch(command);
						} finally {
							suppress--;
						}
					}
				})
		});
		// What ending loses, said before it is lost: Save scene keeps the board
		session.push({
			label: 'End session',
			onselect: async () => {
				// A table opened in the browser is deleted when it ends: Save and end downloads its board first. A table a site or
				// the operator made is kept by them.
				if (get(apiTable)) {
					if (await ask({ title: 'End session?', message: 'Play stops for everyone. The table is kept.', yes: 'End session' })) endSession();
					return;
				}
				const said = await ask({ title: 'End session?', message: 'Play stops for everyone, and the table is deleted. You can save the board first.', yes: 'End session', also: 'Save and end' });
				if (said === 'also') {
					try {
						await saveScene(_editor, chrome);
					} catch (e) {
						console.error('The scene could not be saved', e);
						return void showWarning('The board could not be saved, so the session goes on. Try Save scene in the Session menu.');
					}
				}
				if (said) endSession();
			}
		});
		const page = new PageWidget(_editor, _editor.localization);
		page.addCSSClassToContainer('portal-secondary');
		toolbar.addWidget(page);
		toolbar.addWidget(new InsertImageWidget(_editor, _editor.localization));
		toolbar.addWidgetsForPrimaryTools();
		_editor.getRootElement().querySelector('.toolbar-internalWidgetId--text-tool-widget')?.classList.add('portal-secondary');
		if (fogTool) {
			const fogWidget = new FogWidget(_editor, fogTool, fogLayer);
			fogWidget.addCSSClassToContainer('portal-secondary');
			toolbar.addWidget(fogWidget);
		}
		toolbar.addSpacer();
		toolbar.addActionButton(
			{ label: _editor.localization.undo, icon: _editor.icons.makeUndoIcon() },
			() => {
				_editor.history.undo();
			}
		);
	} else {
		session.push({
			label: 'Leave table',
			onselect: () => {
				// Whoever has left is new to the table: a locked one lets them in no more
				const message = get(tableLocked) ? 'The table is locked, so you can’t come back by the invite link.' : 'Your invite link brings you back.';
				ask({ title: 'Leave table?', message, yes: 'Leave table', undoable: true }).then((yes) => yes && leaveSession());
			}
		});
		toolbar.addWidget(
			new SvelteWidget(_editor, 'Player token', PlayerIcon, 'TokenSelector', TokenSelector, { tokens })
		);
		if (!selectionTool) throw new Error('No selection tool found');
		toolbar.addWidget(new SelectionToolWidget(_editor, selectionTool, _editor.localization));
		const primaryPanZoomTool = _editor.toolController
			.getPrimaryTools()
			.find((tool) => tool instanceof PanZoomTool);
		if (!primaryPanZoomTool) throw new Error('No primary pan-zoom tool found');
		toolbar.addWidget(new HandToolWidget(_editor, primaryPanZoomTool, _editor.localization));
		primaryPanZoomTool.setEnabled(true);
	}
	// Fit to window, for both roles: the board's contents fill the window, centred (M27). Only this seat's view moves.
	function fitBoard() {
		const shown = canvasComponents(_editor, chrome);
		if (!shown.length || destroyed) return;
		_editor.dispatchNoAnnounce(_editor.viewport.zoomTo(Rect2.union(...shown.map((comp) => comp.getBBox()))));
	}
	const fit = { label: 'Fit to window', onselect: fitBoard };
	toolbar.addActionButton({ label: fit.label, icon: FitIcon }, fit.onselect, { autoDisableInReadOnlyEditors: false }).addCSSClassToContainer('portal-secondary');
	// A seat's view opens fitted to the board once its canvas has caught up with the hub; a rebuild keeps the view it had
	if (!viewport) {
		let fitted = false;
		listeners.push({
			remove: canvasCurrent.subscribe((current) => {
				if (!current || fitted) return;
				fitted = true;
				fitBoard();
			})
		});
	}
	// Chat, for both roles: the button opens the panel and shows when messages came in while it was closed. On a phone it and
	// Roll dice are tabs under the board (PanelTabs.svelte).
	const chatButton = toolbar.addActionButton({ label: 'Chat', icon: ChatIcon }, () => chatOpen.update((open) => !open), {
		mustBeToplevel: false,
		autoDisableInReadOnlyEditors: false
	});
	chatButton.addCSSClassToContainer('portal-secondary');
	const chatElement = [..._editor.getRootElement().querySelectorAll('.toolbar-button')].find((b) => b.querySelector('label')?.textContent === 'Chat');
	let chatWasOpen = false;
	listeners.push(
		{
			remove: chatUnread.subscribe((unread) => {
				if (unread > 0) chatButton.addCSSClassToContainer('has-unread');
				else chatButton.removeCSSClassFromContainer('has-unread');
				// The mark is a dot; the accessible name says it too.
				if (unread > 0) chatElement?.setAttribute('aria-label', `Chat, ${unread} unread`);
				else chatElement?.removeAttribute('aria-label');
			})
		},
		{
			// The button shows that its panel is open, as a menu's does. Closing the panel puts the keyboard back on it.
			remove: chatOpen.subscribe((open) => {
				chatElement?.setAttribute('aria-expanded', String(open));
				if (chatWasOpen && !open && !destroyed) chatButton.focus();
				chatWasOpen = open;
			})
		}
	);
	const dice = new SvelteWidget(_editor, 'Roll dice', DiceIcon, 'DiceMenu', DiceMenu, {});
	dice.addCSSClassToContainer('portal-secondary');
	toolbar.addWidget(dice);
	// The host's tools a phone's row has no room for, by the name on their button: More presses it. A chosen one shows in the row.
	const tools = ['Page', 'Text', 'Fog of war']
		.map((label) => ({
			label,
			board: true,
			button: [..._editor.getRootElement().querySelectorAll('.portal-secondary > .toolbar-button')].find((b) => b.querySelector('label')?.textContent === label)
		}))
		.filter((tool) => tool.button)
		.map(({ button, ...tool }) => ({ ...tool, onselect: () => /** @type {HTMLElement} */ (button).click() }));
	// The menu stands first in the action row: Session on a wide window, More, with those tools and the view's entry too, on a
	// phone (Editor.css)
	for (const [className, props] of /** @type {const} */ ([
		['portal-more', { label: 'More', items: [...tools, fit, ...session] }],
		['portal-session', { label: 'Session', items: session, named: true }]
	])) {
		const target = document.createElement('div');
		target.className = className;
		_editor.getRootElement().querySelector('.toolbar-action-row')?.prepend(target);
		const menu = mount(ToolbarMenu, { target, props });
		listeners.push({ remove: () => unmount(menu) });
	}
	const tellEmpty = () => {
		if (!destroyed && get(canvasCurrent)) onempty(!backgroundImageUrl && !canvasComponents(_editor, chrome).length);
	};
	listeners.push({ remove: canvasCurrent.subscribe(tellEmpty) });
	for (const change of [EditorEventType.ObjectAdded, EditorEventType.CommandDone, EditorEventType.CommandUndone]) listeners.push(_editor.notifier.on(change, tellEmpty));
	// While play stands still the hub takes no change: js-draw's read-only mode switches off the tools that make one, and
	// leaves the view free to move
	listeners.push({ remove: playStopped.subscribe((stopped) => void _editor.setReadOnly(stopped)) });

	editor.set(_editor);

	return {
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
			listeners.forEach((listener) => listener.remove());
			toolbar?.remove(); // unmounts the Svelte widgets with it
			_editor.remove();
			if (get(editor) === _editor) editor.set(null);
		}
	};
}
