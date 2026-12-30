// The squares of a scene's map: how large one is on the board, and where in them a token stands. They are the map's own, so many to its
// width, or to that of the part of it they are in, and move, turn and grow with it.
import { Rect2, Vec2, Viewport } from 'js-draw';

/** @typedef {import('./SafeImageComponent.js').SafeImageComponent} SafeImageComponent */

/** A square of the grid on a board with no map, in canvas units (the same as js-draw's own grid). */
export const GRID = Viewport.getGridSize(2);

/** The part of the map its squares are in, in the map's own pixels: all of it, unless the host marked one. @param {SafeImageComponent} map */
export function partOf({ image: { image }, map }) {
	const [x, y, w, h] = (map?.part ?? [0, 0, 1, image.height / image.width]).map((/** @type {number} */ n) => n * image.width);
	return new Rect2(x, y, w, h);
}

/** A square's side in the map's own pixels; 0 when the map has none. @param {SafeImageComponent | null} map */
const ownSide = (map) => (map?.map?.across ? partOf(map).w / map.map.across : 0);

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
	const start = partOf(map).topLeft;
	const { x, y } = map.image.transform.inverse().transformVec2(box.center).minus(start);
	// An odd number of squares has its middle in the middle of one, an even number on a corner
	const middle = (squaresOf(map, box) % 2) / 2;
	const nearest = (/** @type {number} */ at) => (Math.round(at / side - middle) + middle) * side;
	return map.image.transform.transformVec2(Vec2.of(nearest(x), nearest(y)).plus(start)).minus(box.center);
}

/** The middle of the square a place is in; the place itself where there are no squares. @param {SafeImageComponent | null} map @param {import('js-draw').Point2} at */
export function middleOf(map, at) {
	const side = ownSide(map);
	if (!map || !side) return at;
	const start = partOf(map).topLeft;
	const { x, y } = map.image.transform.inverse().transformVec2(at).minus(start);
	return map.image.transform.transformVec2(Vec2.of((Math.floor(x / side) + 0.5) * side, (Math.floor(y / side) + 0.5) * side).plus(start));
}

/**
 * How far it is from one place to another, in words: straight, in squares of the map, or of the grid a board without a map is drawn on.
 * Nothing on a map with no squares. @param {SafeImageComponent | null} map @param {import('js-draw').Point2} from @param {import('js-draw').Point2} to
 */
export function distanceBetween(map, from, to) {
	const side = map ? squareSide(map) : GRID;
	if (!side) return '';
	const squares = Math.round((to.minus(from).magnitude() / side) * 10) / 10;
	return `${squares} ${squares === 1 ? 'square' : 'squares'}`;
}

/** One square along the map, for a press of an arrow key. @param {SafeImageComponent} map @param {number} x @param {number} y */
export const oneSquare = (map, x, y) => map.image.transform.transformVec3(Vec2.of(x, y).times(ownSide(map)));
