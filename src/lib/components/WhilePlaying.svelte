<script>
	// What is off while play stands still (a pause, or a session that has ended). A panel is read all the same: what opens, closes or
	// enlarges something in it stands outside of this.
	import { playStopped } from './PortalStore.js';

	/** @type {{ children: import('svelte').Snippet }} */
	let { children } = $props();
</script>

<fieldset disabled={$playStopped}>{@render children()}</fieldset>

<style>
	fieldset {
		display: contents;
	}
</style>
