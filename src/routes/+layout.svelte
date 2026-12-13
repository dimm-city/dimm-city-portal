<script>
	import { page } from '$app/state';
	import { inSession } from '../lib/components/PortalStore.js';

	// The Dimm City core's tokens, before the Portal's theme, which reads them
	import '@dimm-city/ui/tokens.css';
	import '@dimm-city/ui/focus.css';
	import '../lib/components/styles.css';
	import './page.css';
	let { children } = $props();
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
		<footer>
			<a
				title="GitHub Repository"
				aria-label="GitHub Repository"
				href="https://github.com/dimm-city/dimm-city-portal"
				target="_blank"
			>
				<i class="bi bi-github"></i>
			</a>
			{#if page.url.pathname === '/'}
				<a aria-label="About Dimm City Portal" title="About Dimm City Portal" href="/about">
					<i class="bi bi-patch-question"></i>
				</a>
			{:else}
				<a aria-label="Dimm City Portal" title="Dimm City Portal" href="/">
					<i class="bi bi-brilliance"></i>
				</a>
			{/if}
			<a
				title="Dimm City"
				aria-label="Dimm City"
				href="https://dimm.city"
				target="_blank"
			>
				<i class="bi bi-house"></i>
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

	/* The title's longest word fits the column at any text size; at the browser's default text size it
	   keeps its 2em down to a window of about 290 px */
	.layout-container :global(h1) {
		font-size: min(2em, 11cqi);
	}

	/* The pages' title, "Dimm City Portal", keeps the fixed line height from this width, so that it looks as it
	   did before a wrapped title got more room. 663 px is where the title first has two lines in Chromium as
	   measured on one machine; the exact width depends on the text rendering, and a pixel or two below 663 px
	   a two-line title can be 70.4 px high. */
	@container (min-width: 41.4375rem) {
		.layout-container :global(h1) {
			line-height: var(--line-height-header);
		}
	}

	footer {
		display: grid;
		grid-auto-flow: column;
		align-items: end;
		gap: var(--dc-space-md);
		justify-content: center;
		grid-template-columns: auto;
		/* The links' focus marks hang below them: room above the window's bottom edge */
		padding-bottom: var(--dc-focus-room);
	}
	footer a:nth-child(2) {
		font-size: 1.5rem;
	}
	footer a {
		color: var(--dc-accent);
	}
</style>
