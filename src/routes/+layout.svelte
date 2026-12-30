<script>
	import { onMount } from 'svelte';
	import { AmbientBackground } from '@dimm-city/ui/game';
	import { inSession } from '../lib/components/PortalStore.js';
	import { readAccount } from './manage/account.js';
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
{#if !$inSession}<div class="void"><AmbientBackground /></div>{/if}
<div class="layout-container">
	<section class:in-session={$inSession}>
		{@render children()}
	</section>
	{#if !$inSession}
		<footer class="page-column">
			<a class="link" href="/about">About</a>
			<a class="link" href="https://github.com/dimm-city/dimm-city-portal" target="_blank" rel="noopener noreferrer">Source code</a>
			<a class="link" href="https://dimm.city" target="_blank" rel="noopener noreferrer">Dimm City</a>
		</footer>
	{/if}
</div>

<style>
	.void {
		position: fixed;
		inset: 0;
		z-index: -1;
		background:
			radial-gradient(60rem 36rem at 12% 88%, color-mix(in srgb, var(--dc-accent-alt) 13%, transparent), transparent 70%),
			radial-gradient(70rem 40rem at 62% 18%, color-mix(in srgb, var(--dc-link) 9%, transparent), transparent 70%);
	}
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
		gap: 0 var(--dc-space-lg);
		padding-block-start: var(--dc-space-lg);
		--dc-link: var(--dc-text-muted);
		font: var(--dcg-type-mono);
		letter-spacing: var(--dcg-tracking-mono);
		text-transform: uppercase;
		/* The links' focus marks hang below them: room above the window's bottom edge */
		padding-bottom: var(--dc-focus-room);
	}
</style>
