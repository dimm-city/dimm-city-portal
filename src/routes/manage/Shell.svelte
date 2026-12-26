<script>
	// The frame of a built-in screen: a title, and Sign out for the operator and for a host by their link (a person signs out on their account page).
	import { Button } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';

	/** @type {{ title: string, signedIn?: boolean, onsignout?: () => void, children: import('svelte').Snippet }} */
	let { title, signedIn = false, onsignout = () => {}, children } = $props();
</script>

<main class="page-column">
	<header>
		<h1>{title}</h1>
		{#if signedIn}<div><Button variant="outline" {...click(onsignout)}>Sign out</Button></div>{/if}
	</header>
	{@render children()}
</main>

<style>
	main {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-lg);
		padding-block-end: var(--dc-space-md);
	}
	/* The title in the middle, Sign out at the end; under the title in a narrow window */
	header {
		display: grid;
		justify-items: center;
		align-items: center;
		gap: var(--dc-space-md);
		margin-block-start: var(--dc-space-lg);
	}
	h1 {
		overflow-wrap: anywhere;
	}
	@container (min-width: 37.5em) {
		header {
			grid-template-columns: 1fr auto 1fr;
		}
		h1 {
			grid-column: 2;
		}
		header div {
			justify-self: end;
		}
	}
</style>
