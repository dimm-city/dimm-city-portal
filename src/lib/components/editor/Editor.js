import Editor, {
	getLocalizationTable,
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
	Command,
	Duplicate,
	Erase,
	Color4,
	BackgroundComponentBackgroundType
} from 'js-draw';
import { BootstrapIconProvider } from '../icons/BootstrapIconProvider.js';
import {
	beginCommandSync,
	copySessionUrl,
	endSession,
	leaveSession,
	showPlayerList,
	showSessionDetails,
	postSerializedCommand,
	editor
} from '../PortalStore.js';
import { showWarning } from '../StoreUtils.js';
import {
	DiceIcon,
	EndIcon,
	GearIcon,
	LeaveIcon,
	LoadIcon,
	PeopleIcon,
	PlayerIcon,
	SaveIcon,
	ShareIcon
} from '../icons/DCIconProvider.js';
import { get } from 'svelte/store';
import { GridComponent } from './GridComponent.js';
import { SvelteWidget } from './SvelteWidget.js';
import { TokenController } from './tokens.js';
import { loadScene, saveScene } from './scene.js';
import TokenSelector from './TokenSelector.svelte';
import DiceMenu from './DiceMenu.svelte';

/** A command that does nothing. Used to clear the redo stack. */
class NoopCommand extends Command {
	apply() {}
	unapply() {}
	description() {
		return '';
	}
}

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
 * Build the editor for the current session, wire it to the hub and return a handle to take it down again.
 * One instance per session: nothing here is module state, so a second session starts clean.
 * @param {HTMLElement} editorElement
 * @param {{ backgroundImageUrl?: string, isHost: boolean }} options
 */
export function createPortalEditor(editorElement, { backgroundImageUrl = '', isHost }) {
	const _editor = new Editor(editorElement, {
		wheelEventsEnabled: 'only-if-focused',
		iconProvider: new BootstrapIconProvider()
	});

	let destroyed = false;
	/** Incremented every time the canvas is rebuilt from the hub. Answers for older commands are stale. */
	let generation = 0;
	/** While above zero, commands run by this code are not sent to the hub. */
	let suppress = 0;
	/** @type {{ remove: () => void }[]} */
	const listeners = [];
	/** Components that exist only on this client: the grid and the optional backdrop. Never synced or saved. @type {Set<import('js-draw').AbstractComponent>} */
	const chrome = new Set();
	/** @type {import('js-draw').AbstractToolbar | null} */
	let toolbar = null;
	/** @type {GridComponent | null} */
	let grid = null;
	/** @type {TokenController | null} */
	let tokens = null;

	// --- Local chrome. Nothing here may reach the hub, so it all bypasses CommandDone.
	_editor.dispatchNoAnnounce(
		_editor.setBackgroundStyle({
			color: Color4.transparent,
			type: BackgroundComponentBackgroundType.None,
			autoresize: true
		})
	);
	_editor.getRootElement().style.minHeight = editorElement.parentElement?.clientHeight + 'px';
	grid = new GridComponent(_editor);
	chrome.add(grid);
	_editor.dispatchNoAnnounce(_editor.image.addElement(grid));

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
	 * js-draw's Duplicate serializes only the ids of the originals, and every client would then invent its own
	 * ids for the copies. So post the copies themselves: an add for each, and an erase of them on undo.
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
	 */
	function share(command, undone) {
		if (suppress > 0 || destroyed) return;
		let posts;
		try {
			posts = serializedFor(command, undone).map((data) => postSerializedCommand(data));
		} catch (e) {
			console.warn('Could not share a change', e);
			return;
		}
		const mine = generation;
		Promise.all(posts).then((results) => {
			const refused = results.find((r) => !r.ok);
			if (refused && mine === generation && !destroyed) onRefused(refused.error);
		});
	}

	listeners.push(
		_editor.notifier.on(EditorEventType.CommandDone, (evt) => {
			// @ts-ignore
			share(evt.command, false);
		}),
		_editor.notifier.on(EditorEventType.CommandUndone, (evt) => {
			// @ts-ignore
			share(evt.command, true);
		})
	);

	// --- Putting the canvas back when the hub does not take a change

	/** @type {string[]} */
	let refusals = [];
	/** @type {ReturnType<typeof setTimeout> | null} */
	let revertTimer = null;

	/** @param {string | undefined} reason */
	function onRefused(reason) {
		refusals.push(reason || 'The hub did not accept it.');
		// Several commands refused together (a duplicate, a scene) are put right once.
		if (!revertTimer) revertTimer = setTimeout(revertToHub, 50);
	}

	function revertToHub() {
		revertTimer = null;
		const reasons = [...new Set(refusals)];
		refusals = [];
		if (destroyed) return;
		showWarning(`That change was not accepted: ${reasons.join(' ')} The canvas was put back.`);

		generation++; // Answers for commands posted before this point are now meaningless.
		suppress++;
		try {
			for (const tool of _editor.toolController.getMatchingTools(SelectionTool)) tool.clearSelection();
			// The undo history refers to changes that no longer exist. Empty it without telling the hub.
			for (let guard = 0; _editor.history.undoStackSize > 0 && guard < 2000; guard++) {
				try {
					_editor.history.undo();
				} catch (e) {
					console.warn('Could not undo while resetting', e);
				}
			}
			// Pushing drops whatever the undo above left on the redo stack; the no-op itself is harmless.
			_editor.history.push(new NoopCommand(), false);
			_editor.history.undo();
			const stale = _editor.image.getAllElements().filter((comp) => !chrome.has(comp));
			_editor.dispatchNoAnnounce(new Erase(stale));
			if (tokens) tokens.placedId = null;
		} finally {
			suppress--;
		}
		// What everyone else has is the hub's log. Replaying it applies commands without announcing them.
		beginCommandSync();
	}

	// --- Toolbar

	/** @type {import('js-draw').SelectionTool | undefined} */
	const selectionTool = _editor.toolController.getMatchingTools(SelectionTool).at(0);
	tokens = isHost ? null : new TokenController(_editor);

	if (!isHost) {
		restrictToolsForPlayer(_editor);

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

	toolbar = makeEdgeToolbar(_editor);
	if (isHost) {
		toolbar.addActionButton({ label: 'End Session', icon: EndIcon }, () => {
			if (window.confirm('End this session for everyone?')) endSession();
		});
		toolbar.addActionButton({ label: 'Save scene', icon: SaveIcon }, () => saveScene(_editor, chrome));
		toolbar.addActionButton({ label: 'Load scene', icon: LoadIcon }, () =>
			loadScene(_editor, {
				isDestroyed: () => destroyed,
				applyPosted: (command) => {
					suppress++;
					try {
						_editor.dispatch(command);
					} finally {
						suppress--;
					}
				}
			})
		);
		toolbar.addDefaultEditorControlWidgets();
		toolbar.addWidgetsForPrimaryTools();
		toolbar.addTaggedActionButton(['settings'], { label: 'settings', icon: GearIcon }, () => {
			showSessionDetails.set(true);
		});
		toolbar.addTaggedActionButton(['players'], { label: 'players', icon: PeopleIcon }, () => {
			showPlayerList.set(true);
		});
		toolbar.addTaggedActionButton(['invite'], { label: 'invite', icon: ShareIcon }, copySessionUrl);
		toolbar.addSpacer();
		toolbar.addActionButton(
			{ label: getLocalizationTable().undo, icon: _editor.icons.makeUndoIcon() },
			() => {
				_editor.history.undo();
			}
		);
	} else {
		toolbar.addActionButton({ label: 'Leave Session', icon: LeaveIcon }, () => {
			if (window.confirm('Are you sure you want to leave?')) leaveSession();
		});
		toolbar.addWidget(
			new SvelteWidget(_editor, 'Player Token', PlayerIcon, 'TokenSelector', TokenSelector, { tokens })
		);
		if (!selectionTool) throw new Error('No selection tool found');
		toolbar.addWidget(
			new SelectionToolWidget(_editor, selectionTool, getLocalizationTable(['en']))
		);
		const primaryPanZoomTool = _editor.toolController
			.getPrimaryTools()
			.find((tool) => tool instanceof PanZoomTool);
		if (!primaryPanZoomTool) throw new Error('No primary pan-zoom tool found');
		toolbar.addWidget(new HandToolWidget(_editor, primaryPanZoomTool, getLocalizationTable(['en'])));
		primaryPanZoomTool.setEnabled(true);
	}
	toolbar.addWidget(new SvelteWidget(_editor, 'Roll Dice', DiceIcon, 'DiceMenu', DiceMenu, {}));

	editor.set(_editor);

	return {
		destroy() {
			if (destroyed) return;
			destroyed = true;
			generation++;
			if (revertTimer) clearTimeout(revertTimer);
			listeners.forEach((listener) => listener.remove());
			grid?.destroy();
			toolbar?.remove(); // unmounts the Svelte widgets with it
			_editor.remove();
			if (get(editor) === _editor) editor.set(null);
		}
	};
}
