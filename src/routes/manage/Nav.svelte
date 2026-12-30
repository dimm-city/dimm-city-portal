<script>
	// The line above every page's title: the way back at the start, who is signed in and the settings at the end.
	import { ChevronLeft } from '@dimm-city/ui/icons';
	import { page } from '$app/state';
	import { sharing } from '../sharing.js';
	import { me, providers } from './account.js';

	/** `back` is where the way back leads; none on the front page. `operator`: the page is theirs, and leads to their others. @type {{ back?: { href: string, text: string }, operator?: boolean }} */
	let { back, operator = false } = $props();
	const here = $derived(page.url.pathname);
</script>

{#if back || $me || $providers.length > 0 || $sharing?.state}
	<nav class="page-column" aria-label="Portal">
		{#if back}<a class="link" href={back.href}><ChevronLeft /> {back.text}</a>{/if}
		<div>
			{#if here !== '/account'}
				{#if $me}<a class="link" href="/account" aria-label="{$me.name}, your account">{$me.name}</a>
				{:else if $providers.length > 0}<a class="link" href="/account">Sign in</a>{/if}
			{/if}
			{#if here === '/settings'}{#if operator}<a class="link" href="/admin">All tables</a>{/if}
			{:else if operator || $sharing?.state}<a class="link" href="/settings">Settings</a>{/if}
		</div>
	</nav>
{/if}

<style>
	nav {
		display: flex;
		justify-content: space-between;
		gap: var(--dc-space-md);
		overflow-wrap: anywhere;
	}
	div {
		display: flex;
		flex-wrap: wrap;
		justify-content: end;
		gap: 0 var(--dc-space-lg);
		margin-inline-start: auto;
	}
	div a {
		justify-content: end;
	}
	/* The arrow's own room round it hangs outside the column */
	nav :global(svg) {
		flex: none;
		margin-inline-start: -0.35em;
		inline-size: 1em;
		block-size: 1em;
	}
</style>
