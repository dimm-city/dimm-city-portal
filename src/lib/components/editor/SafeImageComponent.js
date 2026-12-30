import { AbstractComponent, Color4, ImageComponent, Mat33, Path, Rect2, SVGRenderer, SelectionTool, TextComponent, Vec2, pathToRenderable } from 'js-draw';
import { get } from 'svelte/store';
import { host, pictureAccess, pictureUrl, player, players } from '../PortalStore.js';
import { drawSquares } from './Grid.js';
import { drawAsGiven } from './ink.js';

/** An empty picture, what a `file:` picture is until the hub has sent the file (and what keeps the browser from asking for `file:`). */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const FILE_SRC = /^file:([A-Za-z0-9_-]{1,128})$/;
/** What the editor in use does to draw again once a picture has arrived. */
let redraw = () => {};
/** The pictures of the editor in use that the hub did not send, by file: asked for again when what the seat may read may have changed. @type {Map<string, Set<HTMLImageElement>>} */
const unread = new Map();
pictureAccess.subscribe(() => {
	for (const [file, images] of unread) {
		unread.delete(file);
		for (const image of images) show(file, image);
	}
});
/** @param {() => void} again @returns {() => void} Stops it, and forgets the pictures it was waiting for. */
export function onPictureLoaded(again) {
	redraw = again;
	unread.clear();
	return () => {
		if (redraw !== again) return;
		redraw = () => {};
		unread.clear();
	};
}

/** Marks a picture as a token (tokens.js), a player's or one the host put there. It travels in the picture's label, which every client
 * keeps, with the token's name; such a picture keeps room under it for that. */
export const TOKEN_LABEL_PREFIX = 'Token: ';
/** @param {any} comp @returns {string} */
const labelOf = (comp) => (comp instanceof SafeImageComponent && comp.image.label) || '';
/** @param {import('js-draw').AbstractComponent} comp @returns {comp is SafeImageComponent} */
export const isToken = (comp) => labelOf(comp).startsWith(TOKEN_LABEL_PREFIX);
/**
 * What a picture that is its scene's map says of it: how many squares it is across, null when that was not said, whether the board
 * draws their lines (a map often has its own), and, on a map with a border, the part of it the squares are in: a box [x, y, width,
 * height] in widths of the picture. It is part of the picture, so it is shared, undone, saved and moved with it.
 * @typedef {{ across: number | null, lines: boolean, part?: number[] }} MapSquares
 */
export const MAX_ACROSS = 500;
/** @param {any} map @returns {MapSquares | null} */
const mapSquares = (map) => {
	if (map === null || typeof map !== 'object') return null;
	const { across, lines, part } = map;
	const boxed = Array.isArray(part) && part.length === 4 && part.every(Number.isFinite) && part[2] > 0 && part[3] > 0;
	return { across: across >= 1 && across <= MAX_ACROSS ? Number(across) : null, lines: lines === true, ...(boxed ? { part } : {}) };
};
/** @param {any} comp @returns {comp is SafeImageComponent & { map: MapSquares }} */
export const isMap = (comp) => comp instanceof SafeImageComponent && comp.map !== null;
/** How high the letters of a token's name are, as a part of the token's longer side, and what they are at the least on anybody's screen, in pixels. */
const LETTERS = 0.34;
const LEAST = 12;
/** In heights of the letters: the plate behind a name, how far it stands out beside them, how wide a name may be before it is cut
 * (two and a half times its token) and what is left of it at the least where the name beside it has the room. */
const PLATE = 1.25;
const BESIDE = 0.125;
const WIDEST = 7.5;
const SHORTEST = 2.6;
/** The element whose styles say how a name is drawn (Editor.css, the library's type and colour tokens), in the editor in use. @type {HTMLElement | null} */
let labelLook = null;
/** The board the names are drawn on, once everything on it is: that of the editor in use. @type {import('js-draw').Editor | null} */
let board = null;
/** What a text takes up in letters 1 high, by the text; measured in some hundred pixels, as a width goes with the size then. @type {Map<string, Rect2>} */
const measured = new Map();
const MEASURE = 100;

/**
 * Draw each token's name under it as `element`'s styles say, over the tokens beside it; a name that changes, or a seat that takes a
 * token, is drawn again.
 * @param {HTMLElement} element @param {import('js-draw').Editor} editor @param {(at: import('js-draw').Point2) => boolean} hides - whether fog
 *   hides a place from this seat: what stands there has no name, and no name beside it gives way to it
 * @returns {() => void} Stops it.
 */
export function drawTokenLabelsAs(element, editor, hides) {
	labelLook = element;
	board = editor;
	const image = /** @type {any} */ (editor.image);
	const { renderWithCache } = image;
	image.renderWithCache = (/** @type {any} */ canvas, /** @type {any} */ cache, /** @type {import('js-draw').Viewport} */ viewport) => {
		renderWithCache.call(image, canvas, cache, viewport);
		const seen = new Rect2(0, 0, viewport.getScreenRectSize().x, viewport.getScreenRectSize().y);
		const shown = editor.image.getAllComponents().filter((comp) => isToken(comp) && !hides(comp.getReach().middle));
		for (const name of namesOf(/** @type {SafeImageComponent[]} */ (shown), viewport.transform)) if (name.plate.intersects(seen)) write(canvas, viewport.transform, name);
	};
	const stops = [players.subscribe(() => redraw()), host.subscribe(() => redraw())];
	// A canvas draws in another face, and does not draw again, when a font has yet to load: the first name asks for it here. Where
	// it cannot be had (the connection is out) the names keep that other face
	const again = () => {
		measured.clear();
		if (labelLook === element) redraw();
	};
	document.fonts.load(getComputedStyle(element).font).then(again, () => {});
	return () => {
		stops.forEach((stop) => stop());
		if (labelLook === element) labelLook = board = null;
	};
}

/** @typedef {{ token: SafeImageComponent, text: string, size: number, at: number, half: number, plate: Rect2 }} Name A name as it is on a screen, in its pixels:
 * `at` is its middle from side to side, `half` how far the letters may reach from there */

/** How a name is written: the library's label type in its colours. @param {number} size */
function look(size) {
	const styles = getComputedStyle(/** @type {HTMLElement} */ (labelLook));
	return {
		style: { size, fontFamily: styles.fontFamily.split(',')[0].trim(), fontWeight: styles.fontWeight, renderingStyle: { fill: Color4.fromString(styles.color) } },
		surface: Color4.fromString(styles.backgroundColor)
	};
}

/** @param {string} text */
function measure(text) {
	const known = measured.get(text) ?? TextComponent.getTextDimens(text, look(MEASURE).style).transformedBoundingBox(Mat33.scaling2D(1 / MEASURE));
	measured.set(text, known);
	return known;
}

/** A token's name with nothing in its way: in the middle under it, level on the screen however the token or the view is turned. @param {SafeImageComponent} token @param {Mat33} to - from the board to the screen @returns {Name | null} */
function nameOf(token, to) {
	const text = labelLook ? tokenName(token) : '';
	if (!text) return null;
	const { middle, across, down } = token.getReach(to);
	const size = Math.max(LEAST, 2 * Math.max(across, down) * LETTERS);
	return placed({ token, text, size, at: middle.x, half: Math.min(measure(text).w, WIDEST) * (size / 2), plate: new Rect2(0, middle.y + down, 0, size * PLATE) });
}

/** The same name with its letters cut to the room it has, and its plate behind them. @param {Name} name @returns {Name} */
function placed(name) {
	const text = fitted(tokenName(name.token), (2 * name.half) / name.size);
	const half = (measure(text).w / 2 + BESIDE) * name.size;
	return { ...name, text, plate: new Rect2(name.at - half, name.plate.y, 2 * half, name.plate.h) };
}

/**
 * The names under tokens as they are drawn, the first the lowest. One right over another token goes between the two. Names side by side
 * share what is between them; one that would lie over another, or over a token's face, is left out. That of the seat's own token, and
 * of one that is selected, is there in full, whatever is beside it.
 * @param {SafeImageComponent[]} tokens @param {Mat33} to - from the board to the screen
 */
function namesOf(tokens, to) {
	const faces = tokens.map((token) => ({ token, ...token.getReach(to) }));
	const all = tokens
		.map((token) => nameOf(token, to))
		.filter((name) => !!name)
		.map((name) => {
			const { plate } = name;
			const own = faces.find(({ token }) => token === name.token);
			const under = faces.filter(({ middle, across, down }) => middle.y - down > (own?.middle.y ?? 0) && Math.abs(middle.x - name.at) < across + plate.w / 2);
			const over = Math.max(0, ...under.map(({ middle, down }) => plate.y + plate.h - (middle.y - down)));
			return { ...name, plate: plate.translatedBy(Vec2.of(0, -Math.min(over, plate.h / 2))) };
		});
	const selected = board?.toolController.getMatchingTools(SelectionTool).flatMap((tool) => tool.getSelectedObjects()) ?? [];
	const stays = (/** @type {Name} */ { token }) => selected.includes(token) || token.getId() === get(player)?.tokenComponentId;
	/** How far a name reaches at the least. @param {Name} name */
	const least = ({ half, size }) => Math.min(half, (SHORTEST / 2) * size) + BESIDE * size;
	/** Whether a name does not give way to the one beside it. @param {Name} name @param {Name} other */
	const first = (name, other) => stays(name) && !stays(other);
	/** @param {Name} name @param {Name} other */
	const reach = (name, other) => (first(name, other) ? name.half + BESIDE * name.size : least(name));
	const level = (/** @type {Name} */ a, /** @type {Name} */ b) => a.plate.y < b.plate.y + b.plate.h && b.plate.y < a.plate.y + a.plate.h;
	/** @type {Name[]} */
	const shown = [];
	for (const name of [...all.filter(stays), ...all.filter((one) => !stays(one))]) {
		const meets = shown.some((other) => level(name, other) && Math.abs(name.at - other.at) < reach(name, other) + reach(other, name));
		const covers = faces.some(({ token, middle, across, down }) => token !== name.token && Rect2.fromCorners(middle.minus(Vec2.of(across, down).times(0.5)), middle.plus(Vec2.of(across, down).times(0.5))).intersects(name.plate));
		if (stays(name) || !(meets || covers)) shown.push(name);
	}
	return shown
		.map((name) => {
			const room = shown.filter((other) => other !== name && level(name, other) && !first(name, other)).map((other) => {
				const between = Math.abs(name.at - other.at) - BESIDE * (name.size + other.size);
				return first(other, name) ? between - other.half : Math.max(between / 2, between - other.half);
			});
			return placed({ ...name, half: Math.max(least(name) - BESIDE * name.size, Math.min(name.half, ...room)) });
		})
		.reverse();
}

/** @param {any} canvas @param {Mat33} to - from the board to the screen @param {Name} name */
function write(canvas, to, { text, size, at, plate }) {
	const { style, surface } = look(size);
	const back = to.inverse();
	// By the tallest and the lowest letter, not the name's own: names in a row stand on one line
	const line = measure('Hg');
	const start = Vec2.of(at - (measure(text).w * size) / 2, plate.y + (plate.h - line.h * size) / 2 - line.y * size);
	// A renderer draws an object's shapes when the object ends: the plate is one, so the name is drawn over it
	drawAsGiven(() => {
		canvas.startObject(plate.transformedBoundingBox(back));
		canvas.drawPath(pathToRenderable(Path.fromRect(plate).transformedBy(back), { fill: surface }));
		canvas.endObject();
		canvas.drawText(text, back.rightMul(Mat33.translation(start)), style);
	});
}

/** The seat whose token `id` is, by the roster. @param {string} id */
export const seatOfToken = (id) => [get(host), ...get(players)].find((p) => p?.tokenComponentId === id);

/** A token's name: its seat's as it is now, else the one it was given. @param {SafeImageComponent} token @returns {string} */
export const tokenName = (token) => seatOfToken(token.getId())?.name ?? labelOf(token).slice(TOKEN_LABEL_PREFIX.length);

/** `name` cut with an ellipsis to fit `width`, in heights of its letters; the number of one of several (Goblin 2) stays. @param {string} name @param {number} width */
function fitted(name, width) {
	// What was measured is as wide as itself, whatever the sums on the way here
	const fits = (/** @type {string} */ text) => measure(text).w <= width + 1e-6;
	if (fits(name)) return name;
	const number = / (\d+)$/.exec(name)?.[1] ?? '';
	let chars = [...name.slice(0, name.length - number.length)];
	const cut = () => `${chars.join('').trimEnd()}\u2026${number}`;
	do chars = chars.slice(0, -1);
	while (chars.length > 1 && !fits(cut()));
	return cut();
}

/** Read a file as this seat and draw it in the image; a file the hub does not send waits for `pictureAccess`. @param {string} file @param {HTMLImageElement} image */
function show(file, image) {
	pictureUrl(file).then(
		(url) => {
			image.src = url;
		},
		() => {
			const waiting = unread.get(file) ?? new Set();
			unread.set(file, waiting.add(image));
		}
	);
}

/**
 * An image component whose rendering never aborts the canvas. js-draw's canvas renderer calls
 * `drawImage`, which throws for an image that failed to decode, and that aborts the whole render
 * pass, so one bad image from another client would blank everything. Images arrive through
 * `AbstractComponent.deserialize` (remote commands, replay, scene files), so this class is
 * registered for `image-component` and every deserialized image uses it.
 */
export class SafeImageComponent extends ImageComponent {
	/** The scene's map lies fast, so that nobody drags, erases or selects it by accident, but while the host moves it. */
	loose = false;
	/** The board has drawn it already, with its squares on it (Grid.js): it is not drawn again in its turn. */
	drawn = false;

	/**
	 * @param {ConstructorParameters<typeof ImageComponent>[0]} image @param {MapSquares | null} [map] - set: it is its scene's map
	 * @param {string} [plain] - the colour of a token that is a disc with the letters of its name; '' for one with a picture
	 */
	constructor(image, map = null, plain = '') {
		super(image);
		this.map = map;
		this.plain = plain;
	}

	isSelectable() {
		return this.loose || this.map === null;
	}

	serializeToJSON() {
		return { ...super.serializeToJSON(), ...(this.map ? { map: this.map } : {}), ...(this.plain ? { plain: this.plain } : {}) };
	}

	/**
	 * Same as js-draw's, except that an image that has finished loading but has no pixels (undecodable)
	 * is not drawn. Checking first matters: a throw from `drawImage` would also leave the canvas's
	 * saved-state stack unbalanced.
	 * @param {any} canvas
	 */
	render(canvas) {
		if (this.drawn) return;
		const element = /** @type {any} */ (this.image.image);
		const broken =
			typeof HTMLImageElement !== 'undefined' &&
			element instanceof HTMLImageElement &&
			element.complete &&
			element.naturalWidth === 0;
		canvas.startObject(this.contentBBox);
		if (!broken) {
			try {
				// On the clipboard it is the picture this page has: nothing can read the table's file by its name
				canvas.drawImage(canvas instanceof SVGRenderer ? { ...this.image, base64Url: element.src } : this.image);
			} catch (e) {
				console.warn('Skipped an image that could not be drawn', e);
			}
		}
		canvas.endObject(this.getLoadSaveData());
		// In a drag it alone is drawn, over the board
		if (canvas !== board?.display.getWetInkRenderer()) return;
		if (this.map) drawSquares(canvas, this);
		else this.drawName(canvas);
	}

	/** A token's name alone, with nothing in its way. @param {any} canvas */
	drawName(canvas) {
		const to = canvas.getCanvasToScreenTransform();
		const name = isToken(this) && nameOf(this, to);
		if (name) write(canvas, to, name);
	}

	/** Where its name stands on the board, as this screen shows it. */
	getNameBBox() {
		const { transform } = /** @type {import('js-draw').Editor} */ (board).viewport;
		return nameOf(this, transform)?.plate.transformedBoundingBox(transform.inverse()) ?? this.getPictureBBox();
	}

	/**
	 * The middle of its picture, and how far that reaches to the side and down: on the board, or by `to` on a screen. It is measured as
	 * the round shape in it is, which reaches as far when it is turned.
	 * @param {Mat33} [to]
	 */
	getReach(to = Mat33.identity) {
		const { width, height } = this.image.image;
		const there = to.rightMul(this.image.transform);
		const [x, y] = [there.transformVec3(Vec2.of(width / 2, 0)), there.transformVec3(Vec2.of(0, height / 2))];
		return { middle: there.transformVec2(Vec2.of(width / 2, height / 2)), across: Math.hypot(x.x, y.x), down: Math.hypot(x.y, y.y) };
	}

	/** The picture alone, without the room for a token's name: what a token's size is measured by, the same at every angle. */
	getPictureBBox() {
		const { middle, across, down } = this.getReach();
		return new Rect2(middle.x - across, middle.y - down, 2 * across, 2 * down);
	}

	/** A token's picture and its name, as wide as that is with nothing in its way. */
	getRoom() {
		const { middle, across, down } = this.getReach();
		const size = 2 * Math.max(across, down) * LETTERS;
		const half = (Math.min(measure(tokenName(this)).w, WIDEST) / 2 + BESIDE) * size;
		return this.getPictureBBox().union(new Rect2(middle.x - half, middle.y + down, 2 * half, PLATE * size));
	}

	/** A token's box takes in the room for its name under its picture: as large at every zoom, so that the board's contents are too. */
	recomputeBBox() {
		super.recomputeBBox();
		if (!isToken(this)) return;
		const { middle, across, down } = this.getReach();
		const size = 2 * Math.max(across, down) * LETTERS;
		this.contentBBox = this.contentBBox.union(new Rect2(middle.x - (WIDEST * size) / 2, middle.y + down, WIDEST * size, PLATE * size));
	}

	/** A copy of the map is a picture on it: a scene has one map. */
	createClone() {
		return new SafeImageComponent({ ...this.image }, null, this.plain);
	}
}

AbstractComponent.registerComponent('image-component', (/** @type {any} */ data) => {
	const file = typeof data?.src === 'string' ? FILE_SRC.exec(data.src)?.[1] : undefined;
	const map = mapSquares(data?.map);
	const plain = /^#[0-9a-f]{6}$/.test(data?.plain) ? data.plain : '';
	if (!file) return new SafeImageComponent(ImageComponent.deserializeFromJSON(data).image, map, plain); // a table from before pictures were files
	const image = ImageComponent.deserializeFromJSON({ ...data, src: BLANK }).image;
	const component = new SafeImageComponent({ ...image, base64Url: data.src }, map, plain);
	// The picture is read as this seat: a file it may not read is never drawn.
	image.image.onload = () => {
		/** @type {any} */ (component).recomputeBBox();
		redraw();
	};
	show(file, image.image);
	return component;
});
