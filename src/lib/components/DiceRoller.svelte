<script>
	import { onDestroy } from 'svelte';
	import DiceBox from '@3d-dice/dice-box-threejs';
	import { assetUrl } from './assets.js';
	import { DICE_SIZES, diceThemeOf } from './diceLooks.js';
	import { diePictures } from './diePictures.js';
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

	/** @type {DiceBox | undefined} */
	let diceBox;
	/** @type {Promise<DiceBox> | undefined} */
	let ready;

	// Pictures and rolls share initialization. Clearing the board only uses an initialized box.
	function prepareDice() {
		return (ready ??= (async () => {
			const box = new DiceBox('#' + containerId, {
				assetPath: assetUrl('/dice/'),
				theme_customColorset: { ...diceThemeOf(null) }
			});
			await box.initialize();
			return (diceBox = box);
		})());
	}

	/** The shapes of the dice, by size: the box makes each once. @type {Record<number, object>} */
	const shapes = {};

	/** The box's materials. Its own metal mirrors a room it has not got, and comes out near black: the brushed picture on it makes it metal. */
	const MATERIALS = /** @type {Record<string, string>} */ ({ glass: 'glass', metal: 'glass', plastic: 'none' });

	/** The box's colours for a theme. @param {DiceBox} box @param {any} theme */
	async function colourSet(box, theme) {
		const { size, ...look } = diceThemeOf(theme);
		const set = await box.DiceColors.makeColorSet({ ...look, name: Object.values(look).join(' ') });
		// The box keeps one texture for all looks that use it, and the material on that: each look has its own here
		return { ...set, texture: { ...set.texture, material: MATERIALS[look.material] } };
	}
	/** The next dice are drawn as this theme says. @param {DiceBox} box @param {any} theme */
	async function dress(box, theme) {
		box.DiceFactory.applyColorSet(await colourSet(box, theme));
		const { size } = diceThemeOf(theme);
		const scale = window.innerWidth > 500 ? DICE_SIZES[size].wide : DICE_SIZES[size].narrow;
		box.DiceFactory.baseScale = scale;
		box.DiceFactory.geometries = shapes[scale] ??= {};
	}

	/** @type {ReturnType<typeof diePictures> | undefined} */
	let pictures;
	/** The address of a picture of one of the dice in a theme. @param {string} type - `d4` to `d100` @param {any} theme */
	export async function picture(type, theme) {
		const box = await prepareDice();
		return (pictures ??= diePictures(box, (look) => colourSet(box, look))).of(type, theme);
	}
	onDestroy(() => pictures?.close());

	/**
	 * Roll the dice of a result and resolve once they have stopped, or a press skips them.
	 * @param {string} result - as the hub gives it
	 * @param {any} [theme] - the roller's, as it was sent; missing: the Portal's own dice
	 */
	export async function roll(result, theme) {
		const box = await prepareDice();
		await dress(box, theme);
		if (!shown) return;
		// The box sized itself when it was made, and the portal may have changed size since.
		box.setDimensions({ x: container.clientWidth, y: container.clientHeight });
		// The box takes the dice of a roll still going off the board for these: its result waits no longer
		land?.();
		clearTimeout(resting);
		onBoard = true;
		/** @type {() => void} */
		let mine = () => {};
		const landed = new Promise((/** @type {(v?: any) => void} */ resolve) => (land = mine = resolve));
		try {
			await Promise.race([box.roll(thrown(result)), landed]);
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
