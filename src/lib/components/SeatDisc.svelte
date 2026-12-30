<script>
	// Who somebody is at a glance: the disc of their plain token, in the same colour and with the same letters. The name stands beside it.
	import { players } from './PortalStore.js';
	import { colourOf, initials, inkOn } from './seats.js';

	/** `among`: the players of a table that is not the one this page plays at. @type {{ id: string | undefined, name: string, among?: { id: string, colour?: number }[] }} */
	let { id, name, among } = $props();
	const colour = $derived(colourOf(among ?? $players, id));
</script>

<span aria-hidden="true" style:background={colour} style:color={inkOn(colour)}>{initials(name)}</span>

<style>
	span {
		display: grid;
		place-items: center;
		flex: none;
		inline-size: 2rem;
		block-size: 2rem;
		border: 2px solid #ffffff;
		border-radius: 50%;
		/* The white ring needs an edge on a light panel */
		box-shadow: 0 0 0 1px var(--dc-border-strong);
		font: 700 0.75rem / 1 var(--dc-font-body);
	}
</style>
