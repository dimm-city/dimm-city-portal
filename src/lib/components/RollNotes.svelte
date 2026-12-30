<script>
	// What was just thrown, said over the board for a few seconds, in the place of a toast; the chat keeps it.
	import { IconButton } from '@dimm-city/ui/game';
	import { dropRoll, rollsSaid } from './PortalStore.js';
	import SpriteIcon from './SpriteIcon.svelte';
	import Throw from './Throw.svelte';
	import { click } from './attach.js';
	import { rollText } from './rolls.js';
</script>

<div class="rolls" role="status">
	{#each $rollsSaid as roll (roll.key)}
		<div class="roll plate">
			<span class="unseen">{rollText(roll)}{roll.to ? ' A secret roll.' : ''}</span>
			<Throw {roll} large />
			<IconButton label="Dismiss" {...click(() => dropRoll(roll.key))}><SpriteIcon name="x-lg" /></IconButton>
		</div>
	{/each}
</div>

<style>
	/* Under what else is said on the board */
	.rolls {
		display: flex;
		flex: 1 0 100%;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--dc-space-sm);
	}
	.rolls:empty {
		display: none;
	}
	.roll {
		position: relative;
		display: flex;
		align-items: center;
		gap: var(--dc-space-sm);
		max-inline-size: min(30rem, 100%);
	}
	.roll.plate {
		padding: var(--dc-space-sm) var(--dc-space-xs) var(--dc-space-sm) var(--dc-space-md);
	}
</style>
