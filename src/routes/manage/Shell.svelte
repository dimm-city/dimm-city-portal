<script>
	// The frame of a built-in screen: the bar, the way back, the title, and for the operator's settings the tabs they are parted in.
	import { ChevronLeft } from '@dimm-city/ui/icons';
	import { LinkTabs, Notice, ToastRegion } from '@dimm-city/ui/game';
	import { page } from '$app/state';
	import { toasts } from '../../lib/components/toast.js';
	import Nav from './Nav.svelte';
	import PageTitle from './PageTitle.svelte';
	import { away } from './api.js';

	/**
	 * `title`: '' where the page has its own; `operator`: the page is the operator's; `settings`: it is one of the tabs of the settings;
	 * `back`: the page this one is reached from; `narrow`: it holds one thing, which stands in the middle.
	 * @type {{ title?: string, narrow?: boolean, note?: string, operator?: boolean, settings?: boolean, back?: { href: string, text: string }, onsignout?: () => void, actions?: import('svelte').Snippet, children: import('svelte').Snippet }}
	 */
	let { title = '', narrow = false, note = '', operator = false, settings = false, back, onsignout, actions, children } = $props();
	const TABS = [
		{ href: '/settings', label: 'General' },
		{ href: '/admin', label: 'Tables' },
		{ href: '/admin/sites', label: 'Sites' }
	];
</script>

<Nav {operator} {onsignout} />
<!-- What was done is said as it is at the table, over the page: nothing on it moves -->
<div class="said"><ToastRegion {toasts} max={2} /></div>
<main class="page-column" class:narrow>
	{#if back}<a class="link back" href={back.href}><ChevronLeft /> {back.text}</a>{/if}
	{#if title}<PageTitle {title} {note} {actions} />{/if}
	{#if settings && operator}
		<LinkTabs label="Settings" items={TABS} current={page.url.pathname} />
	{/if}
	{#if $away}<Notice tone="warning" role="status">Can’t reach the Portal. Trying again…</Notice>{:else}{@render children()}{/if}
</main>

<style>
	/* As low as the table's own */
	.said {
		--dcg-toast-padding-block: 2px;
	}
	.said :global(.dcg-toast--dismissable[class]) {
		padding-inline-start: var(--dc-space-md);
	}
	main {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--dc-space-lg);
		padding-block-start: var(--dc-space-xl);
	}
	main.narrow {
		inline-size: min(100% - 2 * var(--dc-space-md), 34rem);
		padding-block-start: clamp(var(--dc-space-xl), 14svh, 9rem);
	}
	/* The settings' three tabs share one line on the narrowest phone too */
	@media (max-width: 22rem) {
		main :global(.dcg-linktab[class]) {
			padding-inline: var(--dc-space-sm);
		}
	}
	.back {
		justify-self: start;
		/* It belongs to the title under it */
		margin-block: calc(-1 * var(--dc-space-md));
	}
	/* The arrow's own room round it hangs outside the column */
	.back :global(svg) {
		flex: none;
		margin-inline-start: -0.35em;
		inline-size: 1em;
		block-size: 1em;
	}
</style>
