<script>
	// The table's bar: the scene, the tools, and the panels and people of the table. One line on a wide window; two where it is
	// narrow, and on a phone the panels stand in the bar at the bottom of the screen (PanelTabs). A board on its own has no scene to
	// pick and nobody at it: its bar is the tools in one row, the map among what is put on the board, and Save at its end.
	import { tick } from 'svelte';
	import { alone, isHost, playStopped, sessionName } from '../PortalStore.js';
	import PanelTabs from '../PanelTabs.svelte';
	import ScenePicker from '../ScenePicker.svelte';
	import TableMenu from '../TableMenu.svelte';
	import BarButton from './BarButton.svelte';
	import { keysToBoard, toolsFor } from './tools.js';
	import { attach, click } from '../attach.js';
	import { Button } from '@dimm-city/ui';

	/**
	 * @type {{
	 *   settings: import('./tools.js').ToolSettings, board: ReturnType<typeof import('./Editor.js').createPortalEditor>,
	 *   openSceneFile: () => void, openMap: () => void, addPicture: () => void, save?: () => void, strip: '' | 'token' | 'map'
	 * }} `strip`: the options that are open in place of the tool's; `save`: a board on its own is handed back
	 */
	let { settings, board, openSceneFile, openMap, addPicture, save, strip = $bindable() } = $props();
	const { controls, tokens } = $derived(board);
	const tool = $derived(settings.tool);
	const tools = $derived(toolsFor($alone));
	async function toggleToken() {
		if (strip === 'token') return void (strip = '');
		// A tool with options of its own is put down: closed with them, the row opens after that
		controls.choose($isHost ? 'select' : 'pan');
		await tick();
		strip = 'token';
	}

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

<div class="bar" class:alone={$alone} data-dc-focus-bar>
	{#if !$alone}
		<div class="start float">
			{#if $isHost}<ScenePicker {board} {openSceneFile} {openMap} />{:else}<strong>{$sessionName}</strong>{/if}
		</div>
	{/if}
	{#if $isHost}
		<div class="tools float" role="toolbar" aria-label="Tools" {...attach(keysToBoard)}>
			{#each tools as group, i (i)}
				<div>
					{#each group as { name, label, icon, also } (name)}
						<BarButton name={label} key={String(tools.flat().findIndex((one) => one.name === name) + 1)} {also} {icon} children={name === 'point' ? ruler : undefined} pressed={$tool === name && strip !== 'token'} disabled={$playStopped && name !== 'pan'} labelled={$alone} onclick={() => choose(name)} />
					{/each}
				</div>
			{/each}
			<div>
				{#if $alone}<BarButton name="Map" icon="map" expanded={strip === 'map'} labelled onclick={openMap} />{/if}
				<BarButton name={$alone ? 'Token' : 'Add a token'} icon="person-circle" expanded={strip === 'token'} disabled={$playStopped} labelled={$alone} onclick={toggleToken} />
				<BarButton name={$alone ? 'Picture' : 'Add a picture'} icon="image" disabled={$playStopped} labelled={$alone} onclick={addPicture} />
			</div>
		</div>
	{/if}
	<div class="end">
		{#if $alone && save}<Button {...click(save)}>Save</Button>{/if}
		{#if !$isHost}
			<div class="mine float" {...attach(keysToBoard)}>
				<BarButton name="Point and measure" children={ruler} pressed={$tool === 'point'} disabled={$playStopped} onclick={() => choose($tool === 'point' ? 'pan' : 'point')} />
				{#if tokens}<BarButton name="Player token" icon="person-circle" expanded={strip === 'token'} disabled={$playStopped} onclick={toggleToken} />{/if}
			</div>
		{/if}
		{#if !$alone}
			<div class="dice float"><PanelTabs dice /></div>
			<div class="table float">
				<div class="panels"><PanelTabs dice={false} /></div>
				<TableMenu />
			</div>
		{/if}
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
	/* A board on its own: the tools, then Save at the bar's end */
	.bar.alone {
		grid-template-columns: minmax(0, 1fr) auto;
		column-gap: var(--dc-space-sm);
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
	.panels,
	.mine,
	.table {
		display: flex;
		align-items: center;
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
		/* A board on its own keeps its one line while the tools and Save fit it */
		.bar.alone .tools {
			grid-area: auto;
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
				> div + div {
					margin-inline-start: var(--dc-space-xs);
					padding-inline-start: var(--dc-space-xs);
				}
			}
			/* The scene's name has the room */
			.start :global(.current > svg:first-child) {
				display: none;
			}
		}
	}
	@container portal (max-width: 37.5em) {
		.panels,
		.dice {
			display: none;
		}
		/* A board on its own on a phone: Save on its own line, at its end, then the tools across the window */
		.bar.alone {
			grid-template-columns: minmax(0, 1fr);
			.end {
				grid-row: 1;
			}
			.tools {
				grid-row: 2;
			}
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
	@container portal (min-width: 80em) {
		:global(.free) > .bar > .start[class] {
			max-inline-size: 16rem;
		}
	}
	/* Over the map: the scene at its corner and under it the tools, the dice in the corner at their foot, and the panels opposite */
	:global(.free) > .bar {
		display: block;
		min-block-size: 0;
		padding: 0;
		background: none;
		pointer-events: none;
		&::after {
			content: none;
		}
		.end {
			display: contents;
		}
		.float {
			position: absolute;
			pointer-events: auto;
		}
		.start {
			inset: var(--dc-space-sm) auto auto var(--dc-space-sm);
			/* Its list opens over the tools */
			z-index: 1;
			max-inline-size: min(24rem, 100% - 17rem);
			min-block-size: calc(var(--dc-target-min) + 2px);
			display: grid;
			align-items: center;
		}
		.tools,
		.mine,
		.dice {
			--bar-mark: inset var(--dc-pick-edge) 0 var(--portal-on-edge);
		}
		/* A lit button leaves its plate's cut corners cut */
		:is(.mine, .dice, .tools > div:first-child, .panels) :global(button:first-child),
		.start :global(.current) {
			--cut-start: 9px;
		}
		:is(.mine, .dice, .tools > div:last-child) :global(button:last-child),
		.start :global(.current) {
			--cut-end: 9px;
		}
		@media (forced-colors: none) {
			.float :global(:is(.current, .bar button):is([aria-pressed='true'], [aria-expanded='true'])) {
				isolation: isolate;
				background: none;
				box-shadow: none;
				&::before {
					content: '';
					position: absolute;
					inset: 0;
					z-index: -1;
					background: var(--portal-on);
					box-shadow: var(--bar-mark, inset 0 calc(-1 * var(--dc-pick-edge)) var(--portal-on-edge));
					clip-path: polygon(
						var(--cut-start, 0px) 0,
						100% 0,
						100% calc(100% - var(--cut-end, 0px)),
						calc(100% - var(--cut-end, 0px)) 100%,
						0 100%,
						0 var(--cut-start, 0px)
					);
				}
			}
		}
		.tools,
		.mine {
			inset: calc(var(--floats) + var(--dc-space-xs)) auto auto var(--dc-space-sm);
			flex-direction: column;
			gap: 0;
		}
		.tools > div {
			flex-direction: column;
			gap: 0;
			& + div {
				margin: 0;
				padding: 0;
				border-inline-start: 0;
				border-block-start: var(--dc-hairline-width) solid var(--dcg-line);
			}
		}
		.dice {
			inset: auto auto var(--dc-space-sm) var(--dc-space-sm);
		}
		.table {
			inset: var(--dc-space-sm) var(--dc-space-sm) auto auto;
		}
		/* Their names stand beside them, over the map */
		:is(.tools, .mine, .dice) :global(.name) {
			inset: 50% auto auto calc(100% + var(--dc-space-sm));
			translate: 0 -50%;
		}
	}
</style>
