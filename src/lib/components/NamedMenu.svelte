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
	/* The library's menu button is a square for one glyph: this one is an outline button like those beside it */
	.named-menu :global([data-dc='icon-button']) {
		inline-size: auto;
		block-size: var(--dc-button-face-height);
		padding-inline: var(--dc-button-padding-inline);
		border: var(--dc-button-outline-border);
		color: var(--dc-link);
	}
	/* From the button's edge to the panel's at the most */
	.named-menu :global(.dcg-menu__list) {
		max-inline-size: min(20rem, calc(100vw - 2 * var(--dc-space-md)));
		margin-inline: 0;
	}
	.text {
		display: flex;
		align-items: center;
		gap: var(--dc-space-xs);
		font: var(--dc-type-button);
		letter-spacing: var(--dc-button-tracking);
		text-transform: var(--dc-button-text-case);
	}
</style>
