<script>
	import { Button } from '@dimm-city/ui';
	import { click } from '../attach.js';
	import { player } from '../PortalStore.js';

	/**
	 * @type {{ tokens: import('./tokens.js').TokenController, hideDropdown: () => void }}
	 */
	let { tokens, hideDropdown } = $props();
	const preview = $derived(tokens.preview);

	async function place() {
		hideDropdown();
		await tokens.placeOrSelect();
	}

	async function choose() {
		if (await tokens.chooseImage()) hideDropdown();
	}
</script>

<div class="token-selector">
	<img src={$preview} alt="Your token" />
	<div class="actions">
		<!-- One token to a player: once it is on the board the button finds it there -->
		<Button {...click(place)}>{$player?.tokenComponentId ? 'Select my token' : 'Place my token'}</Button>
		<Button variant="outline" {...click(choose)}>Choose a picture</Button>
	</div>
</div>

<style>
	.token-selector {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--dc-space-md);
		padding: var(--dc-focus-room);
	}
	/* Beside the buttons on a phone too, smaller */
	img {
		flex: 1 1 3rem;
		min-width: 0;
		max-width: 6rem;
		aspect-ratio: 1;
		object-fit: contain;
	}
	.actions {
		display: grid;
		justify-items: stretch;
		gap: var(--dc-button-row-gap);
	}
</style>
