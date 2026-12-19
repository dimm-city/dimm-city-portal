import { AbstractComponent, ImageComponent } from 'js-draw';
import { pictureAccess, pictureUrl } from '../PortalStore.js';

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
	}

	createClone() {
		return new SafeImageComponent({ ...this.image });
	}
}

AbstractComponent.registerComponent('image-component', (/** @type {any} */ data) => {
	const file = typeof data?.src === 'string' ? FILE_SRC.exec(data.src)?.[1] : undefined;
	if (!file) return new SafeImageComponent(ImageComponent.deserializeFromJSON(data).image); // a table from before pictures were files
	const image = ImageComponent.deserializeFromJSON({ ...data, src: BLANK }).image;
	const component = new SafeImageComponent({ ...image, base64Url: data.src });
	// The picture is read as this seat: a file it may not read is never drawn.
	image.image.onload = () => {
		/** @type {any} */ (component).recomputeBBox();
		redraw();
	};
	show(file, image.image);
	return component;
});
