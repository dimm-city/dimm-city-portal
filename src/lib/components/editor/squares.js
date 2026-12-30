// The squares of a scene's map: how large one is on the board, and where in them a token stands. They are the map's own, so many to its
// width, and move, turn and grow with it.
import { Vec2 } from 'js-draw';

/** @typedef {import('./SafeImageComponent.js').SafeImageComponent} SafeImageComponent */

/** A square's side in the map's own pixels; 0 when the map has none. @param {SafeImageComponent | null} map */
const ownSide = (map) => (map?.map?.across ? map.image.image.width / map.map.across : 0);

/** A square's side on the board; 0 when the map has none. @param {SafeImageComponent | null} map */
export const squareSide = (map) => (map ? map.image.transform.transformVec3(Vec2.of(ownSide(map), 0)).magnitude() : 0);

/** How many squares a token of a size takes up each way. @param {SafeImageComponent} map @param {import('js-draw').Rect2} box */
export const squaresOf = (map, box) => Math.max(1, Math.round(Math.max(box.width, box.height) / squareSide(map)));

/**
 * From where a token's picture stands to the nearest place where it fills whole squares; nothing on a board with no squares.
 * @param {SafeImageComponent | null} map @param {import('js-draw').Rect2} box - the token's picture
 */
export function toSquare(map, box) {
	const side = ownSide(map);
	if (!map || !side) return Vec2.zero;
	const { x, y } = map.image.transform.inverse().transformVec2(box.center);
	// An odd number of squares has its middle in the middle of one, an even number on a corner
	const middle = (squaresOf(map, box) % 2) / 2;
	const nearest = (/** @type {number} */ at) => (Math.round(at / side - middle) + middle) * side;
	return map.image.transform.transformVec2(Vec2.of(nearest(x), nearest(y))).minus(box.center);
}

/** One square along the map, for a press of an arrow key. @param {SafeImageComponent} map @param {number} x @param {number} y */
export const oneSquare = (map, x, y) => map.image.transform.transformVec3(Vec2.of(x, y).times(ownSide(map)));
