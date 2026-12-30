<script>
	// The table's bar: the scene, the tools, and the panels and people of the table. One line on a wide window; two where it is
	// narrow, and on a phone the panels stand in the bar at the bottom of the screen (PanelTabs).
	import { isHost, playStopped, sessionName } from '../PortalStore.js';
	import PanelTabs from '../PanelTabs.svelte';
	import ScenePicker from '../ScenePicker.svelte';
	import TableMenu from '../TableMenu.svelte';
	import BarButton from './BarButton.svelte';
	import { keysToBoard } from './tools.js';
	import { attach } from '../attach.js';

	/**
	 * @type {{
	 *   settings: import('./tools.js').ToolSettings, board: ReturnType<typeof import('./Editor.js').createPortalEditor>,
	 *   openSceneFile: () => void, addPicture: () => void, strip: '' | 'token' | 'map'
	 * }} `strip`: the options that are open in place of the tool's
	 */
	let { settings, board, openSceneFile, addPicture, strip = $bindable() } = $props();
	const { controls, tokens } = $derived(board);
	const tool = $derived(settings.tool);
	const toggleToken = () => (strip = strip === 'token' ? '' : 'token');

	/** The host's, in groups: move about, draw on the board, hide parts of it and show the way. @type {{ name: import('./tools.js').ToolName, label: string, icon: string }[][]} */
	const TOOLS = [
		[
			{ name: 'select', label: 'Select', icon: 'cursor' },
			{ name: 'pan', label: 'Pan', icon: 'arrows-move' }
		],
		[
			{ name: 'pen', label: 'Pen', icon: 'pencil' },
			{ name: 'eraser', label: 'Eraser', icon: 'eraser' },
			{ name: 'text', label: 'Text', icon: 'type' }
		],
		[
			{ name: 'fog', label: 'Fog of war', icon: 'cloud-fog' },
			{ name: 'point', label: 'Point and measure', icon: '' }
		]
	];

	/** @param {import('./tools.js').ToolName} name */
	function choose(name) {
		strip = '';
		controls.choose(name);
	}
</script>

<!-- The sprite's ruler is a solid block among outlines -->
{#snippet ruler()}
	<svg viewBox="0 0 16 16" width="1.25em" height="1.25em" fill="none" stroke="currentColor" aria-hidden="true"><path d="M1.5 11 11 1.5 14.5 5 5 14.5ZM3.9 8.6l1.6 1.6M6.25 6.25l2.2 2.2M8.6 3.9l1.6 1.6" /></svg>
{/snippet}

<div class="bar" data-dc-focus-bar>
	<div class="start">
		{#if $isHost}<ScenePicker {board} {openSceneFile} onmap={() => (strip = 'map')} />{:else}<strong>{$sessionName}</strong>{/if}
	</div>
	{#if $isHost}
		<div class="tools" role="toolbar" aria-label="Tools" {...attach(keysToBoard)}>
			{#each TOOLS as group, i (i)}
				<div>
					{#each group as { name, label, icon } (name)}
						<BarButton name={label} {icon} children={name === 'point' ? ruler : undefined} pressed={$tool === name} disabled={$playStopped && name !== 'pan'} onclick={() => choose(name)} />
					{/each}
				</div>
			{/each}
			<div>
				<BarButton name="Add a token" icon="person-circle" expanded={strip === 'token'} disabled={$playStopped} onclick={toggleToken} />
				<BarButton name="Add a picture" icon="image" disabled={$playStopped} onclick={addPicture} />
			</div>
		</div>
	{/if}
	<div class="end">
		{#if !$isHost}
			<div {...attach(keysToBoard)}>
				<BarButton name="Point and measure" children={ruler} pressed={$tool === 'point'} disabled={$playStopped} onclick={() => choose($tool === 'point' ? 'pan' : 'point')} />
			</div>
		{/if}
		{#if tokens}<BarButton name="Player token" icon="person-circle" expanded={strip === 'token'} disabled={$playStopped} onclick={toggleToken} />{/if}
		<div class="panels"><PanelTabs /></div>
		<TableMenu />
	</div>
</div>

<style>
	.bar {
		position: relative;
		z-index: 4;
		display: grid;
		/* The tools start in one place, whatever the scene is called */
		grid-template-columns: calc(var(--portal-tools-start) - var(--dc-space-sm)) auto minmax(0, 1fr);
		/* A player has no tools: their table's name has the room */
		&:not(:has(> .tools)) {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		align-items: center;
		min-block-size: 3.5rem;
		padding: var(--dc-space-xs) var(--dc-space-sm);
		background: var(--portal-panel);
	}
	/* Its edge over the board is the frame's bright line */
	.bar::after {
		content: '';
		position: absolute;
		inset: auto 0 0;
		block-size: 2px;
		background: var(--dcg-frame-border);
		pointer-events: none;
	}
	.start {
		min-width: 0;
		padding-inline-end: var(--dc-space-sm);
	}
	strong {
		display: block;
		overflow: hidden;
		padding-inline: var(--dc-space-sm);
		color: var(--dc-text-strong);
		font: var(--dcg-type-panel-title);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tools,
	.tools > div,
	.end {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	/* A line between one group and the next */
	.tools > div + div {
		margin-inline-start: var(--dc-space-sm);
		padding-inline-start: var(--dc-space-sm);
		border-inline-start: var(--dc-hairline-width) solid var(--dcg-line);
	}
	.panels {
		display: flex;
		gap: 2px;
	}
	.end {
		justify-content: flex-end;
	}
	/* Two lines: the tools have the second */
	@container portal (max-width: 61.5em) {
		.bar {
			grid-template-columns: minmax(0, 1fr) auto;
			row-gap: var(--dc-space-xs);
		}
		.tools {
			grid-area: 2 / 1 / 3 / -1;
		}
	}
	/* A phone on its side: one line after all, which leaves the board more of its height */
	@media (max-height: 30rem) {
		@container portal (52em <= width <= 61.5em) {
			.bar {
				--bar-button: 2.5rem;
				grid-template-columns: minmax(0, 1fr) auto auto;
				column-gap: var(--dc-space-sm);
			}
			.tools {
				grid-area: auto;
			}
		}
	}
	@container portal (max-width: 37.5em) {
		.panels {
			display: none;
		}
		/* Every tool in one row, on the narrowest phone and with large text too */
		.tools {
			margin-inline: calc(-1 * var(--dc-space-sm));
			> div {
				display: contents;
			}
			:global(button) {
				flex: 1 1 0;
				min-width: 0;
			}
			/* Their names too stay inside it */
			> div:nth-child(-n + 2) :global(.name) {
				justify-self: start;
			}
			> div:nth-child(n + 3) :global(.name) {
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
