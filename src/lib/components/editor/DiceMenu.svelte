<script>
	import { diceOptions, diceRolls, isHost, myPending, requestDiceRoll, rollLocked } from '../PortalStore.js';
	import { isCheck, resolveExpression } from '../dimmCityRules.js';
	let { hideDropdown } = $props();

	/** @param {string} value */
	function roll(value) {
		requestDiceRoll(value);
		hideDropdown?.();
	}

	const modeName = { lucid: 'Lucid', surreal: 'Surreal' };

	/**
	 * What pressing this check will really roll, when something is pending.
	 * @param {string} value
	 * @param {'lucid' | 'surreal' | ''} pending
	 */
	function becomes(value, pending) {
		if (!pending || !isCheck(value)) return '';
		const sent = resolveExpression(value, pending);
		if (sent === value) return '';
		return sent.includes('{l}') ? 'Lucid' : sent.includes('{s}') ? 'Surreal' : '1d20';
	}
</script>

<div class="dice-menu">
	{#if $myPending}
		<p class="pending" role="status">
			Your next check is <strong>{modeName[$myPending]}</strong>.
		</p>
	{/if}
	<ul class="choices">
		{#each $diceOptions as option (option.value)}
			{@const change = $isHost ? '' : becomes(option.value, $myPending)}
			<li>
				<button
					type="button"
					class:check={isCheck(option.value)}
					class:tilted={change}
					disabled={$rollLocked}
					title={isCheck(option.value) ? 'A check, read on the outcome ladder' : 'A plain roll'}
					onclick={() => roll(option.value)}
				>
					{option.label}
					{#if change}<small>→ {change}</small>{/if}
				</button>
			</li>
		{/each}
	</ul>
	<ol class="rolls" aria-label="Recent rolls">
		{#each $diceRolls as r (r.key)}
			<li>
				<strong>{r.playerName}</strong>
				{r.name}:
				{#if r.dice?.length > 1}[{r.dice.join(', ')}]{/if}
				{#if r.outcome}<em>{r.outcome}</em>{/if}
				<span class="number">({r.kept})</span>
				{#if r.next}<small class="next">next: {modeName[r.next]}</small>{/if}
				{#if r.description}<small class="description">{r.description}</small>{/if}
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
	.choices button:disabled {
		opacity: 0.4;
		cursor: wait;
		box-shadow: none;
	}
	.choices button:hover:not(:disabled) {
		opacity: 1;
		box-shadow: var(--shadow-accent-one);
	}
	.pending {
		margin: 0 0 0.5rem;
		color: var(--color-accent-one);
	}
	.choices button.check {
		outline: var(--outline-width) solid var(--color-accent-two);
	}
	.choices button small {
		display: block;
		font-size: 0.65rem;
		text-transform: uppercase;
	}
	.choices button.tilted {
		box-shadow: var(--shadow-accent-one);
		opacity: 1;
	}
	.rolls .description {
		display: block;
		color: var(--color-primary-text-muted);
		font-size: 0.7rem;
	}
	.rolls .next {
		color: var(--color-accent-one);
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
	}
	.rolls .number {
		color: var(--color-accent-one);
	}
	.rolls .empty {
		color: var(--color-primary-text-muted);
	}
</style>
