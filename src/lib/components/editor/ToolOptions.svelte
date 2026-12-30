<script>
	// The options of the tool in hand, one row under the bar: each is one press. Nothing stands here for a tool that has none.
	import { tick } from 'svelte';
	import { Switch } from '@dimm-city/ui';
	import { on } from 'svelte/events';
	import { changeFog, editor, player, playStopped } from '../PortalStore.js';
	import { attach } from '../attach.js';
	import { ask } from '../confirm.js';
	import BarButton from './BarButton.svelte';
	import { MAX_ACROSS } from './SafeImageComponent.js';
	import { COLOURS, ERASER_WIDTHS, FOG_WIDTHS, PEN_WIDTHS, SHAPES, TEXT_SIZES } from './tools.js';

	/**
	 * @type {{
	 *   settings: import('./tools.js').ToolSettings, board: ReturnType<typeof import('./Editor.js').createPortalEditor>,
	 *   addMap: () => void, strip: '' | 'token' | 'map'
	 * }} `strip`: a token's or the map's options are asked for, in place of the tool's
	 */
	let { settings, board, addMap, strip = $bindable() } = $props();

	const { controls, tokens, hostTokens } = $derived(board);
	const { tool, pen, eraser, text, fog } = $derived(settings);
	const { selection, map } = $derived(controls);
	const { squares } = $derived(map);
	const preview = $derived(tokens?.preview);
	const chosen = $derived(tokens?.chosen);
	const picture = $derived(hostTokens?.picture);

	async function clearFog() {
		if (await ask({ title: 'Reveal the whole board?', message: 'All of the fog is taken off. This can’t be undone.', yes: 'Reveal all' })) all('fogClear');
	}
	/** Hide or reveal all of it, and the brush is for the other: that is what comes next. @param {'fogAdd' | 'fogClear'} event */
	async function all(event) {
		const cover = event === 'fogAdd';
		if ((await changeFog(event, cover ? { op: 'cover' } : undefined)).ok) $fog.mode = cover ? 'erase' : 'paint';
	}
	/** The token is selected once it is there, and its keys (the arrows) are the board's. @param {() => Promise<unknown> | undefined} change */
	async function withToken(change) {
		if ((await change()) === false) return;
		strip = '';
		$editor?.focus();
	}

	// What is picked up on the board has its own options, whatever row was open
	$effect(() => {
		if ($selection.count) strip = '';
	});

	// A row that was asked for is put away with Escape too, wherever the keys are but in something that closes with it itself
	$effect(() => {
		if (!strip) return;
		return on(
			document,
			'keydown',
			(event) => {
				if (event.key !== 'Escape' || !(event.target instanceof Element) || event.target.closest('dialog, [role="menu"], .side-panel, .dice-tray, [aria-haspopup][aria-expanded="true"]')) return;
				event.stopPropagation();
				strip = '';
				$editor?.focus();
			},
			{ capture: true }
		);
	});

	/** The name of the host's next token. */
	let name = $state('');
	/** One press, one token. */
	let adding = false;
	/** @param {SubmitEvent} event */
	async function addToken(event) {
		event.preventDefault();
		if (adding) return;
		adding = true;
		await withToken(async () => hostTokens?.add(name));
		adding = false;
		if (!strip) name = '';
	}
	/** @param {Event & { currentTarget: HTMLInputElement }} event */
	function rename({ currentTarget }) {
		const typed = currentTarget.value.trim();
		if (typed && typed !== $selection.token) controls.renameToken(typed);
		else currentTarget.value = $selection.token ?? '';
	}
	/** What was typed is no number of squares. */
	let badAcross = $state(false);
	/** The number in the field, null for none, until it is set. @type {{ across: number | null } | null} */
	let counted = $state.raw(null);
	/** @param {Event & { currentTarget: HTMLInputElement }} event */
	function countAcross({ currentTarget }) {
		const typed = currentTarget.value.trim() === '' ? null : Number(currentTarget.value.replace(',', '.'));
		badAcross = false;
		counted = typed === null || (typed >= 1 && typed <= MAX_ACROSS) ? { across: typed } : null;
	}
	function setAcross() {
		badAcross = !counted;
		if (counted) map.set(counted);
		counted = null;
	}
	/** A map with a border: the squares are where the host drags a box round them, or all over the map again. */
	async function setBorder() {
		if ($squares?.part) return map.mark(null);
		await controls.markSquares();
		// The tool that is taken up after it has closed the row. Whoever gave it up is back at the map as well, unless they took up something else
		await tick();
		if ($tool === 'select' && !strip) strip = 'map';
	}
	// The host sees the squares while they are being set: as many as are typed, or the box round them
	$effect(() => controls.previewSquares($tool === 'box' || strip === 'map' ? (counted ?? { across: $squares?.across ?? null }) : null));
	/** Enter is done with a field: what was typed is taken as it is left. @param {KeyboardEvent & { currentTarget: HTMLInputElement }} event */
	const leaveOnEnter = (event) => event.key === 'Enter' && event.currentTarget.blur();
	/** So is a press on the board, before it picks up something else. @param {HTMLInputElement} field */
	const leaveOnPress = (field) => on(document, 'pointerdown', (event) => event.target !== field && field.blur(), { capture: true });
	/** @type {HTMLInputElement | undefined} */
	let acrossField = $state();
	/** Open the map's options at the number of squares, which comes first; on a phone the keys would cover the map they are counted on. */
	export async function askSquares() {
		strip = 'map';
		await tick();
		if (matchMedia('(hover: hover)').matches) acrossField?.focus();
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

{#snippet words(/** @type {string} */ label, /** @type {() => void} */ onclick, /** @type {boolean | undefined} */ pressed = undefined, /** @type {string | undefined} */ title = undefined)}
	<button type="button" class="words" aria-pressed={pressed} aria-label={title} {title} data-dc-focus {onclick}>{label}</button>
{/snippet}

{#snippet cross()}<span class="close"><BarButton name="Close" icon="x-lg" onclick={() => (strip = '')} /></span>{/snippet}

{#if $playStopped}
	<!-- Nothing can be drawn or placed -->
{:else if strip === 'token' && tokens}
	<div class="options plate players closable" role="group" aria-label="Player token">
		<img src={$preview} alt="Your token" />
		<!-- One token to a player: once it is on the board the button finds it there -->
		{@render words($player?.tokenComponentId ? 'Select my token' : 'Place my token', () => withToken(() => tokens.placeOrSelect()))}
		{@render words($chosen ? 'Change the picture' : 'Choose a picture', () => withToken(() => tokens.chooseImage()))}
		{#if $chosen}{@render words('Remove the picture', () => withToken(() => tokens.removeImage()))}{/if}
		{@render cross()}
	</div>
{:else if strip === 'token' && hostTokens}
	<form class="options plate closable" aria-label="New token" onsubmit={addToken}>
		<label class="field name">
			Name <span data-dc-focus="within"><input type="text" maxlength="60" autocomplete="off" bind:value={name} oninput={(event) => hostTokens.named(event.currentTarget.value)} {...attach((/** @type {HTMLInputElement} */ input) => input.focus())} /></span>
		</label>
		<div class="group wide">
			{#if $picture}<img src={$picture} alt="The new token" />{/if}
			{@render words($picture ? 'Change picture' : 'Choose picture', () => hostTokens.choosePicture())}
			{#if $picture}{@render words('Remove picture', () => ($picture = ''))}{/if}
		</div>
		<button type="submit" class="words do" data-dc-focus>Add token</button>
		{@render cross()}
	</form>
{:else if strip === 'map'}
	<div class="options plate closable of-scene" role="group" aria-label="Map">
		{#if $squares}
			<label class="field">
				Squares across
				<span data-dc-focus="within">
					<input
						type="text"
						inputmode="decimal"
						autocomplete="off"
						value={$squares.across ?? ''}
						aria-invalid={badAcross || undefined}
						aria-describedby={badAcross ? 'across-error' : undefined}
						oninput={countAcross}
						onchange={setAcross}
						onkeydown={leaveOnEnter}
						bind:this={acrossField}
						{...attach(leaveOnPress)}
					/>
				</span>
			</label>
			{#if badAcross}<small id="across-error" class="error plate" role="alert">Enter 1 to {MAX_ACROSS}.</small>{/if}
			<Switch label="Show squares" disabled={!(counted ?? $squares).across} bind:checked={() => $squares?.lines ?? false, (lines) => map.set({ lines })} />
			<div class="group wide">
				{@render words('Change picture', addMap)}
				{@render words($squares.part ? 'Keep border' : 'Skip border', setBorder, undefined, $squares.part ? 'Keep border: squares all over the map' : 'Skip border: no squares on the map’s border')}
				{@render words('Resize', () => (map.take(), (strip = '')), undefined, 'Resize or move the map')}
				{@render words('Remove', map.remove)}
			</div>
		{:else}
			{@const pictures = map.pictures()}
			{#if pictures.length}{@render words(pictures.length > 1 ? 'Use the largest picture as the map' : 'Use the picture as the map', () => (map.make(pictures[0]), askSquares()))}{/if}
			{@render words('Add a map', addMap)}
		{/if}
		{@render cross()}
	</div>
{:else if $tool === 'box'}
	<div class="options plate" role="group" aria-label="Map">
		<p>Drag a box round the squares, and leave the border out.</p>
		{@render words('Cancel', () => controls.choose('select'))}
	</div>
{:else if $tool === 'pen'}
	<div class="options plate" role="group" aria-label="Pen">
		<div class="group" role="group" aria-label="Shape">
			{#each SHAPES as { id, name, icon } (id)}
				<BarButton {name} {icon} pressed={$pen.shape === id} onclick={() => ($pen.shape = id)} />
			{/each}
		</div>
		{@render sizes('Width', PEN_WIDTHS, $pen.width, (width) => ($pen.width = width))}
		{@render colours($pen.colour, (colour) => ($pen.colour = colour))}
	</div>
{:else if $tool === 'eraser'}
	<div class="options plate" role="group" aria-label="Eraser">{@render sizes('Width', ERASER_WIDTHS, $eraser, (width) => ($eraser = width))}</div>
{:else if $tool === 'text'}
	<div class="options plate" role="group" aria-label="Text">
		{@render sizes('Size', TEXT_SIZES, $text.size, (size) => ($text.size = size))}
		{@render colours($text.colour, (colour) => ($text.colour = colour))}
	</div>
{:else if $tool === 'fog'}
	<div class="options plate" role="group" aria-label="Fog of war">
		<div class="group" role="group" aria-label="Brush">
			{@render words('Hide', () => ($fog.mode = 'paint'), $fog.mode === 'paint')}
			{@render words('Reveal', () => ($fog.mode = 'erase'), $fog.mode === 'erase')}
		</div>
		{@render sizes('Brush width', FOG_WIDTHS, $fog.width, (width) => ($fog.width = width))}
		<div class="group">
			{@render words('Hide all', () => all('fogAdd'))}
			{@render words('Reveal all', clearFog)}
		</div>
		<BarButton name="Look under the fog (only you)" icon="eye" pressed={$fog.hidden} onclick={() => ($fog.hidden = !$fog.hidden)} />
	</div>
{:else if $tool === 'point'}
	<div class="options plate" class:players={!hostTokens}>
		<p>
			Press to point, drag to measure.{#if $squares && !$squares.across && !hostTokens}{' '}This map has no squares, so no distance is shown.{/if}
		</p>
		{#if hostTokens && $squares && !$squares.across}{@render words('Set the squares', askSquares)}{/if}
	</div>
{:else if $tool === 'select' && tokens === null && $selection.count}
	<div class="options plate" role="group" aria-label="Selection">
		{#if $selection.map}
			{@render words('Done', controls.clearSelection)}
		{:else}
			{#if $selection.colour}{@render colours($selection.colour, controls.colourSelection)}{/if}
			{#if $selection.token !== null}
				<label class="field name">
					Name <span data-dc-focus="within"><input type="text" maxlength="60" autocomplete="off" value={$selection.token} onchange={rename} onkeydown={leaveOnEnter} {...attach(leaveOnPress)} /></span>
				</label>
			{/if}
			<div class="group">
				{#if $selection.token !== null}<BarButton name="Change picture" icon="image" onclick={controls.changeTokenPicture} />{/if}
				<BarButton name="Duplicate" icon="copy" onclick={controls.duplicateSelection} />
				<BarButton name="Bring to front" icon="layer-forward" onclick={controls.bringSelectionToFront} />
				<BarButton name="Send to back" icon="layer-backward" onclick={controls.sendSelectionToBack} />
				<BarButton name="Delete" icon="trash3" onclick={controls.deleteSelection} />
			</div>
			{#if $selection.picture}{@render words('Use as the map', () => (controls.makeMap(), askSquares()))}{/if}
		{/if}
	</div>
{/if}

<style>
	.options {
		--bar-button: 2.25rem;
		position: relative;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--dc-space-xs) var(--dc-space-md);
		margin-block-start: var(--dc-space-sm);
		margin-inline-end: var(--dc-space-sm);
		font: var(--dc-type-small);
		pointer-events: auto;
	}
	.options.plate {
		padding: var(--dc-space-xs) var(--dc-space-sm);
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
		display: grid;
		place-items: center;
		min-block-size: var(--bar-button);
		padding-inline: var(--dc-space-sm);
		color: var(--dc-text-body);
		font: var(--dcg-type-tab);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
		white-space: nowrap;
	}
	/* As high as what stands beside it, and on its line */
	.options :global(.dc-switch__target) {
		min-block-size: var(--bar-button);
		padding-inline-start: var(--dc-space-sm);
	}
	/* What is done at a press, not a choice that stays, has the colour of what can be pressed */
	.words:not([aria-pressed], .do) {
		color: var(--dc-link);
	}
	.words[aria-pressed='true'] {
		background: var(--portal-on);
		box-shadow: inset 0 calc(-1 * var(--dc-pick-edge)) var(--portal-on-edge);
		color: var(--dc-text-strong);
	}
	@media (hover: hover) {
		.words:not([aria-pressed='true'], .do):hover {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
			color: var(--dc-text-strong);
		}
	}
	/* A player's token, and beside it what can be done with it, one under another on a phone */
	@container board (max-width: 37.5em) {
		.players.closable {
			display: grid;
			grid-template-columns: auto minmax(0, 1fr);
			justify-items: start;
			> img {
				grid-row: 1 / span 3;
				align-self: start;
				margin-block-start: calc((var(--bar-button) - 2.25rem) / 2);
			}
		}
	}
	/* The cross stays in the corner, however many rows there are */
	.options.closable {
		padding-inline-end: calc(var(--bar-button) + var(--dc-space-sm));
	}
	@container board (max-width: 37.5em) {
		.options.closable {
			row-gap: var(--dc-space-sm);
			padding-block: var(--dc-space-sm);
			> .close {
				inset-block-start: var(--dc-space-sm);
			}
		}
		/* Beside the cross stands the field, and what can be done has the whole line under it */
		.closable > .name {
			flex: 1 0 100%;
		}
		.group.wide {
			flex: 1 1 auto;
		}
		.group.wide {
			margin-inline-end: calc(-1 * var(--bar-button));
		}
		.closable .do {
			margin-inline: auto calc(-1 * var(--bar-button));
		}
	}
	/* The map's have a line of an ordinary desktop's window to themselves */
	.of-scene {
		column-gap: var(--dc-space-sm);
		> .field > span {
			inline-size: 3rem;
		}
	}
	/* Under the row, so that nothing in it moves from under the pointer */
	.error.plate {
		--plate-edge: var(--dc-danger);
		position: absolute;
		inset-block-start: calc(100% + var(--dc-space-xs));
		inset-inline-start: 0;
		padding: var(--dc-space-xs) var(--dc-space-sm);
	}
	/* The map's four are two and two where a line has not the room for all */
	@container board (max-width: 26em) {
		.of-scene > .group.wide {
			display: grid;
			grid-template-columns: repeat(2, max-content);
			justify-items: start;
		}
	}
	/* The last of them takes the map away: it keeps from the cross */
	.of-scene.closable {
		padding-inline-end: calc(var(--bar-button) + var(--dc-space-md));
	}
	.close {
		position: absolute;
		inset: var(--dc-space-xs) var(--dc-space-xs) auto auto;
	}
	/* What the row is for */
	.words.do {
		--dc-focus: var(--dc-text-on-accent);
		padding-inline: var(--dc-space-md);
		background: var(--dc-accent);
		color: var(--dc-text-on-accent);
	}
	.field {
		display: flex;
		align-items: center;
		gap: var(--dc-space-sm);
		padding-inline-start: var(--dc-space-sm);
		color: var(--dc-text-label);
		font: var(--dc-type-label);
		letter-spacing: var(--dc-type-label-tracking);
		text-transform: uppercase;
	}
	.field > span {
		position: relative;
		inline-size: 4rem;
	}
	.name > span {
		inline-size: 10rem;
	}
	.field input {
		inline-size: 100%;
		block-size: calc(var(--bar-button) - 0.25rem);
		padding-inline: var(--dc-space-sm);
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
		background: var(--dc-surface-page);
		color: var(--dc-text-strong);
		font: var(--dc-type-body);
		letter-spacing: normal;
	}
	.field input[aria-invalid] {
		border-color: var(--dc-danger);
	}
	/* On a phone a name takes the room its line has left, so that it shares the line with what is done to the token */
	@container board (max-width: 37.5em) {
		.name,
		.name > span {
			flex: 1;
		}
		.name > span {
			min-inline-size: 5rem;
		}
	}
	.swatch {
		width: 1.25rem;
		height: 1.25rem;
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
	}
	.swatch.chosen {
		outline: 2px solid var(--dc-text-strong);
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
