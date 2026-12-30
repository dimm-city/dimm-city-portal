<script module>
	// The mark of what destroys, for a menu's item (`icon: danger`): the library's Menu has no tone of its own, so this gives the item
	// the danger colour (styles.css) and the octagon that stands for it everywhere else.
	import { OctagonAlert } from '@dimm-city/ui/icons';

	export { danger };
</script>

{#snippet danger()}<OctagonAlert data-danger="" />{/snippet}
