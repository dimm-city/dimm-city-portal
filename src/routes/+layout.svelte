<script>
	import { onMount } from 'svelte';
	import { inSession } from '../lib/components/PortalStore.js';
	import { readAccount } from './manage/account.js';
	import CityBackground from './CityBackground.svelte';
	import { followSharing } from './sharing.js';

	// The Dimm City core's tokens, before the Portal's theme, which reads them
	import '@dimm-city/ui/tokens.css';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/focus.css';
	import '@dimm-city/ui/game/theme.css';
	import '@dimm-city/ui/game/fonts.css';
	import '../lib/components/styles.css';
	import './page.css';
	let { children } = $props();
	onMount(followSharing);
	onMount(() => void readAccount());
</script>

<svelte:head>
	<title>Dimm City Portal</title>
</svelte:head>
<!-- Every page but the board stands in the library's void; the board is the table itself -->
{#if !$inSession}<CityBackground />{/if}
<div class="layout-container">
	<section class:in-session={$inSession}>
		{@render children()}
	</section>
</div>

<style>
	.layout-container {
		display: grid;
		/* The column is the window's width, not its widest content's: long words wrap or shrink inside it */
		grid-template-columns: minmax(0, 1fr);
		min-height: 100svh;
		container-type: inline-size;
	}
</style>
