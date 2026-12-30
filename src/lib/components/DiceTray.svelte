<script>
	// The dice: a small tray on the board, out until it is put away, so that a throw never costs a panel. What was thrown is in the chat.
	import { tick, untrack } from 'svelte';
	import { Switch } from '@dimm-city/ui';
	import DiceLook from './DiceLook.svelte';
	import { roller, selectedDiceTheme } from './DiceStore.js';
	import { PLAIN_DICE, diceNext, diceOpen, diceOptions, isHost, requestDiceRoll, rollBusy } from './PortalStore.js';
	/** `onroll`: a roll was asked for. @type {{ onroll: () => void }} */
	let { onroll } = $props();

	// The common dice, with how many of them and a whole number added to the total, in the hub's limits; a rule set's rolls take neither
	const MAX_COUNT = 50;
	const MAX_MODIFIER = 1000;
	const plain = $derived($diceOptions === PLAIN_DICE);
	const uid = $props.id();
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
	function throwDice(value) {
		if (plain) {
			countError = Number.isNaN(dice) ? `How many: enter 1 to ${MAX_COUNT}.` : '';
			modifierError = Number.isNaN(added) ? `Modifier: enter -${MAX_MODIFIER} to ${MAX_MODIFIER}, or leave it empty.` : '';
			if (countError || modifierError) return;
		}
		requestDiceRoll(value, secret);
		onroll();
	}

	/** The dice a roll is pictured by: the first kind it throws, two of them where it throws more than one. @param {string} value */
	const picturedBy = (value) => {
		const [, many, sides] = /(\d*)d(100|20|12|10|8|6|4)(?!\d)/.exec(value) ?? [];
		return Array(Number(many) > 1 ? 2 : 1).fill(`d${sides ?? 20}`);
	};
	/** Pictures of this person's dice, by kind: they come one after another once the tray is out. @type {Record<string, string>} */
	const pictures = $state({});
	$effect(() => {
		if (!$diceOpen || !$roller) return;
		for (const die of new Set($diceOptions.flatMap((option) => picturedBy(option.value))))
			$roller.picture(die, $selectedDiceTheme).then(
				(src) => (pictures[die] = src),
				() => {}
			);
	});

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
<section class="dice-tray" aria-label="Dice" tabindex="-1" hidden={!$diceOpen} data-dc-focus-room onkeydown={keydown} bind:this={root}>
	{#if $diceNext}
		<p class="pending" role="status">Your next roll is <strong>{$diceNext}</strong>.</p>
	{/if}
	<ul class="choices">
		{#each $diceOptions as option (option.value)}
			{@const roll = expressionOf(option.value)}
			{@const shown = picturedBy(option.value)}
			<li>
				<button type="button" disabled={$rollBusy} data-dc-focus aria-label={plain ? roll : undefined} onclick={() => throwDice(roll)}>
					<span class:two={shown.length > 1}>
						{#each shown as die, n (n)}<img src={pictures[die]} alt="" />{/each}
					</span>
					{plain ? `${dice > 1 ? dice : ''}${option.value.slice(1)}` : option.label}
				</button>
			</li>
		{/each}
	</ul>
	{#if plain}
		<div class="fields">
			<label class="line">How many <input type="number" autocomplete="off" aria-invalid={!!countError || undefined} aria-describedby="{uid}-error" bind:value={() => count, (v) => (count = String(v ?? ''))} oninput={() => (countError = '')} /></label>
			<label class="line">Modifier <input type="number" autocomplete="off" aria-invalid={!!modifierError || undefined} placeholder="0" aria-describedby="{uid}-error" bind:value={() => modifier, (v) => (modifier = String(v ?? ''))} oninput={() => (modifierError = '')} /></label>
			<small id="{uid}-error" class="error" role="alert">{countError || modifierError}</small>
		</div>
	{/if}
	<Switch label={$isHost ? 'Secret roll' : 'Secret roll, for the host alone'} layout="row" bind:checked={secret} />
	<DiceLook />
</section>

<style>
	/* In the board's one free corner (Portal.svelte places it): the tools' options, the notices and the view's buttons have the others */
	.dice-tray {
		display: grid;
		gap: var(--dc-space-xs);
		width: 22rem;
		max-width: 100%;
		max-height: calc(100% - 4rem);
		padding: var(--dc-space-sm);
		overflow-y: auto;
		border: solid var(--dc-border-strong);
		border-width: var(--dc-hairline-width) var(--dc-hairline-width) 0 0;
		background: var(--portal-panel);
		outline: none;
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
		grid-template-columns: repeat(auto-fit, minmax(2.75rem, 1fr));
	}
	.choices button {
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		position: relative;
		display: grid;
		justify-items: center;
		width: 100%;
		min-height: 4.25rem;
		padding-block: var(--dc-space-xs);
		color: var(--dc-text-strong);
	}
	/* The picture has its room before it is there */
	.choices img {
		width: 2.75rem;
		height: 2.75rem;
	}
	.choices span {
		display: flex;
	}
	/* Two dice, one a little behind the other, in the room of a button */
	.two img {
		width: 2.25rem;
		height: 2.25rem;
		margin-block: 0.5rem 0;
	}
	.two img + img {
		margin-block: 0 0.5rem;
		margin-inline-start: -0.5rem;
	}
	.choices img:not([src]) {
		visibility: hidden;
	}
	.choices button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	@media (hover: hover) {
		.choices button:not(:disabled):hover {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
		}
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));
		column-gap: var(--dc-space-lg);
	}
	.fields .error {
		grid-column: 1 / -1;
	}
	/* A phone: over the tabs, as wide as the screen */
	@container portal (max-width: 37.5em) {
		.dice-tray {
			width: auto;
			padding-inline: var(--dc-space-md);
			max-height: 100%;
			border-inline: 0;
		}
	}
</style>
