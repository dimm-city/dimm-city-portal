<script>
	import { createEventDispatcher, onMount } from 'svelte';
	import DiceBox from '@3d-dice/dice-box-threejs';
	import { assetUrl } from './assets.js';
	import { thrown } from './rolls.js';
	const dispatcher = createEventDispatcher();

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
	/**
	 * @typedef {Object} Props
	 * @property {string} [diceSize]
	 * @property {boolean} [shown] false away from a table: the layer is hidden and its dice cleared
	 */

	/** @type {Props} */
	let { diceSize = 'medium', shown = true } = $props();

	// $: diceSizeModifier = diceSize === 'large' ? 90 : diceSize === 'medium' ? 50 : 0;
	// $: scale = diceSizeModifier + (window.innerWidth > 500 ? 100 : 90);

	/**
	 * @type {DiceBox}
	 */
	let diceBox;

	let defaultDiceConfig = {
		assetPath: '/dice/', // Replaced with the `assetsBase` version when the dice box is created.
		sounds: false,
		volume: 100,
		sound_dieMaterial: 'plastic',
		theme_customColorset: {
			name: 'pink',
			foreground: 'white',
			background: '#ef1ebf',
			texture: 'glass',
			description: 'Default pink dice',
			material: 'glass',
			scale: 0
		},
		theme_colorset: 'pink',
		baseScale: 110,
		strength: 1,
		onRollComplete: (/** @type {any} */ result) => dispatcher('rollCompleted', result)
	};

	function initDiceBox() {
		if (diceBox) return;
		let diceSizeModifier = diceSize === 'large' ? 90 : diceSize === 'medium' ? 50 : 0;
		let scale = diceSizeModifier + (window.innerWidth > 500 ? 100 : 90);
		defaultDiceConfig.baseScale = scale;
		defaultDiceConfig.assetPath = assetUrl('/dice/');
		console.log('Initializing dice box...', defaultDiceConfig);
		diceBox = new DiceBox('#' + containerId, defaultDiceConfig);
		diceBox.initialize();
		//}
	}
	// This function will be called from the main component to roll the dice
	/**
	 * @param {any} result
	 * @param {{ name: string; }} diceTheme
	 * @param {any} diceId
	 */
	export async function roll(result, diceTheme, diceId) {
		initDiceBox();

		if (!diceTheme) diceTheme = defaultDiceConfig.theme_customColorset;

		let diceSizeModifier =
			diceSize === 'x-large' ? 130 : diceSize === 'large' ? 90 : diceSize === 'medium' ? 50 : 0;
		// eslint-disable-next-line no-unused-vars
		let scale = diceSizeModifier + (window.innerWidth > 500 ? 100 : 90);
		// Roll the dice associated with the specific player's result
		console.log('Rolling', result, diceTheme, diceId);

		// Update the theme
		diceTheme.name += new Date().getTime().toString();
		//FIXME: figure out scaling dice properly
		//diceTheme.scale = scale;
		diceBox.theme_customColorset = diceTheme;
		//diceBox.DiceFactory.updateConfig({baseScale: scale, scale: true});
		// The box sized itself when it was made, and the portal may have changed size since.
		diceBox.setDimensions({ x: container.clientWidth, y: container.clientHeight });
		await diceBox.loadTheme(diceTheme);
		await diceBox.resizeWorld();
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
		if (diceBox) diceBox.clearDice();
	}
	onMount(() => {
		initDiceBox();
	});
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
