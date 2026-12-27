<script>
	// A menu of the toolbar's: the session's entries on a wide window (its name shown), and on a phone every secondary entry.
	import { ChevronDown } from '@dimm-city/ui/icons';
	import { Menu } from '@dimm-city/ui/game';
	import { playStopped } from '../PortalStore.js';

	/**
	 * `board`: the entry changes the board, so it is off while play stands still.
	 * @type {{ label: string, items: { label: string, onselect: () => void, board?: boolean }[], named?: boolean }}
	 */
	let { label, items, named = false } = $props();
	const entries = $derived(items.map(({ label, onselect, board }) => ({ label, onselect, disabled: board && $playStopped })));
</script>

{#snippet name()}<span class="name">{label}<ChevronDown /></span>{/snippet}
<Menu {label} items={entries} glyph={named ? name : undefined} />

<style>
	.name {
		display: flex;
		align-items: center;
		gap: var(--dc-space-xs);
		font: var(--dc-type-body);
	}
</style>
