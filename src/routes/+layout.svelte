<script>
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { inSession } from '../lib/components/PortalStore';

	import '../lib/components/styles.css';
	// The footer icons are also shown on pages without the portal.
	import 'bootstrap-icons/font/bootstrap-icons.min.css';
	let { children } = $props();
</script>

<svelte:head>
	<title>Dimm City Portal</title>

	<link
		rel="stylesheet"
		href="https://cdnjs.cloudflare.com/ajax/libs/animate.css/4.1.1/animate.min.css"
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
				<a
					aria-label="About Dimm City Portal"
					title="About Dimm City Portal"
					href={resolve('/about')}
				>
					<i class="bi bi-patch-question"></i>
				</a>
			{:else}
				<a aria-label="Dimm City Portal" title="Dimm City Portal" href={resolve('/')}>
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
		min-height: 100svh;
		container-type: inline-size;
	}

	/* The pages' title, "Dimm City Portal", is on one line from this width: there it keeps the
	   fixed line height, so that it looks as it did before a wrapped title got more room. */
	@container (min-width: 42rem) {
		.layout-container :global(h1) {
			line-height: var(--line-height-header);
		}
	}

	footer {
		display: grid;
		grid-auto-flow: column;
		align-items: end;
		gap: 1rem;
		justify-content: center;
		grid-template-columns: auto;
	}
	footer a:nth-child(2) {
		font-size: 1.5rem;
	}
	footer a {
		color: var(--color-accent-one);
	}
</style>
