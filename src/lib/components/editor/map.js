// The scene's map: a picture under everything, that lies fast until the host takes it up, with the number of squares across it.
import { Erase, ImageComponent, Mat33, Rect2, uniteCommands } from 'js-draw';
import { writable } from 'svelte/store';
import { bottomOf, mapOf, tokensOf } from './layers.js';
import { SafeImageComponent, isToken } from './SafeImageComponent.js';
import { squareSide, squaresOf, toSquares } from './squares.js';
import { select } from './tokens.js';

/** @typedef {import('./SafeImageComponent.js').MapSquares} MapSquares */

/**
 * @param {import('js-draw').Editor} editor
 * @param {{ contents: () => import('js-draw').AbstractComponent[], read: (file: File) => Promise<import('js-draw').ImageComponent | null>, centred: (box: import('js-draw').Rect2) => Mat33, takes: (up: boolean) => void }} deps
 *   `contents`: what is on the board; `read`: a picture's component, null when it is none, which is said; `centred`: puts a box in the
 *   middle of the view; `takes`: the map is taken up, or put down
 */
export function createMapControls(editor, { contents, read, centred, takes }) {
	/** The squares of the map of this scene; null when it has none. */
	const squares = writable(/** @type {MapSquares | null} */ (null));
	const current = () => mapOf(contents());
	let taken = false;

	/**
	 * A picture as the map: where it is given, or in place of the map there is, whose width, place and squares it takes.
	 * @param {SafeImageComponent['image']} image
	 */
	function instead(image) {
		const old = current();
		if (!old?.map) return laid(image, { across: null, lines: false });
		return laid({ ...image, transform: old.image.transform.rightMul(Mat33.scaling2D(old.image.image.width / image.image.width)) }, old.map);
	}
	/**
	 * The commands that put `image` on the board as its map, in the place of the one it has.
	 * @param {SafeImageComponent['image']} image @param {MapSquares} settings
	 */
	function laid(image, settings) {
		const old = current();
		const map = new SafeImageComponent(image, settings);
		return { map, commands: [...(old ? [new Erase([old])] : []), editor.image.addElement(map), map.setZIndex(old ? old.getZIndex() : bottomOf(contents()))] };
	}

	return {
		squares,
		changed: () => squares.set(current()?.map ?? null),
		/** Put a map on the board. @param {File} file @returns {Promise<boolean>} */
		async put(file) {
			const picture = await read(file);
			if (!picture) return false;
			const { commands } = instead({ .../** @type {any} */ (picture).image, transform: centred(picture.getBBox()) });
			await editor.dispatch(uniteCommands(commands, { description: 'Map' }));
			return true;
		},
		/** The pictures on the board that are no map and no token, the largest first. */
		pictures: () =>
			contents()
				.filter((thing) => thing instanceof ImageComponent && !isToken(thing) && thing !== current())
				.sort((a, b) => b.getBBox().area - a.getBBox().area),
		/** Make the map of a picture that is on the board. @param {import('js-draw').AbstractComponent} picture */
		make(picture) {
			const { commands } = instead(/** @type {any} */ (picture).image);
			editor.dispatch(uniteCommands([new Erase([picture]), ...commands], { description: 'Map' }));
		},
		/** Set its squares. The tokens go with them: one that filled a square, or four, does so again. @param {Partial<MapSquares>} change */
		set(change) {
			const old = current();
			if (!old?.map) return;
			const { map, commands } = laid(old.image, { ...old.map, ...change });
			const side = squareSide(map);
			const tokens = !side || (side === squareSide(old) && !('part' in change)) ? [] : tokensOf(contents());
			const fitted = tokens.map((token) => {
				const count = old.map?.across ? Math.max(1, Math.round(squaresOf(old, token))) : 1;
				return token.setZIndexAndTransformBy(toSquares(map, token, Mat33.scaling2D(count / squaresOf(map, token), token.getReach().middle)), token.getZIndex());
			});
			editor.dispatch(uniteCommands([...commands, ...fitted], { description: 'Squares' }));
		},
		/** The part of the map the squares are in; the whole map again for none. @param {import('js-draw').Rect2 | null} box - on the board */
		mark(box) {
			const map = current();
			if (!map) return;
			const { width, height } = map.image.image;
			const part = box?.transformedBoundingBox(map.image.transform.inverse()).intersection(new Rect2(0, 0, width, height));
			// Null: the box is beside the map
			if (part !== null) this.set({ part: part && [part.x, part.y, part.w, part.h].map((n) => n / width) });
		},
		/** Take the map up, to be moved and sized until something else is selected. */
		take() {
			const map = current();
			if (!map) return;
			map.loose = true;
			select(editor, [map]);
			taken = true;
			takes(true);
			editor.focus();
		},
		/** What is selected now. @param {import('js-draw').AbstractComponent[]} things */
		selected(things) {
			const map = current();
			if (map && things.includes(map)) return;
			if (map) map.loose = false;
			if (taken) takes((taken = false));
		},
		remove() {
			const map = current();
			if (map) editor.dispatch(new Erase([map]));
		}
	};
}

/** @typedef {ReturnType<typeof createMapControls>} MapControls */
