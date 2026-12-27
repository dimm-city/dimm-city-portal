<script>
	// A menu of the toolbar's: the session's entries on a wide window (its name shown), and on a phone every secondary entry.
	import { Menu } from '@dimm-city/ui/game';
	import NamedMenu from '../NamedMenu.svelte';
	import { playStopped } from '../PortalStore.js';

	/**
	 * `board`: the entry changes the board, so it is off while play stands still.
	 * @type {{ label: string, items: { label: string, onselect: () => void, board?: boolean }[], named?: boolean }}
	 */
	let { label, items, named = false } = $props();
	const entries = $derived(items.map(({ label, onselect, board }) => ({ label, onselect, disabled: board && $playStopped })));
</script>

{#if named}<NamedMenu text={label} items={entries} />{:else}<Menu {label} items={entries} />{/if}
