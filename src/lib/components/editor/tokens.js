import { Erase, ImageComponent, Mat33, Rect2, SelectionTool, Vec2, uniteCommands } from 'js-draw';
import { get, writable } from 'svelte/store';
import { assetUrl } from '../assets.js';
import { fog, player, players, putPicture } from '../PortalStore.js';
import { hiddenAt } from './fogAt.js';
import { SafeImageComponent, TOKEN_LABEL_PREFIX } from './SafeImageComponent.js';
import { getLocalValue, setLocalValue, showError, showWarning } from '../StoreUtils.js';

/** The longest side, in pixels, of a token image once it is placed. */
export const MAX_TOKEN_SIDE = 256;
/** Where the player's own choice of token image is remembered. */
const TOKEN_STORAGE_KEY = 'dc-portal-token';
/** Refuse files larger than this before even trying to decode them. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Neither side of a token image is made smaller than this, so a very thin source is still usable. */
const MIN_TOKEN_SIDE = 16;
/** A target a finger can press, in pixels on the screen. */
const FINGER = 44;
/** A placed token is at least this many canvas units on its shorter side. */
const MIN_PLACED_SIDE = 24;
/** How long to wait for a token the hub says exists to show up on the canvas (a replay may still be running). */
const TOKEN_WAIT_MS = 2500;
/** How many spots along the top of the board a token placed on joining tries before it stands on another. */
const MAX_SPOTS = 10;
/** Where a token the player places is tried, in steps of a little over its own size from the middle of their view, the nearest first. */
const STEPS = [0, 1, -1, 2, -2, 3, -3];
const SPOTS = STEPS.flatMap((y) => STEPS.map((x) => ({ x: x * 1.15, y: y * 1.15 }))).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));

/**
 * Is `src` something an <img> can load? A page's `player.token.src` is used only when it is.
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
	return isUsableImageSource(profile) ? profile.trim() : assetUrl('/assets/token.svg');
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
			else reject(new Error('That picture is empty.'));
		};
		image.onerror = () => reject(new Error('That picture could not be loaded.'));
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
	if (!context) throw new Error('That picture could not be used.');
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
		/** The file each picture put at this table is, by the picture's data URL: a token's picture is put once, then referred to. @type {Map<string, string>} */
		this.putFiles = new Map();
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
		const deadline = Date.now() + TOKEN_WAIT_MS;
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
	 * The hub asked for this seat's token on the scene the host loaded (M16): placed at the first free spot along the top of the
	 * board's contents, from its left edge, unless the seat has one already. Where fog hides those, it stands in what the host has
	 * revealed, the latest first: a player sees the token they are given.
	 * @param {import('js-draw').Rect2} board - what the board holds, the tokens included
	 */
	async placeOnScene(board) {
		if (this.busy || this.getToken()) return;
		this.busy = true;
		try {
			const comp = await this.#makeComponent();
			if (!comp || this.getToken()) return;
			const others = this.#others();
			const bbox = comp.getBBox();
			const side = Math.max(bbox.width, bbox.height) * this.#scaleOf(comp);
			const ops = get(fog);
			// Everyone at the table is asked at once when a scene comes: each starts from the spot that is their place in the list of players
			const place = Math.max(0, get(players).findIndex((p) => p.id === get(player).id));
			const along = Array.from({ length: MAX_SPOTS }, (_, i) => board.topLeft.plus(Vec2.of(side * (0.5 + ((place + i) % MAX_SPOTS) * 1.25), side / 2)));
			const revealed = ops.filter((op) => op.op === 'erase').reverse().flatMap((op) => op.points.map((/** @type {[number, number]} */ [x, y]) => Vec2.of(x, y)));
			const free = [...along, ...revealed].filter((spot) => !others.some((box) => box.containsPoint(spot)));
			const at = free.find((spot) => !hiddenAt(ops, spot.x, spot.y)) ?? free[0] ?? along[0];
			this.pendingId = comp.getId();
			await this.editor.dispatch(this.#placement(comp, at));
		} finally {
			this.busy = false;
		}
	}

	/** Where the other players' tokens stand: a new one is put beside them. */
	#others() {
		return this.#otherTokens().map((token) => token.getBBox());
	}

	#otherTokens() {
		return get(players).flatMap((p) => {
			const token = typeof p.tokenComponentId === 'string' ? this.editor.image.lookupElement(p.tokenComponentId) : null;
			return token instanceof SafeImageComponent ? [token] : [];
		});
	}

	/** The middle of the player's view, or the spot nearest to it that no other token stands on. @param {SafeImageComponent} comp */
	#freeSpot(comp) {
		const size = comp.getBBox().size.times(this.#scaleOf(comp));
		const middle = this.editor.viewport.visibleRect.center;
		const others = this.#others();
		const spots = SPOTS.map((s) => middle.plus(Vec2.of(s.x * size.x, s.y * size.y)));
		return spots.find((at) => !others.some((box) => box.intersects(Rect2.fromCorners(at.minus(size.times(0.5)), at.plus(size.times(0.5)))))) ?? middle;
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
			showError('Choose a picture smaller than 20 MB.');
			return false;
		}
		let url;
		try {
			url = await downscaleImage(await readAsDataUrl(file));
		} catch (e) {
			showError(e instanceof Error ? e.message : 'That picture could not be used.');
			return false;
		}
		setLocalValue(TOKEN_STORAGE_KEY, url);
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
		const at = replacing ? replacing.getBBox().center : this.#freeSpot(comp);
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
		const placeholder = assetUrl('/assets/token.svg');
		let url;
		try {
			url = await downscaleImage(wanted);
		} catch (e) {
			console.warn('Token image failed to load, using the placeholder', wanted.slice(0, 80), e);
			if (wanted === placeholder) {
				showError('Your token’s picture could not be loaded.');
				return null;
			}
			try {
				url = await downscaleImage(placeholder);
			} catch {
				showError('Your token’s picture could not be loaded.');
				return null;
			}
			showWarning('Your token’s picture could not be loaded, so it has the plain one.');
		}
		// A picture on the board is a file of the table, put first and then named by its id (`file:<id>`), never carried in the command.
		let file = this.putFiles.get(url);
		if (!file) {
			const put = await putPicture(await (await fetch(url)).blob());
			if (!put.ok) {
				showError(put.error);
				return null;
			}
			file = put.file;
			this.putFiles.set(url, file);
		}
		const image = new Image();
		image.src = url;
		image.alt = `${TOKEN_LABEL_PREFIX}${get(player)?.name ?? ''}`.slice(0, 80);
		return new SafeImageComponent({ ...(await ImageComponent.fromImage(image, Mat33.identity)).image, base64Url: `file:${file}` });
	}

	/**
	 * How much a token is scaled when placed: as large as the others on the board, whatever the zoom each player sees it at; the
	 * first one a tenth of the view's shorter side, and no smaller than a finger. Never under MIN_PLACED_SIDE.
	 * @param {SafeImageComponent} comp
	 */
	#scaleOf(comp) {
		const bbox = comp.getPictureBBox();
		const visible = this.editor.viewport.visibleRect;
		const others = this.#otherTokens().map((token) => Math.max(token.getPictureBBox().width, token.getPictureBBox().height));
		const wanted = others.length ? Math.min(...others) : Math.max(Math.min(visible.width, visible.height) / 10, FINGER / this.editor.viewport.getScaleFactor());
		const longest = Math.max(bbox.width, bbox.height);
		const shortest = Math.max(1, Math.min(bbox.width, bbox.height));
		const scale = wanted > 0 && longest > 0 ? wanted / longest : 1;
		return Math.max(scale, MIN_PLACED_SIDE / shortest);
	}

	/**
	 * Add the component, then move and scale it so it sits at `at` at a modest size. This is the "union of add-element then transform-element" shape the hub accepts.
	 * @param {SafeImageComponent} comp
	 * @param {import('js-draw').Vec2} at
	 */
	#placement(comp, at) {
		const bbox = comp.getBBox();
		const scale = this.#scaleOf(comp);
		const transform = Mat33.translation(at.minus(bbox.center)).rightMul(
			Mat33.scaling2D(scale, bbox.center)
		);
		return uniteCommands([this.editor.image.addElement(comp), comp.transformBy(transform)], {
			description: 'Player token added'
		});
	}
}
