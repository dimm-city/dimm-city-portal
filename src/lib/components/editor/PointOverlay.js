import { EditorEventType, Vec2 } from 'js-draw';
import { pointed } from '../PortalStore.js';
import { distanceBetween } from './squares.js';

/** How long a mark stays. */
const STAYS_MS = 4000;
/** How near the edge of the view a place outside it is marked, in pixels, and what says where it is from there: east, and on clockwise. */
const EDGE = 28;
const WAYS = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
const SVG = 'http://www.w3.org/2000/svg';

/** @typedef {{ from: import('js-draw').Point2, to: import('js-draw').Point2, name?: string }} Mark `name`: whose it is, when it is somebody else's */

/**
 * What people at the scene point at and measure, over the board and its fog. It takes no pointer events and is no part of the drawing.
 * A place outside this page's view is marked at its edge, with an arrow to it.
 * @param {import('js-draw').Editor} editor
 * @param {() => import('./SafeImageComponent.js').SafeImageComponent | null} getMap - the scene's map
 */
export function addPointOverlay(editor, getMap) {
	const canvas = /** @type {HTMLElement} */ (editor.getRootElement().querySelector('canvas.dryInkCanvas'));
	const layer = document.createElement('div');
	layer.className = 'portal-points';
	canvas.parentElement?.appendChild(layer);
	/** The marks that are shown, each with what draws it. @type {Map<Mark, HTMLElement>} */
	const marks = new Map();
	/** @type {Set<ReturnType<typeof setTimeout>>} */
	const timers = new Set();
	/** The one under the pointer. @type {Mark | null} */
	let drawing = null;

	/** @param {Mark} mark @param {HTMLElement} element */
	function place({ from, to, name }, element) {
		const { viewport } = editor;
		const [start, end] = [viewport.canvasToScreen(from), viewport.canvasToScreen(to)];
		const [width, height] = [canvas.clientWidth, canvas.clientHeight];
		const inside = (/** @type {number} */ at, /** @type {number} */ size) => Math.min(Math.max(at, EDGE), size - EDGE);
		const at = Vec2.of(inside(end.x, width), inside(end.y, height));
		const away = end.minus(at);
		const outside = away.magnitude() > EDGE;
		const [halo, line] = element.querySelectorAll('line');
		for (const one of [halo, line]) for (const [key, value] of Object.entries({ x1: start.x, y1: start.y, x2: end.x, y2: end.y })) one.setAttribute(key, String(value));
		const [ring, label] = /** @type {NodeListOf<HTMLElement>} */ (element.querySelectorAll('i, span'));
		const measured = from.minus(to).magnitude() > 0 ? distanceBetween(getMap(), from, to) : '';
		const arrow = outside ? WAYS[(Math.round(Math.atan2(away.y, away.x) / (Math.PI / 4)) + 8) % 8] : '';
		label.textContent = [name, measured].filter(Boolean).join(', ') + (arrow && ` ${arrow}`);
		label.hidden = !label.textContent;
		ring.style.translate = `${at.x}px ${at.y}px`;
		// Under the place, or over it by the lower edge, and all of it in view
		const half = label.offsetWidth / 2;
		const below = at.y + EDGE + label.offsetHeight < height;
		label.style.translate = `${Math.min(Math.max(at.x - half, 4), width - 2 * half - 4)}px ${below ? at.y + EDGE / 2 : at.y - EDGE / 2 - label.offsetHeight}px`;
	}

	/** @param {Mark} mark */
	function add(mark) {
		const element = document.createElement('div');
		const svg = element.appendChild(document.createElementNS(SVG, 'svg'));
		svg.append(document.createElementNS(SVG, 'line'), document.createElementNS(SVG, 'line'));
		element.append(document.createElement('i'), document.createElement('span'));
		layer.appendChild(element);
		marks.set(mark, element);
		place(mark, element);
	}
	/** @param {Mark} mark */
	function remove(mark) {
		marks.get(mark)?.remove();
		marks.delete(mark);
	}

	/** Show a mark for a while. @param {Mark} mark */
	function show(mark) {
		add(mark);
		const timer = setTimeout(() => {
			timers.delete(timer);
			remove(mark);
		}, STAYS_MS);
		timers.add(timer);
	}

	const update = () => {
		layer.style.left = `${canvas.offsetLeft}px`;
		layer.style.top = `${canvas.offsetTop}px`;
		layer.style.width = `${canvas.clientWidth}px`;
		layer.style.height = `${canvas.clientHeight}px`;
		for (const [mark, element] of marks) place(mark, element);
	};
	update();
	const listeners = [editor.notifier.on(EditorEventType.ViewportChanged, update), editor.notifier.on(EditorEventType.DisplayResized, update)];
	// The last one is no news to a board that is built after it
	let old = true;
	const stop = pointed.subscribe((one) => {
		if (!old && one) show({ from: Vec2.of(one.from[0], one.from[1]), to: Vec2.of(one.to[0], one.to[1]), name: one.playerName });
	});
	old = false;

	return {
		show,
		/** What is being pointed at and not yet let go; null for nothing. @param {Mark | null} mark */
		draw(mark) {
			if (drawing) remove(drawing);
			drawing = mark;
			if (mark) add(mark);
		},
		remove() {
			stop();
			timers.forEach(clearTimeout);
			listeners.forEach((listener) => listener.remove());
			layer.remove();
		}
	};
}
