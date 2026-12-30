<script>
	// The table's bar: the scene, the tools, and the panels and people of the table. One line on a wide window; two where it is
	// narrow, and on a phone the panels stand in the bar at the bottom of the screen (PanelTabs).
	import { editor, isHost, playStopped, sessionName } from '../PortalStore.js';
	import PanelTabs from '../PanelTabs.svelte';
	import ScenePicker from '../ScenePicker.svelte';
	import TableMenu from '../TableMenu.svelte';
	import BarButton from './BarButton.svelte';

	/**
	 * @type {{
	 *   settings: import('./tools.js').ToolSettings, board: ReturnType<typeof import('./Editor.js').createPortalEditor>,
	 *   openSceneFile: () => void, addPicture: () => void, strip: '' | 'token' | 'map'
	 * }} `strip`: the options that are open in place of the tool's
	 */
	let { settings, board, openSceneFile, addPicture, strip = $bindable() } = $props();
	const { controls, tokens } = $derived(board);
	const tool = $derived(settings.tool);
	const { canUndo, canRedo } = $derived(controls);
	const toggleToken = () => (strip = strip === 'token' ? '' : 'token');

	/** The host's, in the order they come in use: move about, draw on the board, hide parts of it. @type {{ name: import('./tools.js').ToolName, label: string, icon: string }[]} */
	const TOOLS = [
		{ name: 'select', label: 'Select', icon: 'cursor' },
		{ name: 'pan', label: 'Pan', icon: 'arrows-move' },
		{ name: 'pen', label: 'Pen', icon: 'pencil' },
		{ name: 'eraser', label: 'Eraser', icon: 'eraser' },
		{ name: 'text', label: 'Text', icon: 'type' },
		{ name: 'fog', label: 'Fog of war', icon: 'cloud-fog' },
		{ name: 'point', label: 'Point and measure', icon: 'rulers' }
	];

	/** @param {MouseEvent} event @param {import('./tools.js').ToolName} name */
	function choose(event, name) {
		strip = '';
		controls.choose(name);
		// Chosen with the pointer, the tool's keys (arrows, Delete, the wheel) reach the board; the keyboard stays where it is
		if (event.detail) $editor?.focus();
	}
</script>

<div class="bar" data-dc-focus-bar>
	<div class="start">
		{#if $isHost}<ScenePicker {board} {openSceneFile} onmap={() => (strip = 'map')} />{:else}<strong>{$sessionName}</strong>{/if}
	</div>
	{#if $isHost}
		<div class="tools" role="toolbar" aria-label="Tools">
			{#each TOOLS as { name, label, icon } (name)}
				<BarButton name={label} {icon} pressed={$tool === name} disabled={$playStopped && name !== 'pan'} onclick={(event) => choose(event, name)} />
			{/each}
			<BarButton name="Add a token" icon="person-circle" expanded={strip === 'token'} disabled={$playStopped} onclick={toggleToken} />
			<BarButton name="Add a picture" icon="image" disabled={$playStopped} onclick={addPicture} />
			<BarButton name="Undo" icon="arrow-counterclockwise" disabled={$playStopped || !$canUndo} onclick={controls.undo} />
			<BarButton name="Redo" icon="arrow-clockwise" disabled={$playStopped || !$canRedo} onclick={controls.redo} />
		</div>
	{/if}
	<div class="end">
		{#if !$isHost}<BarButton name="Point and measure" icon="rulers" pressed={$tool === 'point'} disabled={$playStopped} onclick={(event) => choose(event, $tool === 'point' ? 'pan' : 'point')} />{/if}
		{#if tokens}<BarButton name="Player token" icon="person-circle" expanded={strip === 'token'} disabled={$playStopped} onclick={toggleToken} />{/if}
		<div class="panels"><PanelTabs /></div>
		<TableMenu />
	</div>
</div>

<style>
	.bar {
		position: relative;
		z-index: 3;
		display: grid;
		/* The tools start in one place, whatever the scene is called */
		grid-template-columns: calc(var(--portal-tools-start) - var(--dc-space-sm)) auto minmax(0, 1fr);
		/* A player has no tools: their table's name has the room */
		&:not(:has(> .tools)) {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		align-items: center;
		padding: var(--dc-space-xs) var(--dc-space-sm);
		border-block-end: var(--dc-hairline-width) solid var(--dc-border-strong);
		background: var(--portal-panel);
	}
	.start {
		min-width: 0;
	}
	strong {
		display: block;
		overflow: hidden;
		padding-inline: var(--dc-space-sm);
		color: var(--dc-text-strong);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tools,
	.end {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.panels {
		display: flex;
		gap: 2px;
	}
	.end {
		justify-content: flex-end;
	}
	/* Two lines: the tools have the second */
	@container portal (max-width: 64em) {
		.bar {
			grid-template-columns: minmax(0, 1fr) auto;
			row-gap: var(--dc-space-xs);
		}
		.tools {
			grid-area: 2 / 1 / 3 / -1;
		}
	}
	@container portal (max-width: 37.5em) {
		.panels {
			display: none;
		}
		/* Every tool in one row, on the narrowest phone and with large text too */
		.tools {
			gap: 0;
			justify-content: space-between;
			margin-inline: calc(-1 * var(--dc-space-xs));
			> :global(button) {
				flex: 0 1 auto;
				min-width: 0;
			}
			/* Their names too stay inside it */
			> :global(:nth-child(-n + 5) > .name) {
				justify-self: start;
			}
			> :global(:nth-child(n + 6) > .name) {
				justify-self: end;
			}
		}
	}
	/* Large text on a phone: the scene has a line of its own */
	@container portal (max-width: 18em) {
		.bar {
			grid-template-columns: minmax(0, 1fr);
		}
		.tools {
			grid-area: 3 / 1;
		}
		.end {
			justify-content: space-between;
			> :global(button) {
				flex: 0 1 auto;
				min-width: 0;
			}
		}
	}
</style>
