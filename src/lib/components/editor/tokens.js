import { Erase, ImageComponent, Mat33, SelectionTool, uniteCommands } from 'js-draw';
import { get, writable } from 'svelte/store';
import { player } from '../PortalStore.js';
import { getLocalValue, setLocalValue, showError, showWarning } from '../StoreUtils.js';

/** The longest side, in pixels, of a token image once it is placed. */
export const MAX_TOKEN_SIDE = 256;
/** Where the player's own choice of token image is remembered. */
const TOKEN_STORAGE_KEY = 'dc-portal-token';
const FALLBACK_TOKEN_SRC = '/assets/missing-image.png';
/** Refuse files larger than this before even trying to decode them. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Neither side of a token image is made smaller than this, so a very thin source is still usable. */
const MIN_TOKEN_SIDE = 16;
/** A placed token is at least this many canvas units on its shorter side. */
const MIN_PLACED_SIDE = 24;
/**
 * A token the hub says exists but that is not on the canvas is waited for (the replay may still be running),
 * but only while the editor is this young: later it was most likely deleted, and the hub decides.
 */
const REPLAY_WINDOW_MS = 8000;
const TOKEN_WAIT_MS = 2500;
/** Marks an image component as a player's token. It travels in the image's label, which every client keeps. */
export const TOKEN_LABEL_PREFIX = 'Token: ';

/**
 * Is `src` something an <img> can load? The default `player.token.src` is a CSS class
 * (`bi bi-person`), which is not.
 * @param {unknown} src
 * @returns {src is string}
 */
export function isUsableImageSource(src) {
	return typeof src === 'string' && /^(data:image\/|https?:\/\/|blob:|\/(?!\/)|\.\.?\/)/.test(src.trim());
}

/** The image the player chose themselves, if any. @returns {string | null} */
function getChosenImage() {
	try {
		const value = getLocalValue(TOKEN_STORAGE_KEY);
		return typeof value === 'string' && value.startsWith('data:image/') ? value : null;
	} catch {
		return null;
	}
}

/** The image a token should be made from: the player's choice, else their profile, else a placeholder. */
export function getTokenSource() {
	const chosen = getChosenImage();
	if (chosen) return chosen;
	const profile = get(player)?.token?.src;
	return isUsableImageSource(profile) ? profile.trim() : FALLBACK_TOKEN_SRC;
}

/**
 * @param {string} src
 * @returns {Promise<HTMLImageElement>}
 */
function loadImage(src) {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.crossOrigin = 'anonymous'; // Keeps the canvas untainted so it can be read back.
		image.onload = () => {
			if (image.naturalWidth > 0 && image.naturalHeight > 0) resolve(image);
			else reject(new Error('The image has no size.'));
		};
		image.onerror = () => reject(new Error('The image could not be loaded.'));
		image.src = src;
	});
}

/**
 * Redraw an image so that its longest side is at most `MAX_TOKEN_SIDE`.
 * @param {string} src
 * @returns {Promise<string>} A `data:image/` URL.
 */
export async function downscaleImage(src) {
	const image = await loadImage(src);
	const scale = Math.min(1, MAX_TOKEN_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(MIN_TOKEN_SIDE, Math.round(image.naturalWidth * scale));
	canvas.height = Math.max(MIN_TOKEN_SIDE, Math.round(image.naturalHeight * scale));
	const context = canvas.getContext('2d');
	if (!context) throw new Error('Could not prepare the image.');
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	return canvas.toDataURL('image/png');
}

/**
 * @param {File} file
 * @returns {Promise<string>}
 */
function readAsDataUrl(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(new Error('The file could not be read.'));
		reader.readAsDataURL(file);
	});
}

/**
 * Ask the user for a file. Resolves `null` if they cancel.
 * @param {string} accept
 * @returns {Promise<File | null>}
 */
export function pickFile(accept) {
	return new Promise((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = accept;
		input.style.display = 'none';
		document.body.appendChild(input);
		const done = (/** @type {File | null} */ file) => {
			input.remove();
			resolve(file);
		};
		input.addEventListener('change', () => done(input.files?.[0] ?? null));
		input.addEventListener('cancel', () => done(null));
		input.click();
	});
}

/**
 * Places, finds and replaces the local player's token on one editor instance.
 */
export class TokenController {
	/**
	 * @param {import('js-draw').Editor} editor
	 */
	constructor(editor) {
		this.editor = editor;
		/** The image shown on the token button. */
		this.preview = writable(getTokenSource());
		/** @type {string | null} A token placed here whose acknowledgement has not come back yet. */
		this.pendingId = null;
		this.busy = false;
		this.selectWhenPosted = false;
		this.createdAt = Date.now();
	}

	/**
	 * The player's token if it is on the canvas. The id is the hub's (join payload and acks);
	 * `pendingId` only covers the moment between placing and the hub's answer.
	 */
	getToken() {
		for (const id of [get(player)?.tokenComponentId, this.pendingId]) {
			if (typeof id !== 'string') continue;
			const found = this.editor.image.lookupElement(id);
			if (found) return found;
		}
		return null;
	}

	/**
	 * Called once the hub has answered everything this editor posted. The player store already holds the
	 * hub's token id by now, so whatever token that is gets selected.
	 */
	posted() {
		this.pendingId = null;
		if (!this.selectWhenPosted) return;
		this.selectWhenPosted = false;
		const token = this.getToken();
		if (token) this.select(token);
	}

	/** Select the token with the selection tool. @param {import('js-draw').AbstractComponent} token */
	select(token) {
		const tool = this.editor.toolController.getMatchingTools(SelectionTool).at(0);
		if (!tool) return;
		tool.setEnabled(true);
		tool.setSelection([token]);
	}

	/**
	 * The player's token, waiting briefly if the hub says they have one that has not been replayed onto
	 * the canvas yet. Resolves null when there is none (or it never shows up: then the hub decides).
	 */
	async #findToken() {
		const deadline = Math.min(Date.now() + TOKEN_WAIT_MS, this.createdAt + REPLAY_WINDOW_MS);
		for (;;) {
			const found = this.getToken();
			if (found) return found;
			if (typeof get(player)?.tokenComponentId !== 'string' || Date.now() > deadline) return null;
			await new Promise((resolve) => setTimeout(resolve, 150));
		}
	}

	/** Button behaviour: select the token if there is one, else place a new one. */
	async placeOrSelect() {
		if (this.busy) return;
		this.busy = true;
		try {
			const existing = await this.#findToken();
			if (existing) this.select(existing);
			else await this.#place();
		} finally {
			this.busy = false;
		}
	}

	/**
	 * Let the player pick an image file, remember it, and use it for the token.
	 * @returns {Promise<boolean>} True when a new image is now in use.
	 */
	async chooseImage() {
		const file = await pickFile('image/*');
		if (!file) return false;
		if (this.busy) return false;
		if (!file.type.startsWith('image/') || file.size > MAX_FILE_BYTES) {
			showError('Choose an image file smaller than 20 MB.');
			return false;
		}
		let url;
		try {
			url = await downscaleImage(await readAsDataUrl(file));
		} catch (e) {
			showError(e instanceof Error ? e.message : 'That image could not be used.');
			return false;
		}
		try {
			setLocalValue(TOKEN_STORAGE_KEY, url);
		} catch {
			showWarning('This browser would not remember the image, but it is used for now.');
		}
		this.preview.set(url);
		this.busy = true;
		try {
			await this.#place(await this.#findToken());
		} finally {
			this.busy = false;
		}
		return true;
	}

	/**
	 * @param {import('js-draw').AbstractComponent | null} [replacing] - A token to take the place of.
	 */
	async #place(replacing = null) {
		const comp = await this.#makeComponent();
		if (!comp) return;
		const at = replacing ? replacing.getBBox().center : undefined;
		const commands = [];
		if (replacing) commands.push(new Erase([replacing]));
		commands.push(this.#placement(comp, at));
		this.pendingId = comp.getId();
		this.selectWhenPosted = true;
		await this.editor.dispatch(
			commands.length === 1 ? commands[0] : uniteCommands(commands, { description: 'Token changed' })
		);
		this.select(comp);
	}

	async #makeComponent() {
		const wanted = getTokenSource();
		let url;
		try {
			url = await downscaleImage(wanted);
		} catch (e) {
			console.warn('Token image failed to load, using the placeholder', wanted.slice(0, 80), e);
			if (wanted === FALLBACK_TOKEN_SRC) {
				showError('The token image could not be loaded.');
				return null;
			}
			try {
				url = await downscaleImage(FALLBACK_TOKEN_SRC);
			} catch {
				showError('The token image could not be loaded.');
				return null;
			}
			showWarning('Your token image could not be loaded; using a placeholder.');
		}
		const image = new Image();
		image.src = url;
		image.alt = `${TOKEN_LABEL_PREFIX}${get(player)?.name ?? ''}`.slice(0, 80);
		return ImageComponent.fromImage(image, Mat33.identity);
	}

	/**
	 * Add the component, then move and scale it so it sits at `at` (default: the middle of the view)
	 * at a modest size. This is the "union of add-element then transform-element" shape the hub accepts.
	 * @param {ImageComponent} comp
	 * @param {import('js-draw').Vec2} [at]
	 */
	#placement(comp, at) {
		const bbox = comp.getBBox();
		const visible = this.editor.viewport.visibleRect;
		const wanted = Math.min(visible.width, visible.height) / 6;
		const longest = Math.max(bbox.width, bbox.height);
		const shortest = Math.max(1, Math.min(bbox.width, bbox.height));
		let scale = wanted > 0 && longest > 0 ? wanted / longest : 1;
		scale = Math.max(scale, MIN_PLACED_SIDE / shortest);
		const target = at ?? visible.center;
		const transform = Mat33.translation(target.minus(bbox.center)).rightMul(
			Mat33.scaling2D(scale, bbox.center)
		);
		return uniteCommands([this.editor.image.addElement(comp), comp.transformBy(transform)], {
			description: 'Player token added'
		});
	}
}
