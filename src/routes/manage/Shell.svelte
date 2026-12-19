<script>
	// The frame of a built-in screen: a title, who is signed in, and Sign out.
	import { Button } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';

	/** @type {{ title: string, signedIn: boolean, onsignout: () => void, children: import('svelte').Snippet }} */
	let { title, signedIn, onsignout, children } = $props();
</script>

<main>
	<header>
		<h1>{title}</h1>
		{#if signedIn}<Button variant="outline" {...click(onsignout)}>Sign out</Button>{/if}
	</header>
	{@render children()}
</main>

<style>
	main {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-lg);
		width: min(100%, 60rem);
		margin: 0 auto;
		padding: var(--dc-space-md);
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--dc-space-md);
	}
	h1 {
		overflow-wrap: anywhere;
	}
</style>
