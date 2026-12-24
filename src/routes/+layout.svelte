<script>
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { inSession } from '../lib/components/PortalStore.js';
	import { followSharing } from './sharing.js';

	// The Dimm City core's tokens, before the Portal's theme, which reads them
	import '@dimm-city/ui/tokens.css';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/focus.css';
	import '../lib/components/styles.css';
	import './page.css';
	let { children } = $props();
	onMount(followSharing);
</script>

<svelte:head>
	<title>Dimm City Portal</title>

	<link
		rel="stylesheet"
		href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css"
	/>
</svelte:head>
<div class="layout-container">
	<section class:in-session={$inSession}>
		{@render children()}
	</section>
	{#if !$inSession}
		<!-- Each link says where it goes, in words beside its mark -->
		<footer>
			<a href="https://github.com/dimm-city/dimm-city-portal" target="_blank" rel="noopener noreferrer">
				<i class="bi bi-github" aria-hidden="true"></i> Source code
			</a>
			{#if page.url.pathname === '/'}
				<a href="/about"><i class="bi bi-patch-question" aria-hidden="true"></i> About</a>
			{:else}
				<a href="/"><i class="bi bi-brilliance" aria-hidden="true"></i> Front page</a>
			{/if}
			<a href="https://dimm.city" target="_blank" rel="noopener noreferrer">
				<i class="bi bi-house" aria-hidden="true"></i> Dimm City
			</a>
		</footer>
	{/if}
</div>

<style>
	.layout-container {
		display: grid;
		/* The column is the window's width, not its widest content's: long words wrap or shrink inside it */
		grid-template-columns: minmax(0, 1fr);
		min-height: 100svh;
		container-type: inline-size;
	}

	/* In one line where it fits, wrapped in a narrow window or with large text */
	footer {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 0 var(--dc-space-md);
		justify-content: center;
		/* The links' focus marks hang below them: room above the window's bottom edge */
		padding-bottom: var(--dc-focus-room);
	}
	/* Each link is a 44 px target, its mark beside its words */
	footer a {
		display: inline-flex;
		align-items: center;
		gap: var(--dc-space-xs);
		min-width: 44px;
		min-height: 44px;
		color: var(--dc-accent);
	}
</style>
