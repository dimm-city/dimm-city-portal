<script>
	import { onMount } from 'svelte';
	import DiceBox from '@3d-dice/dice-box-threejs';
	import { assetUrl } from './assets.js';
	import { thrown } from './rolls.js';

	// The dice box finds its element by selector, so the id is unique to this page.
	const containerId = 'dice-container-' + Math.random().toString(36).slice(2);
	/** @type {HTMLElement} */
	let container;
	/** How long the dice stay on the board once they have stopped: long enough to read them beside the result. */
	const RESTING_MS = 4000;
	/** The dice are on the board: rolling, or at rest until they are read. */
	let onBoard = $state(false);
	/** Ends the wait for the dice that are rolling now. @type {(() => void) | null} */
	let land = null;
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let resting;
	/** @type {{ shown?: boolean }} - false away from a table: the layer is hidden and its dice cleared */
	let { shown = true } = $props();

	/** @type {DiceBox} */
	let diceBox;
	/** Settled once the box can roll. @type {Promise<void>} */
	let ready;

	onMount(() => {
		diceBox = new DiceBox('#' + containerId, {
			assetPath: assetUrl('/dice/'),
			theme_customColorset: { name: 'pink', foreground: 'white', background: '#ef1ebf', texture: 'glass', material: 'glass' },
			baseScale: window.innerWidth > 500 ? 150 : 140
		});
		ready = diceBox.initialize();
		// A failure is told to the roll that waits for it
		ready.catch(() => {});
	});

	/** Roll the dice of a result and resolve once they have stopped, or a press skips them. @param {string} result - as the hub gives it */
	export async function roll(result) {
		await ready;
		// The box sized itself when it was made, and the portal may have changed size since.
		diceBox.setDimensions({ x: container.clientWidth, y: container.clientHeight });
		// The box takes the dice of a roll still going off the board for these: its result waits no longer
		land?.();
		clearTimeout(resting);
		onBoard = true;
		/** @type {() => void} */
		let mine = () => {};
		const landed = new Promise((/** @type {(v?: any) => void} */ resolve) => (land = mine = resolve));
		try {
			await Promise.race([diceBox.roll(thrown(result)), landed]);
		} finally {
			if (land === mine) {
				land = null;
				resting = setTimeout(() => (onBoard = false), RESTING_MS);
			}
		}
	}

	/** Take the dice off the board: a roll still going is over, and its result can be told. */
	function skip() {
		if (!onBoard) return;
		clearTimeout(resting);
		onBoard = false;
		land?.();
	}

	export function clear() {
		skip();
		diceBox?.clearDice();
	}
	$effect(() => {
		if (!shown) clear();
	});
</script>

<!-- A press anywhere, or Escape, skips the dice. The press does its own work too: the dice take none -->
<svelte:window onpointerdowncapture={skip} onkeydowncapture={(event) => event.key === 'Escape' && skip()} />

<div id={containerId} class="dice-container" class:on-board={onBoard && shown} bind:this={container}></div>

<style>
	/* Over the board (Portal.svelte places it) while there are dice on it. Hidden otherwise, not removed: the box measures it when a
	   roll starts. */
	.dice-container {
		inset: 0;
		position: absolute;
		overflow: hidden;
		opacity: 0;
		visibility: hidden;
		transition:
			opacity var(--dc-dur-enter) ease-out,
			visibility 0s var(--dc-dur-enter);
		/* Over the tool options too: a die that lands there is read */
		z-index: 2;
		/* The dice are only drawn: a stroke started while they roll belongs to the canvas under them. */
		pointer-events: none;
	}
	.dice-container.on-board {
		opacity: 1;
		visibility: visible;
		transition-delay: 0s;
	}
</style>
