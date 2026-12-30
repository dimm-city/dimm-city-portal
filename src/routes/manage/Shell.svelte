<script>
	// The frame of a built-in screen: the bar, the way back, the title, and for the operator's settings the tabs they are parted in.
	import { ChevronLeft } from '@dimm-city/ui/icons';
	import { LinkTabs, ToastRegion } from '@dimm-city/ui/game';
	import { page } from '$app/state';
	import { toasts } from '../../lib/components/toast.js';
	import Nav from './Nav.svelte';
	import PageTitle from './PageTitle.svelte';

	/**
	 * `title`: '' where the page has its own; `operator`: the page is the operator's; `settings`: it is one of the tabs of the settings;
	 * `back`: the page this one is reached from.
	 * @type {{ title?: string, note?: string, operator?: boolean, settings?: boolean, back?: { href: string, text: string }, onsignout?: () => void, actions?: import('svelte').Snippet, children: import('svelte').Snippet }}
	 */
	let { title = '', note = '', operator = false, settings = false, back, onsignout, actions, children } = $props();
	const TABS = [
		{ href: '/settings', label: 'General' },
		{ href: '/admin', label: 'Tables' },
		{ href: '/admin/sites', label: 'Sites' }
	];
</script>

<Nav {operator} {onsignout} />
<!-- What was done is said as it is at the table, over the page: nothing on it moves -->
<ToastRegion {toasts} placement="top" max={2} />
<main class="page-column">
	{#if back}<a class="link back" href={back.href}><ChevronLeft /> {back.text}</a>{/if}
	{#if title}<PageTitle {title} {note} {actions} />{/if}
	{#if settings && operator}
		<LinkTabs label="Settings" items={TABS} current={page.url.pathname} />
	{/if}
	{@render children()}
</main>

<style>
	main {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--dc-space-lg);
		padding-block-start: var(--dc-space-xl);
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
