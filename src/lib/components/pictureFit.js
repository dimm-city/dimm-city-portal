import { MAX_FILE_BYTES, megabytes } from '../fileLimits.js';

// A picture as the table takes it (a file of at most `MAX_FILE_BYTES`: PNG, JPEG, WebP or GIF), and the pictures a board command
// adds. Pure but for `canvasEncoder`, which runs in a browser only when it is called, so the rest is tested alone
// (tests/server/pictures/pictureFit.test.js).

/** What a file of the table may be: the hub's `MAX_FILE_BYTES`, one constant for both (`fileLimits.js`). */
export const MAX_PICTURE_BYTES = MAX_FILE_BYTES;
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
/** How much smaller each try makes the picture's sides: a map of 4000 pixels a side ends at 1000 at the last. */
const SCALES = [1, 0.85, 0.7, 0.6, 0.5, 0.4, 0.3, 0.25];

/**
 * The picture as it is when the table takes it, else made again, smaller each time, until it fits. Never rejects.
 * @param {Blob} blob
 * @param {number} limit - bytes: the file limit, or less where the connection carries less
 * @param {(scale: number) => Promise<Blob | null>} encode - the picture drawn at that scale and encoded (null: it cannot be)
 * @returns {Promise<{ ok: true, blob: Blob } | { ok: false, error: string }>}
 */
export async function fitPicture(blob, limit, encode) {
	if (TYPES.includes(blob.type) && blob.size <= limit) return { ok: true, blob };
	for (const scale of SCALES) {
		let made;
		try {
			made = await encode(scale);
		} catch {
			made = null;
		}
		if (!made)
			return { ok: false, error: 'That picture could not be read: use a PNG, JPEG, WebP or GIF.' };
		if (TYPES.includes(made.type) && made.size <= limit) return { ok: true, blob: made };
	}
	return {
		ok: false,
		error: `That picture is too large for the table, even made a quarter of its size: a picture is at most ${megabytes(limit)}.`
	};
}

/**
 * Draws the picture at a scale and encodes it as WebP (JPEG where the browser cannot write WebP), for `fitPicture`.
 * @param {Blob} blob @returns {(scale: number) => Promise<Blob | null>}
 */
export function canvasEncoder(blob) {
	/** @type {Promise<ImageBitmap> | undefined} */
	let bitmap;
	return async (scale) => {
		const image = await (bitmap ??= createImageBitmap(blob));
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(image.width * scale));
		canvas.height = Math.max(1, Math.round(image.height * scale));
		canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
		const as = (/** @type {string} */ type) =>
			new Promise((resolve) => canvas.toBlob(resolve, type, 0.85));
		const webp = /** @type {Blob | null} */ (await as('image/webp'));
		return webp?.type === 'image/webp'
			? webp
			: /** @type {Promise<Blob | null>} */ (as('image/jpeg'));
	};
}

const isImage = (/** @type {any} */ v) =>
	v !== null &&
	typeof v === 'object' &&
	v.name === 'image-component' &&
	v.data !== null &&
	typeof v.data === 'object';

/**
 * The image elements a serialized board command puts on the board, as the hub reads them: an add, in a union, and an erase seen
 * through an inverse (an undo of a delete). The objects themselves, so a caller can name a file in their `src`.
 * @param {unknown} command
 * @returns {Record<string, any>[]}
 */
export function addedImages(command) {
	/** @type {Record<string, any>[]} */
	const out = [];
	/** @type {[any, boolean, number][]} */
	const stack = [[command, true, 0]];
	while (stack.length) {
		const [c, adding, depth] = /** @type {[any, boolean, number]} */ (stack.pop());
		if (depth > 64 || c === null || typeof c !== 'object') continue;
		if (c.commandType === 'add-element' && adding && isImage(c.data?.elemData))
			out.push(c.data.elemData);
		else if (c.commandType === 'erase' && !adding && Array.isArray(c.data))
			out.push(...c.data.filter(isImage));
		else if (c.commandType === 'union' && Array.isArray(c.data?.data))
			for (const inner of c.data.data) stack.push([inner, adding, depth + 1]);
		else if (c.commandType === 'inverse') stack.push([c.data, !adding, depth + 1]);
	}
	return out;
}

/**
 * The elements of a scene with each picture of the table written into it, and how many could not be (left out, to be said).
 * @param {Record<string, any>[]} elements - serialized components
 * @param {(file: string) => Promise<string>} dataUrlOf - a file's picture as a data URL; rejects when it cannot be read
 * @returns {Promise<{ elements: Record<string, any>[], missing: number }>}
 */
export async function inlinePictures(elements, dataUrlOf) {
	let missing = 0;
	const kept = await Promise.all(
		elements.map(async (elem) => {
			const file =
				elem.name === 'image-component' && typeof elem.data?.src === 'string'
					? /^file:([A-Za-z0-9_-]{1,128})$/.exec(elem.data.src)?.[1]
					: undefined;
			if (!file) return elem;
			try {
				return { ...elem, data: { ...elem.data, src: await dataUrlOf(file) } };
			} catch {
				missing++;
				return null;
			}
		})
	);
	return { elements: /** @type {Record<string, any>[]} */ (kept.filter((e) => e)), missing };
}
