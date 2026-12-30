// The squares of a scene's map: how large one is on the board, and where in them a token stands. They are the map's own, so many to its
// width, or to that of the part of it they are in, and move, turn and grow with it.
import { Mat33, Rect2, Vec2, Viewport } from 'js-draw';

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

/** How many squares wide a token is, after it was moved by `moved`; not always a whole number. @param {SafeImageComponent} map @param {SafeImageComponent} token @param {Mat33} [moved] */
export function squaresOf(map, token, moved) {
	const { across, down } = token.getReach(moved);
	return (2 * Math.max(across, down)) / squareSide(map);
}

/**
 * `moved`, which moves, turns or sizes a token, and on from there to the nearest place where it fills whole squares: one made larger or
 * smaller takes the next whole size, any other the nearest. As it is on a board with no squares.
 * @param {SafeImageComponent | null} map @param {SafeImageComponent} token @param {Mat33} moved @param {boolean} [sized] - false: a player's, whose
 *   size is not theirs to change
 */
export function toSquares(map, token, moved, sized = true) {
	const side = ownSide(map);
	if (!map || !side) return moved;
	const after = squaresOf(map, token, moved);
	const grown = after / squaresOf(map, token);
	// js-draw turns a thing by round numbers, which make it a little smaller
	const whole = Math.abs(grown - 1) < 0.05 ? Math.round(after) : grown > 1 ? Math.ceil(after - 0.01) : Math.floor(after + 0.01);
	const count = Math.max(1, whole);
	const { middle } = token.getReach(moved);
	const start = partOf(map).topLeft;
	const { x, y } = map.image.transform.inverse().transformVec2(middle).minus(start);
	// An odd number of squares has its middle in the middle of one, an even number on a corner
	const odd = (count % 2) / 2;
	const nearest = (/** @type {number} */ at) => (Math.round(at / side - odd) + odd) * side;
	const there = map.image.transform.transformVec2(Vec2.of(nearest(x), nearest(y)).plus(start));
	return Mat33.translation(there.minus(middle)).rightMul(sized ? Mat33.scaling2D(count / after, middle) : Mat33.identity).rightMul(moved);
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
