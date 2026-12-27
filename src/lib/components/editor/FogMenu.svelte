<script>
	import { Button, PickOne, Range, Switch } from '@dimm-city/ui';
	import { click } from '../attach.js';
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
		ask({ title: 'Clear the fog?', message: 'The whole board is shown to everyone.', yes: 'Clear fog' }).then((yes) => yes && act('fogClear'));
	}
</script>

<div class="fog-menu" data-dc-focus-room>
	<PickOne
		legend="Brush"
		options={[
			{ value: 'paint', label: 'Hide' },
			{ value: 'erase', label: 'Reveal' }
		]}
		bind:value={mode}
	/>
	<Range label="Brush width" min={10} max={400} step={5} bind:value={width} />
	<div class="actions">
		<Button variant="outline" {...click(() => act('fogAdd', { op: 'cover' }))}>Cover all</Button>
		<Button variant="outline" {...click(() => act('fogUndo'))}>Undo fog</Button>
		<Button variant="outline" {...click(clear)}>Clear fog</Button>
	</div>
	<Switch label="Hide fog on my screen" bind:checked={hidden} />
	<p class="help">
		Fog hides things on screen. Every player’s browser still receives the whole board, so a player who opens
		developer tools can see under the fog.
	</p>
</div>

<style>
	.fog-menu {
		display: flex;
		flex-direction: column;
		gap: var(--dc-space-md);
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
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-button-row-gap);
		/* The library's own knob for a narrow row: two of the three buttons fit a phone's menu side by side */
		--dc-button-padding-inline: var(--dc-space-sm);
	}
	.help {
		margin: 0;
		color: var(--dc-text-muted);
	}
</style>
