import { AbstractComponent, Color4, ImageComponent, Mat33, Rect2, TextComponent, Vec2 } from 'js-draw';
import { get } from 'svelte/store';
import { host, pictureAccess, pictureUrl, players } from '../PortalStore.js';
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
 * keeps, with the token's name; such a picture keeps a band under it for that. */
export const TOKEN_LABEL_PREFIX = 'Token: ';
/** @param {any} comp @returns {string} */
const labelOf = (comp) => (comp instanceof SafeImageComponent && comp.image.label) || '';
/** @param {import('js-draw').AbstractComponent} comp @returns {comp is SafeImageComponent} */
export const isToken = (comp) => labelOf(comp).startsWith(TOKEN_LABEL_PREFIX);
/**
 * What a picture that is its scene's map says of it: how many squares it is across, null when that was not said, and whether the board
 * draws their lines (a map often has its own). It is part of the picture, so it is shared, undone, saved and moved with it.
 * @typedef {{ across: number | null, lines: boolean }} MapSquares
 */
export const MAX_ACROSS = 500;
/** @param {any} map @returns {MapSquares | null} */
const mapSquares = (map) => {
	if (map === null || typeof map !== 'object') return null;
	return { across: map.across >= 1 && map.across <= MAX_ACROSS ? Number(map.across) : null, lines: map.lines === true };
};
/** @param {any} comp @returns {comp is SafeImageComponent & { map: MapSquares }} */
export const isMap = (comp) => comp instanceof SafeImageComponent && comp.map !== null;
/** The band's height, as a part of the picture's longer side; the name's size is most of it. The band is wider than the
 * picture, centred under it, so a name fits before it is cut. */
const LABEL_BAND = 0.42;
const LABEL_WIDTH = 2.4;
const LABEL_SIZE = 0.8;
/** The element whose styles say how a name is drawn (Editor.css, the library's type and colour tokens), in the editor in use. @type {HTMLElement | null} */
let labelLook = null;
/** What the board of the editor in use holds in a box. @type {(box: Rect2) => AbstractComponent[]} */
let inBox = () => [];
/**
 * Draw each seat's name under its token as `element`'s styles say; a name that changes, or a seat that takes a token, is drawn again.
 * @param {HTMLElement} element @param {(box: Rect2) => AbstractComponent[]} contentsIn - what the board holds in a box
 * @returns {() => void} Stops it.
 */
export function drawTokenLabelsAs(element, contentsIn) {
	labelLook = element;
	inBox = contentsIn;
	const stops = [players.subscribe(() => redraw()), host.subscribe(() => redraw())];
	// A canvas draws in another face, and does not draw again, when a font has yet to load: the first name asks for it here. Where
	// it cannot be had (the connection is out) the names keep that other face
	document.fonts.load(getComputedStyle(element).font).then(() => labelLook === element && redraw(), () => {});
	return () => {
		stops.forEach((stop) => stop());
		if (labelLook === element) labelLook = null;
	};
}

/** A token's band under its picture, in the picture's own units; null for an image that is no token. @param {any} image @returns {Rect2 | null} */
function bandOf(image) {
	if (!image.label?.startsWith(TOKEN_LABEL_PREFIX)) return null;
	const { width, height } = image.image;
	return new Rect2((width * (1 - LABEL_WIDTH)) / 2, height, width * LABEL_WIDTH, Math.max(width, height) * LABEL_BAND);
}

/** The seat whose token `id` is, by the roster. @param {string} id */
export const seatOfToken = (id) => [get(host), ...get(players)].find((p) => p?.tokenComponentId === id);

/** A token's name: its seat's as it is now, else the one it was given. @param {SafeImageComponent} token @returns {string} */
export const tokenName = (token) => seatOfToken(token.getId())?.name ?? labelOf(token).slice(TOKEN_LABEL_PREFIX.length);

/** `name` cut with an ellipsis to fit `width` in `style`. @param {string} name @param {number} width @param {any} style */
function fitted(name, width, style) {
	const wide = (/** @type {string} */ text) => TextComponent.getTextDimens(text, style).w;
	if (wide(name) <= width) return name;
	let chars = [...name];
	while (chars.length > 1 && wide(`${chars.join('').trimEnd()}\u2026`) > width) chars = chars.slice(0, -1);
	return `${chars.join('').trimEnd()}\u2026`;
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

	/** @param {ConstructorParameters<typeof ImageComponent>[0]} image @param {MapSquares | null} [map] - set: it is its scene's map */
	constructor(image, map = null) {
		super(image);
		this.map = map;
	}

	isSelectable() {
		return this.loose || this.map === null;
	}

	serializeToJSON() {
		return { ...super.serializeToJSON(), ...(this.map ? { map: this.map } : {}) };
	}

	/**
	 * Same as js-draw's, except that an image that has finished loading but has no pixels (undecodable)
	 * is not drawn. Checking first matters: a throw from `drawImage` would also leave the canvas's
	 * saved-state stack unbalanced.
	 * @param {any} canvas
	 */
	render(canvas) {
		const element = /** @type {any} */ (this.image.image);
		const broken =
			typeof HTMLImageElement !== 'undefined' &&
			element instanceof HTMLImageElement &&
			element.complete &&
			element.naturalWidth === 0;
		canvas.startObject(this.contentBBox);
		if (!broken) {
			try {
				canvas.drawImage(this.image);
			} catch (e) {
				console.warn('Skipped an image that could not be drawn', e);
			}
		}
		canvas.endObject(this.getLoadSaveData());
		this.#drawLabel(canvas);
	}

	/** A token has its name under it, part of the token: it moves and scales with it. @param {any} canvas */
	#drawLabel(canvas) {
		const band = bandOf(this.image);
		const name = band && labelLook ? tokenName(this) : '';
		if (!band || !name || !labelLook) return;
		const look = getComputedStyle(labelLook);
		const style = {
			size: band.h * LABEL_SIZE,
			fontFamily: look.fontFamily.split(',')[0].trim(),
			fontWeight: look.fontWeight,
			renderingStyle: { fill: Color4.fromString(look.color) }
		};
		const text = fitted(name, this.#room() * this.image.image.width - band.h * 0.3, style);
		const dimens = TextComponent.getTextDimens(text, style);
		const plate = new Rect2(band.x + (band.w - dimens.w) / 2 - band.h * 0.1, band.y, dimens.w + band.h * 0.2, band.h);
		// A renderer draws an object's shapes when the object ends: the plate is one, so the name is drawn over it.
		const placed = plate.transformedBoundingBox(this.image.transform);
		drawAsGiven(() => {
			canvas.startObject(placed);
			canvas.fillRect(placed, Color4.fromString(look.backgroundColor));
			canvas.endObject();
		});
		// By the tallest and the lowest letter, not the name's own: names in a row stand on one line
		const line = TextComponent.getTextDimens('Hg', style);
		const baseline = band.y + (band.h - line.h) / 2 - line.y;
		canvas.drawText(text, this.image.transform.rightMul(Mat33.translation(Vec2.of(band.x + (band.w - dimens.w) / 2, baseline))), style);
	}

	/** How wide a token's name may be, in widths of its picture: tokens side by side share the room between them, so no name runs into the next. */
	#room() {
		const own = this.getPictureBBox();
		const under = (/** @type {Rect2} */ box) => box.y + box.h * (1 + LABEL_BAND);
		const beside = inBox(this.getBBox())
			.filter((comp) => comp !== this && isToken(comp))
			.map((token) => /** @type {SafeImageComponent} */ (token).getPictureBBox())
			.filter((box) => box.y + box.h < under(own) && own.y + own.h < under(box) && Math.abs(box.center.x - own.center.x) >= own.w / 2);
		return Math.min(LABEL_WIDTH, ...beside.map((box) => (2 * Math.abs(box.center.x - own.center.x)) / (own.w + box.w)));
	}

	/** The picture alone, without a token's band: what a token's size is measured by. */
	getPictureBBox() {
		const { width, height } = this.image.image;
		return new Rect2(0, 0, width, height).transformedBoundingBox(this.image.transform);
	}

	/** A token's box takes in the band under its picture, so its name is drawn, selected and moved with it. */
	recomputeBBox() {
		super.recomputeBBox();
		const band = bandOf(this.image);
		if (band) this.contentBBox = this.contentBBox.union(band.transformedBoundingBox(this.image.transform));
	}

	/** A copy of the map is a picture on it: a scene has one map. */
	createClone() {
		return new SafeImageComponent({ ...this.image });
	}
}

AbstractComponent.registerComponent('image-component', (/** @type {any} */ data) => {
	const file = typeof data?.src === 'string' ? FILE_SRC.exec(data.src)?.[1] : undefined;
	const map = mapSquares(data?.map);
	if (!file) return new SafeImageComponent(ImageComponent.deserializeFromJSON(data).image, map); // a table from before pictures were files
	const image = ImageComponent.deserializeFromJSON({ ...data, src: BLANK }).image;
	const component = new SafeImageComponent({ ...image, base64Url: data.src }, map);
	// The picture is read as this seat: a file it may not read is never drawn.
	image.image.onload = () => {
		/** @type {any} */ (component).recomputeBBox();
		redraw();
	};
	show(file, image.image);
	return component;
});
