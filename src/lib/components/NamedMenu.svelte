<script>
	// The library's Menu with words on its button in place of a glyph: `text` is shown, `label` is the button's whole name.
	import { ChevronDown } from '@dimm-city/ui/icons';
	import { Menu } from '@dimm-city/ui/game';

	/** @type {{ text: string, label?: string, items: { label: string, onselect: () => void, disabled?: boolean }[] }} */
	let { text, label = text, items } = $props();
</script>

<span class="named-menu">
	<Menu {label} {items}>
		{#snippet glyph()}<span class="text">{text}<ChevronDown /></span>{/snippet}
	</Menu>
</span>

<style>
	/* The library's menu button is a square for one glyph: this one is as wide as its words */
	.named-menu :global([data-dc='icon-button']) {
		inline-size: auto;
		padding-inline: var(--dc-space-xs);
		margin-inline-end: calc(-1 * var(--dc-space-xs));
	}
	.text {
		display: flex;
		align-items: center;
		gap: var(--dc-space-xs);
		font: var(--dc-type-body);
	}
</style>
