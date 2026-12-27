<script>
	import { Button, Field } from '@dimm-city/ui';
	import { click } from '../attach.js';
	import { PLAIN_DICE, diceNext, diceOptions, diceRolls, requestDiceRoll, rollBusy } from '../PortalStore.js';
	import { rollText } from '../rolls.js';
	let { hideDropdown } = $props();

	// The common dice, with how many of them and a whole number added to the total, in the hub's limits; a rule set's rolls take neither
	const MAX_COUNT = 50;
	const MAX_MODIFIER = 1000;
	const plain = $derived($diceOptions === PLAIN_DICE);
	let count = $state('1');
	let modifier = $state('');
	let countError = $state('');
	let modifierError = $state('');
	/** What was typed as a whole number in a range, NaN when it is not one. @param {string} typed @param {number} min @param {number} max */
	const whole = (typed, min, max) => {
		const n = /^[+-]?\d+$/.test(typed.trim()) ? Number(typed) : NaN;
		return n >= min && n <= max ? n : NaN;
	};
	const dice = $derived(whole(count, 1, MAX_COUNT));
	const added = $derived(modifier.trim() === '' ? 0 : whole(modifier, -MAX_MODIFIER, MAX_MODIFIER));
	/** @param {string} value */
	const expressionOf = (value) => (plain ? `${dice || 1}${value.slice(value.indexOf('d'))}${added ? `${added > 0 ? '+' : ''}${added}` : ''}` : value);

	/** @param {string} value */
	function roll(value) {
		if (plain) {
			countError = Number.isNaN(dice) ? `Enter 1 to ${MAX_COUNT}.` : '';
			modifierError = Number.isNaN(added) ? `Enter -${MAX_MODIFIER} to ${MAX_MODIFIER}, or leave it empty.` : '';
			if (countError || modifierError) return;
		}
		requestDiceRoll(value);
		hideDropdown?.();
	}
</script>

<div class="dice-menu" data-dc-focus-room>
	{#if $diceNext}
		<p class="pending" role="status">Your next roll is <strong>{$diceNext}</strong>.</p>
	{/if}
	{#if plain}
		<div class="fields">
			<Field label="How many dice" type="number" autocomplete="off" bind:value={() => count, (v) => (count = String(v ?? ''))} error={countError} oninput={() => (countError = '')} />
			<Field label="Modifier" hint="Added to the total" type="number" autocomplete="off" bind:value={() => modifier, (v) => (modifier = String(v ?? ''))} error={modifierError} oninput={() => (modifierError = '')} />
		</div>
	{/if}
	<ul class="choices">
		{#each $diceOptions as option (option.value)}
			<li>
				<Button variant="outline" disabled={$rollBusy} {...click(() => roll(expressionOf(option.value)))}>{plain ? expressionOf(option.value) : option.label}</Button>
			</li>
		{/each}
	</ul>
	<div class="recent">
		<h2>Recent rolls</h2>
		<p class="status" role="status">{$rollBusy ? 'Rolling…' : ''}</p>
	</div>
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
		max-height: var(--portal-dice-height, calc(100svh - var(--portal-toolbar-bottom, 150px) - 6rem));
		overflow-y: auto;
		touch-action: pan-y;
		/* Room beside the controls for their focus marks (above and below: data-dc-focus-room) */
		padding-inline: max(var(--dc-space-xs), var(--dc-focus-room));
	}
	ul,
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.pending {
		margin: 0 0 var(--dc-space-md);
		color: var(--dc-accent);
	}
	/* Side by side where both fit */
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(9rem, 100%), 1fr));
		align-items: start;
		gap: var(--dc-space-md);
		margin-bottom: var(--dc-space-md);
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-button-row-gap);
		/* The library's own knob for a narrow row */
		--dc-button-padding-inline: var(--dc-space-md);
	}
	.recent {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		margin-block: var(--dc-space-md) var(--dc-space-xs);
	}
	h2 {
		font: var(--dc-type-subheading);
	}
	.status {
		font: var(--dc-type-small);
		color: var(--dc-text-muted);
	}
	/* No scroll box of its own: a list cut off inside the menu, which scrolls as a whole, hid its last
	   lines */
	.rolls {
		font: var(--dc-type-small);
		border-top: var(--dc-hairline-width) solid var(--dc-border);
	}
	.rolls li {
		padding-block: var(--dc-space-xs);
		overflow-wrap: break-word;
	}
	.rolls .empty {
		color: var(--dc-text-muted);
	}
</style>
