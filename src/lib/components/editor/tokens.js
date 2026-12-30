import { Erase, ImageComponent, Mat33, SelectionTool, Vec2, uniteCommands } from 'js-draw';
import { get, writable } from 'svelte/store';
import { fog, ownZ, player, players, putPicture } from '../PortalStore.js';
import { hiddenAt } from './fogAt.js';
import { mapOf, putDown, tokensOf } from './layers.js';
import { SafeImageComponent, TOKEN_LABEL_PREFIX, tokenName } from './SafeImageComponent.js';
import { squareSide, toSquares } from './squares.js';
import { getLocalValue, setLocalValue, showError, showWarning } from '../StoreUtils.js';
import { pickFile } from '../pickFile.js';
import { colourOf, HOST_COLOUR, initials, inkOn } from '../seats.js';

/** The longest side, in pixels, of a token image once it is placed. */
const MAX_TOKEN_SIDE = 256;
/** Where the player's own choice of token image is remembered. */
const TOKEN_STORAGE_KEY = 'dc-portal-token';
/** Refuse files larger than this before even trying to decode them. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** How much of what a tall picture has too much of is cut off over its face. */
const FACE = 0.1;
/** Neither side of a token image is made smaller than this, so a very thin source is still usable. */
const MIN_TOKEN_SIDE = 16;
/** A target a finger can press, in pixels on the screen. */
const FINGER = 44;
/** A placed token is at least this many canvas units on its shorter side. */
const MIN_PLACED_SIDE = 24;
/** How long to wait for a token the hub says exists to show up on the canvas (a replay may still be running). */
const TOKEN_WAIT_MS = 2500;
/** How many spots at the top of the board a token placed on joining tries before it stands on another, and how many are in a row on a board with no edge. */
const MAX_SPOTS = 40;
const ROW = 10;
/** On a map whose squares are not set, so many of the first token go along its shorter side. */
const ALONG = 16;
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

/**
 * The round every token is: `fill` draws what is in it, and a white ring stands round it.
 * @param {(draw: CanvasRenderingContext2D) => void} fill @returns {CanvasRenderingContext2D}
 */
function round(fill) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = MAX_TOKEN_SIDE;
	const draw = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
	const middle = MAX_TOKEN_SIDE / 2;
	draw.save();
	draw.beginPath();
	draw.arc(middle, middle, middle - 10, 0, 2 * Math.PI);
	draw.clip();
	fill(draw);
	draw.restore();
	draw.beginPath();
	draw.arc(middle, middle, middle - 10, 0, 2 * Math.PI);
	draw.lineWidth = 14;
	draw.strokeStyle = '#ffffff';
	draw.stroke();
	return draw;
}

/**
 * A token for somebody with no picture: a disc in a colour, with the first letters of a name.
 * @param {string} name @param {string} colour @returns {Promise<string>} its data URL
 */
async function plainToken(name, colour) {
	const draw = round((disc) => {
		disc.fillStyle = colour;
		disc.fillRect(0, 0, MAX_TOKEN_SIDE, MAX_TOKEN_SIDE);
	});
	const middle = MAX_TOKEN_SIDE / 2;
	const letters = initials(name);
	draw.fillStyle = inkOn(colour);
	draw.font = `bold ${letters.length > 1 ? 100 : 130}px ${getComputedStyle(document.querySelector('.portal-container') ?? document.body).fontFamily}`;
	// A canvas draws in another face while a font has yet to load; where it cannot be had the letters keep that other face
	await document.fonts.load(draw.font).catch(() => {});
	draw.textAlign = 'center';
	draw.textBaseline = 'middle';
	draw.fillText(letters, middle, middle + 8);
	return draw.canvas.toDataURL('image/png');
}

/** This player's token with no picture. */
const ownPlainToken = () => plainToken(get(player)?.name ?? '', colourOf(get(players), get(player)?.id));

/** The image a token should be made from: the player's choice, else their profile, else a plain one. */
async function tokenSource() {
	const chosen = getChosenImage();
	if (chosen) return chosen;
	const profile = get(player)?.token?.src;
	return isUsableImageSource(profile) ? profile.trim() : ownPlainToken();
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
 * Make a token's picture of an image: in the round of a plain one, with its ring; of a tall one what is near its top, where a face is. One that is
 * cut out already, with see-through corners, keeps its shape, and is made small enough: so does one this made.
 * @param {string} src
 * @returns {Promise<string>} A `data:image/` URL.
 */
async function tokenPicture(src) {
	const image = await loadImage(src);
	const [wide, high] = [image.naturalWidth, image.naturalHeight];
	const scale = Math.min(1, MAX_TOKEN_SIDE / Math.max(wide, high));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(MIN_TOKEN_SIDE, Math.round(wide * scale));
	canvas.height = Math.max(MIN_TOKEN_SIDE, Math.round(high * scale));
	const context = canvas.getContext('2d');
	if (!context) throw new Error('That picture could not be used.');
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	const [right, bottom] = [canvas.width - 1, canvas.height - 1];
	const seeThrough = [[0, 0], [right, 0], [0, bottom], [right, bottom]].filter(([x, y]) => context.getImageData(x, y, 1, 1).data[3] < 128);
	// A figure cut out of its picture often stands on the lower edge
	if (seeThrough.length > 1) return canvas.toDataURL('image/png');
	const side = Math.min(wide, high);
	return round((disc) => disc.drawImage(image, (wide - side) / 2, (high - side) * FACE, side, side, 0, 0, MAX_TOKEN_SIDE, MAX_TOKEN_SIDE)).canvas.toDataURL('image/png');
}

/** The picture of this player's token, as it is on the board: the plain one where theirs cannot be had. @returns {Promise<{ url: string, failed?: boolean }>} */
async function ownPicture() {
	try {
		return { url: await tokenPicture(await tokenSource()) };
	} catch (e) {
		console.warn('Token image failed to load, using the plain one', e);
		return { url: await ownPlainToken(), failed: true };
	}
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

/** What is said of a file that cannot be drawn. */
export const NO_PICTURE = 'That picture could not be used. Choose a PNG, JPEG, WebP or GIF.';

/**
 * Let somebody pick a picture for a token.
 * @returns {Promise<string>} its address, made small enough; '' when none was picked, or it is no picture, which is said
 */
async function pickTokenPicture() {
	const file = await pickFile('image/*');
	if (!file) return '';
	if (file.size > MAX_FILE_BYTES) {
		showError('Choose a picture smaller than 20 MB.');
		return '';
	}
	try {
		return await tokenPicture(await readAsDataUrl(file));
	} catch {
		showError(NO_PICTURE);
		return '';
	}
}

/**
 * A token of a picture. A picture on the board is a file of the table, put first and then named by its id (`file:<id>`), never carried
 * in the command. Null when it could not be put, which is said.
 * @param {string} url @param {string} name @param {string} [plain] - the colour of a plain one
 */
async function tokenOf(url, name, plain) {
	const put = await putPicture(await (await fetch(url)).blob(), true);
	if (!put.ok) {
		showError(put.error);
		return null;
	}
	const image = new Image();
	image.src = url;
	image.alt = `${TOKEN_LABEL_PREFIX}${name}`.slice(0, 80);
	return new SafeImageComponent({ ...(await ImageComponent.fromImage(image, Mat33.identity)).image, base64Url: `file:${put.file}` }, null, plain);
}

/** The tokens on a board, whoever's they are. @param {import('js-draw').Editor} editor */
const tokensOn = (editor) => /** @type {SafeImageComponent[]} */ (tokensOf(editor.image.getAllComponents()));

/** The map of the scene, if it has one. @param {import('js-draw').Editor} editor */
const mapOn = (editor) => mapOf(editor.image.getAllComponents());

/**
 * How much a token is scaled when placed: to a square of the map; where the map has none, as large as the others on the board,
 * whatever the zoom each person sees it at. The first one goes by the map, else by the view: a tenth of its shorter side, no smaller than a
 * finger. Never under MIN_PLACED_SIDE there.
 * @param {import('js-draw').Editor} editor @param {SafeImageComponent} comp
 */
function scaleOf(editor, comp) {
	const bbox = comp.getPictureBBox();
	const map = mapOn(editor);
	const square = squareSide(map);
	if (square) return square / Math.max(bbox.width, bbox.height);
	const visible = editor.viewport.visibleRect;
	const others = tokensOn(editor).map((token) => Math.max(token.getPictureBBox().width, token.getPictureBBox().height));
	const first = map ? map.getBBox().minDimension / ALONG : Math.max(Math.min(visible.width, visible.height) / 10, FINGER / editor.viewport.getScaleFactor());
	const wanted = others.length ? Math.min(...others) : first;
	const longest = Math.max(bbox.width, bbox.height);
	const shortest = Math.max(1, Math.min(bbox.width, bbox.height));
	const scale = wanted > 0 && longest > 0 ? wanted / longest : 1;
	return Math.max(scale, MIN_PLACED_SIDE / shortest);
}

/**
 * Where a token's middle goes: `around`, or the spot nearest to it that no other token stands on, with its name, and that nothing covers on this screen,
 * unless there is none.
 * @param {import('js-draw').Editor} editor @param {import('./view.js').View} view @param {SafeImageComponent} comp @param {number} [scale] - what it is placed at @param {import('js-draw').Point2} [around] - the middle of the view, unless given
 */
function freeSpot(editor, view, comp, scale = scaleOf(editor, comp), around = view.middle()) {
	const others = tokensOn(editor).map((token) => token.getRoom());
	const { middle } = comp.getReach();
	const at = Mat33.translation(around.minus(middle)).rightMul(Mat33.scaling2D(scale, middle));
	const { w, h } = comp.getRoom(at);
	const spots = SPOTS.map((s) => {
		const there = toSquares(mapOn(editor), comp, Mat33.translation(Vec2.of(s.x * w, s.y * h)).rightMul(at));
		return { at: there.transformVec2(middle), room: comp.getRoom(there) };
	}).filter(({ room }) => !others.some((box) => box.intersects(room)));
	return (spots.find(({ room }) => view.clear(room)) ?? spots[0])?.at ?? around;
}

/**
 * Add the component, then move its picture's middle to `at`, on the map's squares where it has them, and scale it. This is the "union of add-element then
 * transform-element" shape the hub accepts.
 * @param {import('js-draw').Editor} editor @param {SafeImageComponent} comp @param {import('js-draw').Vec2} at @param {number} [scale]
 */
function placement(editor, comp, at, scale = scaleOf(editor, comp)) {
	const { middle } = comp.getReach();
	const there = Mat33.translation(at.minus(middle)).rightMul(Mat33.scaling2D(scale, middle));
	return uniteCommands([editor.image.addElement(comp), comp.transformBy(toSquares(mapOn(editor), comp, there))], { description: 'Token added' });
}

/** Select things with the selection tool. @param {import('js-draw').Editor} editor @param {import('js-draw').AbstractComponent[]} things */
export function select(editor, things) {
	const tool = editor.toolController.getMatchingTools(SelectionTool).at(0);
	if (!tool) return;
	tool.setEnabled(true);
	tool.setSelection(things);
}

/** Goblin, of Goblin 2. @param {string} name */
const unnumbered = (name) => name.trim().replace(/ \d+$/, '');

/** A name nothing else has: a second Goblin is Goblin 2. @param {string} name @param {Set<string>} taken */
export function numbered(name, taken) {
	const base = unnumbered(name);
	let free = name;
	for (let n = 2; taken.has(free); n++) free = `${base} ${n}`;
	taken.add(free);
	return free;
}

/** The host's tokens on one editor instance: a monster, a guard, a cart. The host puts as many as they like, each with a name. */
export class HostTokens {
	/** The picture the next one is made from; '' for a plain one. */
	picture = writable('');
	/** The pictures of those that were put on the board, by their names without a number. @type {Map<string, string>} */
	#known = new Map();
	/** The one that came with the name typed for the next. */
	#came = '';

	/** @param {import('js-draw').Editor} editor @param {import('./view.js').View} view */
	constructor(editor, view) {
		this.editor = editor;
		this.view = view;
	}

	/** Let the host pick the picture. */
	async choosePicture() {
		const url = await pickTokenPicture();
		if (url) this.picture.set(url);
	}

	/** Another Goblin has the picture of the last one, unless the host picks its own: it is shown as the name is typed. @param {string} typed */
	named(typed) {
		if (get(this.picture) !== this.#came) return;
		this.#came = this.#known.get(unnumbered(typed)) ?? '';
		this.picture.set(this.#came);
	}

	/** Put one in the view, over a free spot, selected. @param {string} typed @returns {Promise<boolean>} */
	async add(typed) {
		const name = numbered(typed.trim() || 'Token', new Set(tokensOn(this.editor).map(tokenName)));
		const picture = get(this.picture);
		const comp = await (picture ? tokenOf(picture, name) : tokenOf(await plainToken(name, HOST_COLOUR), name, HOST_COLOUR));
		if (!comp) return false;
		ownZ();
		await this.editor.dispatch(placement(this.editor, comp, freeSpot(this.editor, this.view, comp)));
		select(this.editor, [comp]);
		// The next is plain again, but for one of the same name
		this.#known.set(unnumbered(name), picture);
		this.#came = '';
		this.picture.set('');
		return true;
	}

	/** Copies of tokens, each with a name of its own, on the free spot nearest to `by` from its own. @param {SafeImageComponent[]} tokens @param {import('js-draw').Vec2} [by] */
	copies(tokens, by = Vec2.zero) {
		const taken = new Set(tokensOn(this.editor).map(tokenName));
		return tokens.map((token) => {
			const copy = new SafeImageComponent({ ...token.image, label: `${TOKEN_LABEL_PREFIX}${numbered(tokenName(token), taken)}` }, null, token.plain);
			ownZ();
			return { copy, command: placement(this.editor, copy, freeSpot(this.editor, this.view, copy, 1, token.getReach().middle.plus(by)), 1) };
		});
	}

	/** Give a token another name, in its place. @param {SafeImageComponent} token @param {string} name */
	async rename(token, name) {
		// The letters on a plain one are those of its name. Where their picture cannot be put, which is said, it keeps the old ones
		const lettered = token.plain ? await tokenOf(await plainToken(name, token.plain), name) : null;
		await this.#instead(token, name, lettered ?? token, token.plain, 'Token renamed');
	}

	/** Give a token another picture, which the host picks; the next of its name has it too. @param {SafeImageComponent} token */
	async changePicture(token) {
		const name = tokenName(token);
		const url = await pickTokenPicture();
		const made = url && (await tokenOf(url, name));
		if (!made) return;
		this.#known.set(unnumbered(name), url);
		await this.#instead(token, name, made, null, 'Token picture');
	}

	/** Put a token with this name and the picture of `like` in the place of one. @param {SafeImageComponent} token @param {string} name @param {SafeImageComponent} like @param {string | null | undefined} plain @param {string} description */
	async #instead(token, name, like, plain, description) {
		if (like !== token) await putDown(this.editor);
		// Meanwhile it was taken off the board, or renamed again
		if (this.editor.image.lookupElement(token.getId()) !== token) return;
		const { image, base64Url } = like.image;
		const comp = new SafeImageComponent({ ...token.image, image, base64Url, label: `${TOKEN_LABEL_PREFIX}${name.trim()}`.slice(0, 80) }, null, plain);
		const held = this.editor.toolController.getMatchingTools(SelectionTool).at(0)?.getSelectedObjects().includes(token);
		this.editor.dispatch(uniteCommands([new Erase([token]), this.editor.image.addElement(comp), comp.setZIndex(token.getZIndex())], { description }));
		// At once, so that the options under the bar stay the token's
		if (held) select(this.editor, [comp]);
	}
}

/**
 * Places, finds and replaces the local player's token on one editor instance.
 */
export class TokenController {
	/** @param {import('js-draw').Editor} editor @param {import('./view.js').View} view */
	constructor(editor, view) {
		this.editor = editor;
		this.view = view;
		/** The image shown on the token button. */
		this.preview = writable('');
		ownPicture().then(({ url }) => this.preview.set(url));
		/** The player picked it themselves. */
		this.chosen = writable(!!getChosenImage());
		/** How far back an undo goes: a player takes back a move, never the token itself. */
		this.placedAt = 0;
		/** @type {string | null} A token placed here whose acknowledgement has not come back yet. */
		this.pendingId = null;
		this.busy = false;
		this.selectWhenPosted = false;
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
		if (token) select(this.editor, [token]);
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
			if (existing) {
				this.view.bring(/** @type {SafeImageComponent} */ (existing));
				select(this.editor, [existing]);
			} else await this.#place();
		} finally {
			this.busy = false;
		}
	}

	/**
	 * The hub asked for this seat's token on the scene the host loaded (M16): placed at the first free spot of the rows from the board's
	 * upper left, which end where the map does, unless the seat has one already. Where fog hides those, it stands in what the host has
	 * revealed, the latest first: a player sees the token they are given.
	 * @param {import('js-draw').Rect2} board - the map's squares; what the board holds where it has no map
	 */
	async placeOnScene(board) {
		if (this.busy || this.getToken()) return;
		this.busy = true;
		try {
			const comp = await this.#makeComponent();
			if (!comp || this.getToken()) return;
			const side = comp.getPictureBBox().maxDimension * scaleOf(this.editor, comp);
			const others = tokensOn(this.editor).map((token) => token.getPictureBBox().grownBy(side / 2));
			// Room for a name beside each and under it
			const [row, rows] = mapOn(this.editor) ? [(board.w / side + 1) / 3, board.h / side / 2].map((n) => Math.max(1, Math.floor(n))) : [ROW, MAX_SPOTS / ROW];
			const spots = Math.min(MAX_SPOTS, row * rows);
			const ops = get(fog);
			// Everyone at the table is asked at once when a scene comes: each starts from the spot that is their place in the list of players
			const place = Math.max(0, get(players).findIndex((p) => p.id === get(player).id));
			const along = Array.from({ length: spots }, (_, i) => (place + i) % spots).map((spot) => board.topLeft.plus(Vec2.of(1.5 + (spot % row) * 3, 0.5 + Math.floor(spot / row) * 2).times(side)));
			const revealed = ops.filter((op) => op.op === 'erase').reverse().flatMap((op) => op.points.map((/** @type {[number, number]} */ [x, y]) => Vec2.of(x, y)));
			const free = [...along, ...revealed].filter((spot) => !others.some((box) => box.containsPoint(spot)));
			const at = free.find((spot) => !hiddenAt(ops, spot.x, spot.y)) ?? free[0] ?? along[0];
			this.pendingId = comp.getId();
			await this.editor.dispatch(placement(this.editor, comp, at));
			this.placedAt = this.editor.history.undoStackSize;
		} finally {
			this.busy = false;
		}
	}

	/**
	 * Let the player pick an image file, remember it, and use it for the token.
	 * @returns {Promise<boolean>} True when a new image is now in use.
	 */
	async chooseImage() {
		const url = await pickTokenPicture();
		if (!url || this.busy) return false;
		await this.#use(url);
		return true;
	}

	/** Back to the token the player had without a picture of their own. */
	removeImage = () => this.#use('');

	/** @param {string} url - '' for none */
	async #use(url) {
		if (this.busy) return;
		setLocalValue(TOKEN_STORAGE_KEY, url);
		this.chosen.set(!!url);
		this.preview.set((await ownPicture()).url);
		this.busy = true;
		try {
			await this.#place(await this.#findToken());
		} finally {
			this.busy = false;
		}
	}

	/**
	 * @param {import('js-draw').AbstractComponent | null} [replacing] - A token to take the place of.
	 */
	async #place(replacing = null) {
		const comp = await this.#makeComponent();
		if (!comp) return;
		const at = replacing ? /** @type {SafeImageComponent} */ (replacing).getReach().middle : freeSpot(this.editor, this.view, comp);
		const commands = [];
		if (replacing) commands.push(new Erase([replacing]));
		commands.push(placement(this.editor, comp, at));
		this.pendingId = comp.getId();
		this.selectWhenPosted = true;
		await this.editor.dispatch(
			commands.length === 1 ? commands[0] : uniteCommands(commands, { description: 'Token changed' })
		);
		if (!replacing) this.placedAt = this.editor.history.undoStackSize;
		select(this.editor, [comp]);
	}

	async #makeComponent() {
		const { url, failed } = await ownPicture();
		if (failed) showWarning('Your token’s picture could not be loaded, so it has the plain one.');
		return tokenOf(url, get(player)?.name ?? '');
	}
}
