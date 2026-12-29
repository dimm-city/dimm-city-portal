<script>
	// The options of the tool in hand, one row under the bar: each is one press. Nothing stands here for a tool that has none.
	import { changeFog, editor, player, playStopped } from '../PortalStore.js';
	import { ask } from '../confirm.js';
	import BarButton from './BarButton.svelte';
	import { COLOURS, ERASER_WIDTHS, FOG_WIDTHS, PEN_WIDTHS, SHAPES, TEXT_SIZES } from './tools.js';

	/**
	 * @type {{
	 *   settings: import('./tools.js').ToolSettings, controls: import('./tools.js').BoardControls,
	 *   tokens: import('./tokens.js').TokenController | null, tokenOpen: boolean, ontoken: () => void
	 * }} `tokens`: a player's own token; `tokenOpen`: its options are asked for; `ontoken`: they are done with
	 */
	let { settings, controls, tokens, tokenOpen, ontoken } = $props();

	const { tool, pen, eraser, text, fog } = $derived(settings);
	const selection = $derived(controls.selection);
	const preview = $derived(tokens?.preview);
	let explained = $state(false);

	async function clearFog() {
		if (await ask({ title: 'Clear the fog?', message: 'The whole board is shown to everyone.', yes: 'Clear fog' })) changeFog('fogClear');
	}
	// The token is selected then, and its keys (arrows, Delete) are the board's
	async function placeToken() {
		ontoken();
		await tokens?.placeOrSelect();
		$editor?.focus();
	}
	async function chooseToken() {
		if (!(await tokens?.chooseImage())) return;
		ontoken();
		$editor?.focus();
	}
</script>

{#snippet colours(/** @type {string | null} */ now, /** @type {(value: string) => void} */ onpick)}
	<div class="group colours" role="group" aria-label="Colour">
		{#each COLOURS as { name, value } (value)}
			<BarButton {name} swatch={value} pressed={now === value} onclick={() => onpick(value)} />
		{/each}
		<!-- Any other colour, from the device's own picker -->
		<label class="other" data-dc-focus="within" title="Another colour">
			<input type="color" aria-label="Another colour" value={now ?? '#ffffff'} onchange={(event) => onpick(event.currentTarget.value)} />
			<span class="swatch" class:chosen={now && !COLOURS.some((c) => c.value === now)} style:--picked={now}></span>
		</label>
	</div>
{/snippet}

{#snippet sizes(/** @type {string} */ label, /** @type {{ name: string, value: number }[]} */ all, /** @type {number} */ now, /** @type {(value: number) => void} */ onpick)}
	<div class="group" role="group" aria-label={label}>
		{#each all as { name, value }, i (value)}
			<BarButton {name} pressed={now === value} onclick={() => onpick(value)}><span class="dot" style:--dot="{6 + i * 5}px"></span></BarButton>
		{/each}
	</div>
{/snippet}

{#snippet words(/** @type {string} */ label, /** @type {() => void} */ onclick, /** @type {boolean | undefined} */ pressed = undefined)}
	<button type="button" class="words" aria-pressed={pressed} data-dc-focus {onclick}>{label}</button>
{/snippet}

{#if $playStopped}
	<!-- Nothing can be drawn or placed -->
{:else if tokenOpen && tokens}
	<div class="options token" role="group" aria-label="Player token">
		<img src={$preview} alt="Your token" />
		<!-- One token to a player: once it is on the board the button finds it there -->
		{@render words($player?.tokenComponentId ? 'Select my token' : 'Place my token', placeToken)}
		{@render words('Choose a picture', chooseToken)}
	</div>
{:else if $tool === 'pen'}
	<div class="options" role="group" aria-label="Pen">
		<div class="group" role="group" aria-label="Shape">
			{#each SHAPES as { id, name, icon } (id)}
				<BarButton {name} {icon} pressed={$pen.shape === id} onclick={() => ($pen.shape = id)} />
			{/each}
		</div>
		{@render sizes('Width', PEN_WIDTHS, $pen.width, (width) => ($pen.width = width))}
		{@render colours($pen.colour, (colour) => ($pen.colour = colour))}
	</div>
{:else if $tool === 'eraser'}
	<div class="options" role="group" aria-label="Eraser">{@render sizes('Width', ERASER_WIDTHS, $eraser, (width) => ($eraser = width))}</div>
{:else if $tool === 'text'}
	<div class="options" role="group" aria-label="Text">
		{@render sizes('Size', TEXT_SIZES, $text.size, (size) => ($text.size = size))}
		{@render colours($text.colour, (colour) => ($text.colour = colour))}
	</div>
{:else if $tool === 'fog'}
	<div class="options" role="group" aria-label="Fog of war">
		<div class="group" role="group" aria-label="Brush">
			{@render words('Hide', () => ($fog.mode = 'paint'), $fog.mode === 'paint')}
			{@render words('Reveal', () => ($fog.mode = 'erase'), $fog.mode === 'erase')}
		</div>
		{@render sizes('Brush width', FOG_WIDTHS, $fog.width, (width) => ($fog.width = width))}
		<div class="group">
			{@render words('Cover all', () => changeFog('fogAdd', { op: 'cover' }))}
			{@render words('Clear fog', clearFog)}
			{@render words('Undo fog', () => changeFog('fogUndo'))}
		</div>
		<div class="group">
			<BarButton name="Hide fog on my screen" icon="eye-slash" pressed={$fog.hidden} onclick={() => ($fog.hidden = !$fog.hidden)} />
			<BarButton name="How safe is fog?" icon="question-lg" expanded={explained} onclick={() => (explained = !explained)} />
		</div>
		{#if explained}<p>Fog only hides the map on screen. A player who knows how can still find what is under it.</p>{/if}
	</div>
{:else if $tool === 'select' && tokens === null && $selection.count}
	<div class="options" role="group" aria-label="Selection">
		{#if $selection.colour}{@render colours($selection.colour, controls.colourSelection)}{/if}
		<div class="group">
			<BarButton name="Duplicate" icon="copy" onclick={controls.duplicateSelection} />
			<BarButton name="Send to back" icon="layer-backward" onclick={controls.sendSelectionToBack} />
			<BarButton name="Delete" icon="trash3" onclick={controls.deleteSelection} />
		</div>
	</div>
{/if}

<style>
	.options {
		--bar-button: 2.25rem;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--dc-space-xs) var(--dc-space-md);
		/* Its first button under the tools' first */
		padding: var(--dc-space-xs) var(--dc-space-sm) var(--dc-space-xs) 0;
		margin-inline-end: var(--dc-space-sm);
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
		border-block-start: 0;
		background: var(--portal-panel);
		font: var(--dc-type-small);
		pointer-events: auto;
	}
	@media (pointer: coarse) {
		.options {
			--bar-button: var(--dc-target-min);
		}
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
	}
	/* All in one row, the narrowest phone too */
	.colours {
		display: grid;
		grid-template-columns: repeat(9, minmax(0, var(--bar-button)));
		> :global(*) {
			inline-size: 100%;
		}
	}
	.words {
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		position: relative;
		min-block-size: var(--bar-button);
		padding-inline: var(--dc-space-sm);
		color: var(--dc-text-body);
		white-space: nowrap;
	}
	.words[aria-pressed='true'] {
		background: var(--dc-accent);
		color: var(--dc-text-on-accent);
	}
	@media (hover: hover) {
		.words:not([aria-pressed='true']):hover {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
			color: var(--dc-text-strong);
		}
	}
	.swatch {
		width: 1.25rem;
		height: 1.25rem;
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
	}
	.swatch.chosen {
		outline: 2px solid var(--dc-accent);
		outline-offset: 2px;
	}
	.other {
		position: relative;
		display: grid;
		place-items: center;
		inline-size: var(--bar-button);
		block-size: var(--bar-button);
	}
	.other .swatch {
		background: conic-gradient(#e5383b, #ffd60a, #2fb457, #2f9bff, #a855f7, #e5383b);
	}
	.other .swatch.chosen {
		background: var(--picked);
	}
	.other input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		padding: 0;
		border: 0;
		opacity: 0;
		cursor: pointer;
	}
	.dot {
		width: var(--dot);
		height: var(--dot);
		border-radius: 50%;
		background: currentColor;
	}
	img {
		width: 2.25rem;
		height: 2.25rem;
		object-fit: contain;
	}
	p {
		flex-basis: 100%;
		max-width: 60ch;
		padding: var(--dc-space-xs) var(--dc-space-sm);
		color: var(--dc-text-muted);
	}
	/* Large text on a phone: one line that moves sideways, so that the board is left to draw on */
	@container portal (max-width: 18em) {
		.options {
			flex-wrap: nowrap;
			max-width: calc(100% - 2 * var(--dc-space-sm));
			overflow-x: auto;
			scrollbar-width: thin;
			> * {
				flex: none;
			}
		}
		.colours {
			grid-template-columns: repeat(9, var(--bar-button));
		}
		p {
			max-width: 80cqi;
		}
	}
	@media (forced-colors: active) {
		.swatch {
			forced-color-adjust: none;
		}
		.words[aria-pressed='true'] {
			forced-color-adjust: none;
			background: Highlight;
			color: HighlightText;
		}
	}
</style>
