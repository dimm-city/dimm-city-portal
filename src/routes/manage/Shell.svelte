<script>
	// The frame of a built-in screen: a title, and Sign out for the operator and for a host by their link (a person signs out on their account page).
	import { Button } from '@dimm-city/ui';
	import '@dimm-city/ui/game/theme.css';
	import { click } from '../../lib/components/attach.js';

	/** `named`: the title is a name somebody typed, and is set as they typed it; `note` stands under it. @type {{ title: string, named?: boolean, note?: string, signedIn?: boolean, onsignout?: () => void, children: import('svelte').Snippet }} */
	let { title, named = false, note = '', signedIn = false, onsignout = () => {}, children } = $props();
</script>

<main class="page-column">
	<header>
		<div class="title">
			<h1 class:named>{title}</h1>
			{#if note}<p>{note}</p>{/if}
		</div>
		{#if signedIn}<div class="out"><Button variant="outline" {...click(onsignout)}>Sign out</Button></div>{/if}
	</header>
	{@render children()}
</main>

<style>
	main {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-lg);
		padding-block-end: var(--dc-space-md);
		/* The grid's gap alone stands between two cards */
		--dc-gap-card: 0px;
	}
	/* The title in the middle, Sign out at the end; under the title in a narrow window */
	header {
		display: grid;
		justify-items: center;
		align-items: center;
		gap: var(--dc-space-md);
		margin-block-start: var(--dc-space-lg);
	}
	.title {
		text-align: center;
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
	@container (min-width: 37.5em) {
		header {
			grid-template-columns: 1fr auto 1fr;
		}
		.title {
			grid-column: 2;
		}
		.out {
			justify-self: end;
		}
	}
</style>
