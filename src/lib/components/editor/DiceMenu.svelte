<script>
	import { diceOptions, diceRolls, requestDiceRoll } from '../PortalStore.js';
	let { hideDropdown } = $props();

	/** @param {string} value */
	function roll(value) {
		requestDiceRoll(value);
		hideDropdown?.();
	}
</script>

<div class="dice-menu">
	<ul class="choices">
		{#each $diceOptions as option (option.value)}
			<li>
				<button type="button" onclick={() => roll(option.value)}>{option.label}</button>
			</li>
		{/each}
	</ul>
	<ol class="rolls" aria-label="Recent rolls">
		{#each $diceRolls as r (r.key)}
			<li>
				<strong>{r.playerName}</strong>
				{r.expression}:
				{#if r.values?.length}[{r.values.join(', ')}]{/if}
				{#if r.outcome}<em>{r.outcome}</em>{/if}
				<span class="number">({r.number})</span>
			</li>
		{:else}
			<li class="empty">No rolls yet.</li>
		{/each}
	</ol>
</div>

<style>
	.dice-menu {
		min-width: 14rem;
		max-width: 80svw;
		padding: 0.25rem;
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
		color: var(--color-accent-two);
		background-color: var(--color-accent-one);
		border: none;
		border-radius: var(--border-radius);
		opacity: 0.85;
		cursor: pointer;
		transition: opacity var(--transition-speed) ease-in-out;
	}
	.choices button:hover {
		opacity: 1;
		box-shadow: var(--shadow-accent-one);
	}
	.rolls {
		max-height: 12rem;
		overflow-y: auto;
		font-size: 0.8rem;
		border-top: var(--border-width) solid var(--color-primary-muted);
	}
	.rolls li {
		padding-block: 0.2rem;
	}
	.rolls .number {
		color: var(--color-accent-one);
	}
	.rolls .empty {
		color: var(--color-primary-text-muted);
	}
</style>
