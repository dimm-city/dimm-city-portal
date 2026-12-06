import {
	BackgroundComponent,
	BackgroundComponentBackgroundType,
	Color4,
	EditorEventType
} from 'js-draw';

export class GridComponent extends BackgroundComponent {
	/**
     * @param {import("js-draw").Editor} _editor
     */
	constructor(_editor) {
		super(BackgroundComponentBackgroundType.Grid, Color4.ofRGBA(0, 0, 0, 0));
		this._editor = _editor;
		/** @type {{ remove: () => void }[]} */
		this._listeners = [];

		this._listeners.push(this._editor.notifier.on(EditorEventType.CommandDone, (evt) => {
			// @ts-ignore
			if (this._editor && evt.command.component != this) {
				this.bringGridToFront();
			}
		}));

		// Event listener for when a command is undone
		this._listeners.push(this._editor.notifier.on(EditorEventType.CommandUndone, (evt) => {
			// @ts-ignore
			if (this._editor && evt.command.component != this) {
				this.bringGridToFront();
			}
		}));

		this._listeners.push(this._editor.notifier.on(EditorEventType.SelectionUpdated, () => {
			this.bringGridToFront();
		}));
	}

	/** Stop reacting to the editor. Call when the editor is taken down. */
	destroy() {
		this._listeners.forEach((listener) => listener.remove());
		this._listeners = [];
		this._editor = null;
	}

	// Add copies of the component to the foreground layer, rather
	// than the background layer.
	isBackground() {
		return false;
	}

	bringGridToFront() {
		const indexes = this._editor?.image.getAllElements().flatMap((e) => e?.getZIndex()) ?? [];
		const highestZ = Math.max(...indexes);
		this._editor?.dispatchNoAnnounce(this.setZIndex(highestZ + 100));
	}
	// NOTE: If using collaborative editing, also override `serialize`
	// and register a deserialization callback with `registerComponent`.
}
