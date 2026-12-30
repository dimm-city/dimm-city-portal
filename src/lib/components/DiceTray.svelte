<script>
	// The dice: a small tray on the board, out until it is put away, so that a throw never costs a panel. What was thrown is in the chat.
	import { tick, untrack } from 'svelte';
	import { Button, Field, Switch } from '@dimm-city/ui';
	import { click } from './attach.js';
	import DiceLook from './DiceLook.svelte';
	import { PLAIN_DICE, diceNext, diceOpen, diceOptions, isHost, requestDiceRoll, rollBusy } from './PortalStore.js';
	/** `onroll`: a roll was asked for. @type {{ onroll: () => void }} */
	let { onroll } = $props();

	// The common dice, with how many of them and a whole number added to the total, in the hub's limits; a rule set's rolls take neither
	const MAX_COUNT = 50;
	const MAX_MODIFIER = 1000;
	const plain = $derived($diceOptions === PLAIN_DICE);
	let count = $state('1');
	let modifier = $state('');
	/** The next rolls are not for everyone's eyes. */
	let secret = $state(false);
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
		requestDiceRoll(value, secret);
		onroll();
	}

	/** @type {HTMLElement | undefined} */
	let root = $state();
	// Taken out with a press the tray has the keyboard; put away with the keyboard in it, that goes back to the button
	$effect(() => {
		if ($diceOpen && untrack(() => /** @type {HTMLElement | null} */ (document.activeElement)?.dataset.tab === 'dice')) root?.focus();
	});
	$effect.pre(() => {
		if ($diceOpen || !root?.contains(document.activeElement)) return;
		tick().then(() => [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("[data-tab='dice']"))].find((button) => button.checkVisibility())?.focus());
	});
	/** @param {KeyboardEvent} event */
	function keydown(event) {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		event.stopPropagation();
		$diceOpen = false;
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="dice-tray" class:named={!plain} aria-label="Dice" tabindex="-1" hidden={!$diceOpen} data-dc-focus-room onkeydown={keydown} bind:this={root}>
	{#if $diceNext}
		<p class="pending" role="status">Your next roll is <strong>{$diceNext}</strong>.</p>
	{/if}
	<ul class="choices">
		{#each $diceOptions as option (option.value)}
			<li>
				<Button variant="outline" disabled={$rollBusy} {...click(() => roll(expressionOf(option.value)))}>{plain ? expressionOf(option.value) : option.label}</Button>
			</li>
		{/each}
	</ul>
	{#if plain}
		<div class="fields">
			<Field label="How many" type="number" autocomplete="off" bind:value={() => count, (v) => (count = String(v ?? ''))} error={countError} oninput={() => (countError = '')} />
			<Field label="Modifier" type="number" autocomplete="off" bind:value={() => modifier, (v) => (modifier = String(v ?? ''))} error={modifierError} oninput={() => (modifierError = '')} />
		</div>
	{/if}
	<Switch label="Secret roll" hint={$isHost ? 'Only you see it.' : 'Only you and the host see it.'} layout="row" bind:checked={secret} />
	<DiceLook />
</section>

<style>
	/* On the board's upper corner, under the button that takes it out (Portal.svelte places it) */
	.dice-tray {
		display: grid;
		gap: var(--dc-space-sm);
		width: 19rem;
		max-width: 100%;
		max-height: 100%;
		padding: var(--dc-space-sm);
		overflow-y: auto;
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
		border-block-start: 0;
		background: var(--portal-panel);
		outline: none;
		--dc-button-min-width: 100%;
		--dc-button-height: var(--dc-target-min);
		--dc-button-face-height: var(--dc-target-min);
		--dc-button-padding-block: 0;
		--dc-button-padding-inline: 0;
		/* The fold and what it holds on the tray's own edges, as in a panel */
		--dcg-row-padding-inline: 0px;
		--dcg-panel-padding: var(--dc-space-sm) 0 0;
	}
	.dice-tray[hidden] {
		display: none;
	}
	ul {
		list-style: none;
	}
	.pending {
		color: var(--dc-accent);
	}
	.choices {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--dc-space-xs);
	}
	/* A rule set's rolls have names, not numbers */
	.named {
		--dc-button-padding-inline: var(--dc-space-sm);
	}
	.named .choices {
		grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));
		align-items: start;
		gap: var(--dc-space-sm);
	}
	/* The library takes nearly all of a narrow field's inner space away, for large text on a phone */
	.fields :global(.dc-field__host) {
		--dc-field-padding-inline: var(--dc-space-sm);
	}
	/* A phone: over the tabs, as wide as the screen */
	@container portal (max-width: 37.5em) {
		.dice-tray {
			width: auto;
			padding-inline: var(--dc-space-md);
			border-inline: 0;
			border-block: var(--dc-hairline-width) solid var(--dc-border-strong);
			border-block-end: 0;
		}
	}
</style>
