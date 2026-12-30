<script>
	// The frame of a built-in screen: the way back, a title, and Sign out for a host by their link (a person signs out on their account page).
	import { Button } from '@dimm-city/ui';
	import '@dimm-city/ui/game/theme.css';
	import { click } from '../../lib/components/attach.js';
	import Nav from './Nav.svelte';

	/** `named`: the title is a name somebody typed, and is set as they typed it; `note` stands under it; `operator`: the page is the operator's. @type {{ title: string, named?: boolean, note?: string, operator?: boolean, back?: { href: string, text: string }, onsignout?: () => void, children: import('svelte').Snippet }} */
	let { title, named = false, note = '', operator = false, back = { href: '/', text: 'Home' }, onsignout, children } = $props();
</script>

<Nav {back} {operator} />
<main class="page-column">
	<header>
		<div class="title">
			<h1 class:named>{title}</h1>
			{#if note}<p>{note}</p>{/if}
		</div>
		{#if onsignout}<Button variant="outline" {...click(onsignout)}>Sign out</Button>{/if}
	</header>
	{@render children()}
</main>

<style>
	main {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-lg);
		/* The grid's gap alone stands between two cards */
		--dc-gap-card: 0px;
	}
	/* The title at the start, Sign out at the end; under the title in a narrow window */
	header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: var(--dc-space-sm) var(--dc-space-md);
	}
	.title {
		overflow-wrap: anywhere;
	}
	.title p {
		font-weight: bold;
	}
	/* The brush face has only capitals and few letters of other languages */
	h1.named {
		font-family: var(--dc-font-body);
		font-weight: bold;
		letter-spacing: normal;
		word-spacing: normal;
		text-transform: none;
	}
</style>
