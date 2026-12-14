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

<div class="fog-menu" data-dc-focus-room>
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
		gap: var(--dc-space-sm);
		/* No wider than js-draw's menu panel, at any text size */
		min-width: min(14rem, 100%);
		max-width: 100%;
		/* With large text the menu can be taller than the room under the toolbar (its real height, so a
		   button's name stays clear above the menu): it scrolls */
		max-height: calc(100svh - var(--portal-toolbar-bottom, 150px) - 6rem);
		overflow-y: auto;
		touch-action: pan-y;
		/* Room beside the controls for their focus marks (above and below: data-dc-focus-room) */
		padding-inline: max(var(--dc-space-xs), var(--dc-focus-room));
		font: var(--dc-type-small);
	}
	fieldset {
		display: flex;
		gap: var(--dc-space-md);
		margin: 0;
		padding: 0;
		border: none;
	}
	legend {
		padding: 0;
		margin-bottom: var(--dc-space-xs);
	}
	.width {
		display: flex;
		flex-direction: column;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-space-sm);
	}
	.actions button {
		padding: var(--dc-space-sm) var(--dc-space-md);
		font-family: var(--font-header);
		letter-spacing: var(--spacing-letter);
		/* js-draw's menu-button size (Editor.css, which this rule outranks), shrinking with a narrow
		   screen at large text */
		font-size: min(0.8rem, 6cqi);
		color: var(--dc-link);
		border: 1px solid currentColor;
		border-radius: var(--dc-card-radius);
		opacity: 0.85;
		cursor: pointer;
		transition: opacity var(--dc-dur-state) ease-in-out;
	}
	.actions button:hover:not(:disabled) {
		opacity: 1;
		/* The border stays (the editor's hover rule would make it transparent) */
		border-color: currentColor;
	}
	.help {
		margin: 0;
		font-size: var(--dc-size-1);
		color: var(--dc-text-muted);
	}
</style>
