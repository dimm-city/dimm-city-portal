<script>
	// A roll as it is drawn: what was thrown and what fell, and beside them what it comes to. It is read out as a sentence instead (rolls.js).
	import { rollNumbers } from './rolls.js';

	/** `large`: as it is shown over the board, with who threw it and the number first. @type {{ roll: any, large?: boolean }} */
	let { roll, large = false } = $props();
	const { name, note, kept, outcome, description, next } = $derived(roll);
</script>

<div class={['throw', { large }]} aria-hidden="true">
	<div>
		<p>{#if large}<strong>{roll.playerName}</strong>{' '}{/if}<span class="what">{name}{#if note}{' '}({note}){/if}{#if large && roll.to}, secret{/if}</span></p>
		{#if rollNumbers(roll)}<p>{rollNumbers(roll)}</p>{/if}
		{#if outcome || description}<p>{#if outcome}<strong>{outcome}.</strong>{/if} {description}{description ? '.' : ''}{#if next && outcome}{' '}Next roll is {next}.{/if}</p>{/if}
	</div>
	<b>{kept}</b>
</div>

<style>
	.throw {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--dc-space-md);
		overflow-wrap: anywhere;
	}
	.throw > div {
		min-inline-size: 0;
	}
	strong {
		color: var(--dc-text-strong);
	}
	.what {
		color: var(--dc-text-muted);
		font: var(--dcg-type-mono-small);
		letter-spacing: var(--dcg-tracking-mono);
		text-transform: uppercase;
	}
	b {
		flex: none;
		min-inline-size: 2ch;
		color: var(--dc-accent);
		font: 700 var(--dc-size-7) / 1 var(--dc-font-label);
		text-align: end;
	}
	.large {
		flex-direction: row-reverse;
		justify-content: flex-end;
		b {
			font-size: var(--dc-size-8);
			text-align: center;
		}
	}
</style>
