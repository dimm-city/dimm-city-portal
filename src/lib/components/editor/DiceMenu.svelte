<script>
	import { diceNext, diceOptions, diceRolls, requestDiceRoll, rollBusy } from '../PortalStore.js';
	let { hideDropdown } = $props();

	/** @param {string} value */
	function roll(value) {
		requestDiceRoll(value);
		hideDropdown?.();
	}
</script>

<div class="dice-menu">
	{#if $diceNext}
		<p class="pending" role="status">Your next roll is <strong>{$diceNext}</strong>.</p>
	{/if}
	<ul class="choices">
		{#each $diceOptions as option (option.value)}
			<li>
				<button data-dc-focus type="button" disabled={$rollBusy} onclick={() => roll(option.value)}>{option.label}</button>
			</li>
		{/each}
	</ul>
	<p class="status" role="status">{$rollBusy ? 'Rolling…' : ''}</p>
	<ol class="rolls" aria-label="Recent rolls">
		{#each $diceRolls as r (r.key)}
			<li>
				<strong>{r.playerName}</strong>
				{r.name}{#if r.note}{' '}<small>({r.note})</small>{/if}:
				{#if r.dice?.length > 1}[{r.dice.join(', ')}]{/if}
				{#if r.outcome}<em>{r.outcome}</em>{/if}
				<span class="number">({r.kept})</span>
				{#if r.next && r.outcome}<small class="next">next: {r.next}</small>{/if}
				{#if r.description}<small class="description">{r.description}</small>{/if}
			</li>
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
		max-height: calc(100svh - var(--dc-toolbar-bottom, 150px) - 6rem);
		overflow-y: auto;
		touch-action: pan-y;
		/* Room inside the scroller for the focus marks round its buttons */
		padding: max(0.25rem, var(--dc-focus-room));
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
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}
	.choices button {
		padding: 0.4rem 0.8rem;
		font-family: var(--font-header);
		/* js-draw's menu-button size (Editor.css, which this rule outranks), shrinking with a narrow
		   screen at large text */
		font-size: min(0.8rem, 6cqi);
		color: var(--color-accent-two);
		border: 1px solid currentColor;
		border-radius: var(--border-radius);
		opacity: 0.85;
		cursor: pointer;
		transition: opacity var(--transition-speed) ease-in-out;
	}
	.choices button:disabled {
		opacity: 0.4;
		cursor: wait;
		box-shadow: none;
	}
	.choices button:hover:not(:disabled) {
		opacity: 1;
		/* The link colour's glow, the same hue as the label, and the border stays (the editor's hover rule
		   would make it transparent) */
		box-shadow: var(--shadow-accent-two);
		border-color: currentColor;
	}
	.status {
		height: 1.25rem; /* the same with and without text, so nothing jumps */
		line-height: 1.25rem;
		margin: 0 0 0.25rem;
		font-size: 0.8rem;
		color: var(--color-primary-text-muted);
	}
	.pending {
		margin: 0 0 0.5rem;
		color: var(--color-accent-one-text);
	}
	.rolls .description {
		display: block;
		color: var(--color-primary-text-muted);
		font-size: 0.7rem;
	}
	.rolls .next {
		color: var(--color-accent-one-text);
		font-style: italic;
	}
	.rolls {
		max-height: 12rem;
		overflow-y: auto;
		font-size: 0.8rem;
		border-top: var(--border-width) solid var(--color-primary-muted);
	}
	.rolls li {
		padding-block: 0.2rem;
		overflow-wrap: break-word;
	}
	.rolls .number {
		color: var(--color-accent-one-text);
	}
	.rolls .empty {
		color: var(--color-primary-text-muted);
	}
</style>
