<script>
	import { changeFog } from '../PortalStore.js';
	import { ask } from '../confirm.js';
	let { tool, overlay, hideDropdown } = $props();

	let mode = $state('paint');
	let width = $state(60);
	let hidden = $state(false);

	$effect(() => {
		tool.mode = mode;
		tool.width = width;
	});
	$effect(() => overlay.setHidden(hidden));

	/** Do something to the fog and close the menu, which covers the map. @param {Parameters<typeof changeFog>} change */
	function act(...change) {
		hideDropdown?.();
		changeFog(...change);
	}

	function clear() {
		ask('Clear all the fog for everyone?', 'Clear Fog', 'Cancel').then((yes) => yes && act('fogClear'));
	}
</script>

<div class="fog-menu">
	<fieldset>
		<legend>Brush</legend>
		<label data-dc-focus="within"><input type="radio" name="fog-mode" value="paint" bind:group={mode} /> Hide</label>
		<label data-dc-focus="within"><input type="radio" name="fog-mode" value="erase" bind:group={mode} /> Reveal</label>
	</fieldset>
	<label class="width" data-dc-focus="within">
		Brush width
		<input type="range" min="10" max="400" step="5" bind:value={width} />
	</label>
	<div class="actions">
		<button data-dc-focus type="button" onclick={() => act('fogAdd', { op: 'cover' })}>Cover all</button>
		<button data-dc-focus type="button" onclick={() => act('fogUndo')}>Undo fog</button>
		<button data-dc-focus type="button" onclick={clear}>Clear fog</button>
	</div>
	<label data-dc-focus="within"><input type="checkbox" bind:checked={hidden} /> Hide fog on my screen</label>
	<p class="help">
		Fog hides things on screen. Every player's browser still receives the whole canvas, so a player who opens
		developer tools can see under the fog.
	</p>
</div>

<style>
	.fog-menu {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		/* No wider than the window allows, at any text size */
		min-width: min(14rem, 80svw);
		max-width: 80svw;
		/* With large text the menu can be taller than the room under the toolbar (four rows at 320 px): it scrolls */
		max-height: calc(100svh - 300px);
		overflow-y: auto;
		touch-action: pan-y;
		/* Room inside the scroller for the focus marks round its buttons */
		padding: max(0.25rem, var(--dc-focus-room));
		font-size: 0.85rem;
	}
	fieldset {
		display: flex;
		gap: 1rem;
		margin: 0;
		padding: 0;
		border: none;
	}
	legend {
		padding: 0;
		margin-bottom: 0.25rem;
	}
	.width {
		display: flex;
		flex-direction: column;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.actions button {
		padding: 0.4rem 0.8rem;
		font-family: var(--font-header);
		/* The label shrinks with a narrow screen at large text (unchanged at the default text size) */
		font-size: min(1em, 6cqi);
		color: var(--color-accent-two);
		border: 1px solid currentColor;
		border-radius: var(--border-radius);
		opacity: 0.85;
		cursor: pointer;
		transition: opacity var(--transition-speed) ease-in-out;
	}
	.actions button:hover:not(:disabled) {
		opacity: 1;
		/* The link colour's glow, the same hue as the label, and the border stays (the editor's hover rule
		   would make it transparent) */
		box-shadow: var(--shadow-accent-two);
		border-color: currentColor;
	}
	.help {
		margin: 0;
		font-size: 0.75rem;
		color: var(--color-primary-text-muted);
	}
</style>
