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
			<a class="link" href="/about" aria-current={current(here === '/about')}>About</a>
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
	/* In the voice of every other thing that is pressed; a person's name as they typed it */
	nav > * {
		color: var(--dc-text-body);
		font: var(--dcg-type-tab);
		letter-spacing: var(--dcg-tracking-caps);
		text-decoration: none;
	}
	nav > :not([aria-label]) {
		text-transform: uppercase;
	}
	nav > :not([aria-label]) {
		flex: none;
	}
	/* A name can be 60 characters: it is cut short, and no word beside it */
	nav > [aria-label] {
		display: block;
		overflow: hidden;
		line-height: var(--dc-target-min);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	nav > :hover {
		color: var(--dc-link);
	}
	nav [aria-current] {
		color: var(--dc-text-strong);
		box-shadow: inset 0 calc(-1 * var(--dc-pick-edge)) var(--portal-on-edge);
	}
	@media (max-width: 30rem) {
		/* Two ways to go stand on a line of their own where they do not fit beside the Portal's name */
		div:has(nav > :nth-child(2)) {
			flex-wrap: wrap;
		}
		nav {
			gap: 0 var(--dc-space-md);
		}
		/* The city's name tells it, and leaves the room to a person's */
		.brand {
			gap: 0;
			font-size: 0;
		}
	}
	@media (max-width: 22rem) {
		.brand span {
			font-size: var(--dc-size-3);
		}
	}
</style>
