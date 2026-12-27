<script>
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { inSession } from '../lib/components/PortalStore.js';
	import { me, providers, readAccount } from './manage/account.js';
	import { followSharing, sharing } from './sharing.js';

	// The Dimm City core's tokens, before the Portal's theme, which reads them
	import '@dimm-city/ui/tokens.css';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/focus.css';
	import '../lib/components/styles.css';
	import './page.css';
	let { children } = $props();
	onMount(followSharing);
	onMount(() => void readAccount());
	const home = $derived(page.url.pathname === '/');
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
		{#if !$inSession && (!home || $me || $providers.length > 0 || $sharing?.state)}
			<nav aria-label="Portal">
				{#if !home}<a href="/"><span aria-hidden="true">‹</span> Portal</a>{/if}
				<div>
					{#if $me}<a href="/account" aria-label="{$me.name}, your account">{$me.name}</a>
					{:else if home && $providers.length > 0}<a href="/account">Sign in</a>{/if}
					{#if $sharing?.state}<a href="/settings">Settings</a>{/if}
				</div>
			</nav>
		{/if}
		{@render children()}
	</section>
	{#if !$inSession}
		<!-- Each link says where it goes, in words beside its mark -->
		<footer>
			<a href="https://github.com/dimm-city/dimm-city-portal" target="_blank" rel="noopener noreferrer">
				<i class="bi bi-github" aria-hidden="true"></i> Source code
			</a>
			{#if home}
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

	/* The way home at the start, who is signed in and the settings at the end; beside the page's title where there is room */
	nav {
		display: flex;
		justify-content: space-between;
		gap: var(--dc-space-md);
		padding-inline: var(--dc-space-md);
		overflow-wrap: anywhere;
	}
	nav div {
		display: flex;
		flex-wrap: wrap;
		justify-content: end;
		gap: 0 var(--dc-space-md);
		margin-inline-start: auto;
	}
	nav a {
		display: inline-flex;
		align-items: center;
		gap: var(--dc-space-xs);
		min-width: 44px;
		min-height: 44px;
	}
	nav div a {
		justify-content: end;
	}
	@container (min-width: 64em) {
		nav {
			position: absolute;
			inset: var(--dc-space-xs) 0 auto;
			/* Over the page's own box, which would take the presses */
			z-index: 1;
		}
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
