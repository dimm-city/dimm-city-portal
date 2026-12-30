<script>
	// A picture in the whole window: a letter to read, a map to look at closely. The wheel and two fingers zoom it where they are, a drag
	// moves it, and a press on it shows it at its own size, and all of it again. A press beside it, the cross and Escape close it.
	import { IconButton } from '@dimm-city/ui/game';
	import { on } from 'svelte/events';
	import SpriteIcon from './SpriteIcon.svelte';
	import { attach, click } from './attach.js';

	/** @type {{ url: string, alt: string, title: string, onclose: () => void }} */
	let { url, alt, title, onclose } = $props();

	/** One press of a button, or of + and -. */
	const STEP = 1.5;
	/** The wheel's way, in pixels, that makes it twice as large, how much more a pinch on a touchpad counts, and the most that one turn does: as on the board. */
	const TWICE = 400;
	const PINCH = 10;
	const TURN = 0.3;
	/** How far an arrow key moves it, in pixels, and how far a finger may slip in a press. */
	const MOVE = 80;
	const SLIP = 6;

	/** @type {HTMLElement | undefined} */
	let stage = $state();
	/** @type {HTMLImageElement | undefined} */
	let image = $state();
	/** How much larger than fitted to the window it is, and how far its middle is from the window's. */
	let view = $state.raw({ by: 1, x: 0, y: 0 });
	/** It goes there by itself: not under a finger or the wheel. */
	let glides = $state(false);

	/** Its own size, to the one it has when it fits; a small one is not larger for that, but can be brought nearer. */
	const own = () => (image?.offsetWidth ? Math.max(image.naturalWidth / image.offsetWidth, 2) : 2);

	/** So large, with what is at this place of the window left there, and no further to a side than it goes. @param {number} by @param {{ x: number, y: number }} [at] @param {{ x: number, y: number }} [moved] */
	function show(by, at = { x: 0, y: 0 }, moved = { x: 0, y: 0 }) {
		if (!stage || !image) return;
		const next = Math.min(Math.max(by, 1), 2 * own());
		const grown = next / view.by;
		const within = (/** @type {number} */ to, /** @type {number} */ size, /** @type {number} */ room) => {
			const most = Math.max(0, (size * next - room) / 2);
			return Math.min(Math.max(to, -most), most);
		};
		view = {
			by: next,
			x: within(at.x + moved.x - (at.x - view.x) * grown, image.offsetWidth, stage.clientWidth),
			y: within(at.y + moved.y - (at.y - view.y) * grown, image.offsetHeight, stage.clientHeight)
		};
	}
	/** @param {number} by @param {{ x: number, y: number }} [at] */
	function glide(by, at) {
		glides = true;
		show(by, at);
	}

	/** A place in the window, from its middle. @param {MouseEvent} event */
	function placeOf({ clientX, clientY }) {
		const { left, top, width, height } = /** @type {HTMLElement} */ (stage).getBoundingClientRect();
		return { x: clientX - left - width / 2, y: clientY - top - height / 2 };
	}

	/** The fingers, or the mouse's button, that are down, and where. @type {Map<number, { x: number, y: number }>} */
	const down = new Map();
	/** How far they went since the first of them. */
	let went = 0;
	/** Their middle, and how far they are apart. */
	const grip = () => {
		const all = [...down.values()];
		const [a, b = a] = all;
		return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.hypot(a.x - b.x, a.y - b.y) };
	};
	/** @param {PointerEvent} event */
	function press(event) {
		if (event.button) return;
		if (!down.size) went = 0;
		else went = Infinity;
		down.set(event.pointerId, placeOf(event));
		/** @type {HTMLElement} */ (event.currentTarget).setPointerCapture(event.pointerId);
	}
	/** @param {PointerEvent} event */
	function drag(event) {
		if (!down.has(event.pointerId)) return;
		const before = grip();
		down.set(event.pointerId, placeOf(event));
		const now = grip();
		went += Math.hypot(now.x - before.x, now.y - before.y);
		if (went <= SLIP) return;
		glides = false;
		show(view.by * (before.apart ? now.apart / before.apart : 1), before, { x: now.x - before.x, y: now.y - before.y });
	}
	/** @param {PointerEvent} event */
	function lift(event) {
		if (!down.delete(event.pointerId) || down.size || event.type !== 'pointerup' || went > SLIP) return;
		const { left, right, top, bottom } = /** @type {HTMLImageElement} */ (image).getBoundingClientRect();
		const { clientX: x, clientY: y } = event;
		if (x < left || x > right || y < top || y > bottom) onclose();
		else glide(view.by > 1 ? 1 : own(), placeOf(event));
	}
	/** @param {WheelEvent} event */
	function turn(event) {
		event.preventDefault();
		const by = (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * 33) * (event.ctrlKey ? PINCH : 1);
		glides = false;
		show(view.by * 2 ** -Math.min(Math.max(by / TWICE, -TURN), TURN), placeOf(event));
	}

	/** @param {KeyboardEvent} event */
	function key(event) {
		const way = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (way) show(view.by, undefined, { x: way[0] * MOVE, y: way[1] * MOVE });
		else if (event.key === '+' || event.key === '=') glide(view.by * STEP);
		else if (event.key === '-') glide(view.by / STEP);
		else return;
		event.preventDefault();
	}

	/** @param {HTMLDialogElement} dialog */
	function open(dialog) {
		dialog.showModal();
		dialog.focus();
	}
</script>

<svelte:window onresize={() => show(view.by)} />
<dialog aria-label={title} tabindex="-1" {onclose} onkeydown={key} {...attach(open)}>
	<header>
		<h2>{title}</h2>
		<IconButton label="Zoom out" disabled={view.by <= 1} {...click(() => glide(view.by / STEP))}><SpriteIcon name="dash-lg" /></IconButton>
		<IconButton label="Zoom in" {...click(() => glide(view.by * STEP))}><SpriteIcon name="plus-lg" /></IconButton>
		<IconButton label="Close" {...click(onclose)}><SpriteIcon name="x-lg" /></IconButton>
	</header>
	<div
		class="stage"
		class:near={view.by > 1}
		bind:this={stage}
		onpointerdown={press}
		onpointermove={drag}
		onpointerup={lift}
		onpointercancel={lift}
		{...attach((/** @type {HTMLElement} */ node) => on(node, 'wheel', turn, { passive: false }))}
	>
		<img class:glides src={url} {alt} draggable="false" bind:this={image} style:transform="translate({view.x}px, {view.y}px) scale({view.by})" />
	</div>
</dialog>

<style>
	dialog {
		display: grid;
		grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
		box-sizing: border-box;
		width: 100vw;
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		outline: none;
		background: color-mix(in srgb, var(--dc-surface-page) 94%, transparent);
		color: var(--dc-text-strong);
	}
	dialog::backdrop {
		background: none;
	}
	header {
		position: relative;
		display: flex;
		align-items: center;
		gap: var(--dc-space-xs);
		padding: var(--dc-space-xs) var(--dc-space-sm) var(--dc-space-xs) var(--dc-space-md);
		border-block-end: var(--dc-hairline-width) solid var(--dcg-line);
		background: var(--portal-panel-head);
	}
	h2 {
		flex: 1;
		min-inline-size: 0;
		overflow: hidden;
		font: var(--dcg-type-panel-title);
		letter-spacing: var(--dcg-tracking-caps);
		text-overflow: ellipsis;
		text-transform: uppercase;
		white-space: nowrap;
	}
	.stage {
		display: grid;
		grid-template: 100% / 100%;
		place-items: center;
		min-block-size: 0;
		overflow: hidden;
		cursor: zoom-in;
		touch-action: none;
		user-select: none;
	}
	.stage.near {
		cursor: grab;
		&:active {
			cursor: grabbing;
		}
	}
	/* All of it at once, and a small one no larger than it is */
	img {
		display: block;
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
	}
	@media (prefers-reduced-motion: no-preference) {
		.glides {
			transition: transform var(--dc-dur-enter) ease-out;
		}
	}
</style>
