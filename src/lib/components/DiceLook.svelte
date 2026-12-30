<script>
	// How this person's dice look, for everyone they roll in front of: a ready-made look or their own colours, and the size.
	import { Field, Switch } from '@dimm-city/ui';
	import { DiceThemePicker, Fold } from '@dimm-city/ui/game';
	import { DICE_LOOKS, DICE_SIZES, FINISHES, OWN } from './diceLooks.js';
	import { selectedDiceTheme, showDiceResultToast } from './DiceStore.js';
	import { diePicture } from './diePicture.js';

	const own = $derived($selectedDiceTheme.name === OWN);
	const themes = $derived([
		...DICE_LOOKS.map((look) => ({ key: look.name, name: look.name, preview: diePicture(look) })),
		{ key: OWN, name: 'My own', preview: diePicture($selectedDiceTheme) }
	]);
	const finish = $derived(FINISHES.find((f) => f.texture === $selectedDiceTheme.texture && f.material === $selectedDiceTheme.material) ?? FINISHES[1]);

	/** Their own look starts from the one they had. @param {string} key */
	function pick(key) {
		$selectedDiceTheme = { ...$selectedDiceTheme, ...DICE_LOOKS.find((look) => look.name === key), name: key };
	}
	/** @param {Partial<import('./diceLooks.js').DiceTheme>} part */
	const change = (part) => ($selectedDiceTheme = { ...$selectedDiceTheme, ...part });
	/** @param {string} label */
	function finishAs(label) {
		const { texture, material } = FINISHES.find((f) => f.label === label) ?? finish;
		change({ texture, material });
	}
</script>

<Fold title="My dice" meta={own ? 'My own' : $selectedDiceTheme.name}>
	<DiceThemePicker legend="Look" {themes} value={$selectedDiceTheme.name} onchange={pick} />
	{#if own}
		<div class="colours">
			<label data-dc-focus="within">
				<input type="color" value={$selectedDiceTheme.background} oninput={(event) => change({ background: event.currentTarget.value })} />
				Dice
			</label>
			<label data-dc-focus="within">
				<input type="color" value={$selectedDiceTheme.foreground} oninput={(event) => change({ foreground: event.currentTarget.value })} />
				Numbers
			</label>
		</div>
		<Field label="Finish" control="select" value={finish.label} onchange={finishAs}>
			{#each FINISHES as { label } (label)}<option value={label}>{label}</option>{/each}
		</Field>
	{/if}
	<Field label="Size" control="select" value={$selectedDiceTheme.size} onchange={(v) => change({ size: v })}>
		{#each Object.entries(DICE_SIZES) as [size, { label }] (size)}<option value={size}>{label}</option>{/each}
	</Field>
	<Switch label="Results over the board" hint="Off, they are only in the chat." layout="row" bind:checked={$showDiceResultToast} />
</Fold>

<style>
	.colours {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-space-xs) var(--dc-space-lg);
	}
	.colours label {
		display: flex;
		align-items: center;
		gap: var(--dc-space-sm);
		min-height: var(--dc-target-min);
		cursor: pointer;
	}
	.colours input {
		width: 1.75rem;
		height: 1.75rem;
		padding: 0;
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
		background: none;
	}
	.colours input::-webkit-color-swatch-wrapper {
		padding: 0;
	}
	.colours input::-webkit-color-swatch {
		border: 0;
	}
</style>
