<script>
	import { Button, Field } from '@dimm-city/ui';
	import { click } from '../attach.js';
	import { PLAIN_DICE, diceNext, diceOptions, diceRolls, requestDiceRoll, rollBusy } from '../PortalStore.js';
	import { rollText } from '../rolls.js';
	let { hideDropdown } = $props();

	// The common dice, with how many of them: the hub rolls 1 to 50 at once
	const plain = $derived($diceOptions === PLAIN_DICE);
	const COUNTS = Array.from({ length: 50 }, (_, i) => String(i + 1));
	let count = $state('1');
	/** @param {string} value */
	const expressionOf = (value) => (plain ? `${count}${value.slice(value.indexOf('d'))}` : value);

	/** @param {string} value */
	function roll(value) {
		requestDiceRoll(value);
		hideDropdown?.();
	}
</script>

<div class="dice-menu" data-dc-focus-room>
	<h4>Roll dice</h4>
	{#if $diceNext}
		<p class="pending" role="status">Your next roll is <strong>{$diceNext}</strong>.</p>
	{/if}
	{#if plain}
		<Field label="How many dice" control="select" value={count} onchange={(v) => (count = v)}>
			{#each COUNTS as n (n)}<option value={n}>{n}</option>{/each}
		</Field>
	{/if}
	<ul class="choices">
		{#each $diceOptions as option (option.value)}
			<li>
				<Button variant="outline" disabled={$rollBusy} {...click(() => roll(expressionOf(option.value)))}>{plain ? expressionOf(option.value) : option.label}</Button>
			</li>
		{/each}
	</ul>
	<p class="status" role="status">{$rollBusy ? 'Rolling…' : ''}</p>
	<ol class="rolls" aria-label="Recent rolls">
		{#each $diceRolls as r (r.key)}
			<li>{rollText(r)}</li>
		{:else}
			<li class="empty">No rolls yet.</li>
		{/each}
	</ol>
</div>

<style>
	.dice-menu {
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
	}
	h4 {
		margin: 0 0 var(--dc-space-sm);
	}
	ul,
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-button-row-gap);
		/* The library's own knob for a narrow row */
		--dc-button-padding-inline: var(--dc-space-md);
		margin-bottom: var(--dc-space-sm);
	}
	.status {
		height: 1.25rem; /* the same with and without text, so nothing jumps */
		line-height: 1.25rem;
		margin: 0 0 var(--dc-space-xs);
		font: var(--dc-type-small);
		color: var(--dc-text-muted);
	}
	.pending {
		margin: 0 0 var(--dc-space-sm);
		color: var(--dc-accent);
	}
	/* No scroll box of its own: a list cut off inside the menu, which scrolls as a whole, hid its last
	   lines */
	.rolls {
		font: var(--dc-type-small);
		border-top: var(--border-width) solid var(--dc-border);
	}
	.rolls li {
		padding-block: var(--dc-space-xs);
		overflow-wrap: break-word;
	}
	.rolls .empty {
		color: var(--dc-text-muted);
	}
</style>
