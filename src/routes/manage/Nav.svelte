<script>
	// The bar over every page but the board: the Portal's name, which leads home, and at the end the settings and who is signed in.
	import { click } from '../../lib/components/attach.js';
	import { page } from '$app/state';
	import { sharing } from '../sharing.js';
	import { me, providers } from './account.js';

	/** `operator`: the page is theirs; `onsignout`: for a host who came by their host link (a person signs out on their account page). @type {{ operator?: boolean, onsignout?: () => void }} */
	let { operator = false, onsignout } = $props();
	const here = $derived(page.url.pathname);
	/** @param {boolean} is */
	const current = (is) => (is ? 'page' : undefined);
</script>

<header>
	<div class="page-column">
		<a class="brand" href="/" aria-current={current(here === '/')}><span>Dimm City</span> Portal</a>
		<nav aria-label="Portal">
			{#if operator || $sharing?.state}<a class="link" href="/settings" aria-current={current(here === '/settings' || here.startsWith('/admin'))}>Settings</a>{/if}
			{#if $me}<a class="link" href="/account" aria-label="{$me.name}, your account" aria-current={current(here === '/account')}>{$me.name}</a>
			{:else if $providers.length > 0}<a class="link" href="/account" aria-current={current(here === '/account')}>Sign in</a>{/if}
			{#if onsignout}<button type="button" class="link" data-dc-focus {...click(onsignout)}>Sign out</button>{/if}
		</nav>
	</div>
</header>

<style>
	header {
		border-block-end: var(--dc-hairline-width) solid var(--dcg-line);
		background: var(--portal-panel);
	}
	div {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0 var(--dc-space-md);
		min-block-size: 3.5rem;
	}
	.brand {
		display: flex;
		flex: none;
		align-items: baseline;
		gap: var(--dc-space-sm);
		min-block-size: var(--dc-target-min);
		align-items: center;
		font: var(--dcg-type-tab);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
		text-decoration: none;
		color: var(--dc-text-muted);
	}
	.brand span {
		font: 400 var(--dc-size-4) / 1 var(--dc-font-logo);
		letter-spacing: normal;
		color: var(--dc-accent);
	}
	.brand:hover {
		color: var(--dc-text-strong);
	}
	nav {
		display: flex;
		min-inline-size: 0;
		gap: 0 var(--dc-space-lg);
	}
	nav > * {
		color: var(--dc-text-body);
	}
	/* A name can be 60 characters */
	nav a:last-child {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	nav [aria-current] {
		color: var(--dc-text-strong);
		font-weight: bold;
	}
	@media (max-width: 30rem) {
		nav {
			gap: 0 var(--dc-space-md);
		}
	}
</style>
