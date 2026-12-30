<script>
	// A list of a character's sheet under its name: opened and shut there, and `add`, the form that adds to it, opened at the name's end.
	// Whether a list stands open is remembered on this device.
	import { tick } from 'svelte';
	import { ChevronDown } from '@dimm-city/ui/icons';
	import { getLocalValue, setLocalValue } from './StoreUtils.js';
	import WhilePlaying from './WhilePlaying.svelte';

	const KEPT = 'dc-portal-sheet';
	/** @type {{ title: string, count?: number, id: string, opened: boolean, add?: import('svelte').Snippet<[() => void]>, children: import('svelte').Snippet }} `count`: of what is in it, none for a part that is no list; `id`: what it is remembered by; `opened`: how it stands until then */
	let { title, count, id, opened, add, children } = $props();

	let open = $derived(getLocalValue(KEPT)?.[id] ?? opened);
	let adding = $state(false);
	/** @type {HTMLElement | undefined} */
	let root = $state();

	/** @param {boolean} on */
	function turn(on) {
		open = on;
		setLocalValue(KEPT, { ...getLocalValue(KEPT), [id]: on });
		if (on) tick().then(() => root?.scrollIntoView({ block: 'nearest' }));
	}
	/** @param {boolean} on */
	async function write(on) {
		adding = on;
		await tick();
		/** @type {HTMLElement | null | undefined} */ (root?.querySelector(on ? 'form :is(input, select)' : '.add'))?.focus();
	}
</script>

<section aria-label={title} bind:this={root}>
	<header>
		{#if count !== 0}
			<button type="button" class="name" aria-expanded={open} data-dc-focus onclick={() => turn(!open)}><span>{title}</span>{#if count}<small>{count}</small>{/if}<ChevronDown /></button>
		{:else}<span class="name none"><span>{title}</span><small>None</small></span>{/if}
		{#if add}<WhilePlaying><button type="button" class="add" aria-label="Add: {title}" aria-expanded={adding} data-dc-focus onclick={() => write(!adding)}>Add</button></WhilePlaying>{/if}
	</header>
	{#if adding}
		<div
			class="form"
			role="presentation"
			onkeydown={(event) => {
				if (event.key !== 'Escape') return;
				event.stopPropagation();
				write(false);
			}}
		>
			{@render add?.(() => write(false))}
		</div>
	{/if}
	{#if count !== 0 && open}{@render children()}{/if}
</section>

<style>
	section {
		border-block-end: var(--dc-hairline-width) solid var(--dcg-line);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.name,
	.add {
		position: relative;
		display: flex;
		align-items: center;
		gap: var(--dc-space-sm);
		min-block-size: var(--dc-target-min);
		font: var(--dcg-type-tab);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
	/* What lights up under the pointer reaches past the words, which stand on the panel's edges */
	.name {
		flex: 1;
		padding-inline: var(--dc-space-sm);
		margin-inline-start: calc(-1 * var(--dc-space-sm));
		color: var(--dc-text-strong);
		text-align: start;
		&:last-child {
			margin-inline-end: calc(-1 * var(--dc-space-sm));
		}
	}
	.name > :global(svg) {
		flex: none;
		inline-size: 1em;
		block-size: 1em;
		color: var(--dc-link);
	}
	.name[aria-expanded='false'] > :global(svg) {
		rotate: -90deg;
	}
	small {
		color: var(--dc-text-muted);
		font: var(--dcg-type-mono-small);
		letter-spacing: var(--dcg-tracking-mono);
	}
	.add {
		padding-inline: var(--dc-space-sm);
		margin-inline-end: calc(-1 * var(--dc-space-sm));
		color: var(--dc-link);
	}
	.add:disabled {
		opacity: 0.45;
		cursor: default;
	}
	@media (hover: hover) {
		button:not(:disabled):hover {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
			color: var(--dc-text-strong);
		}
	}
	.form {
		padding-block: var(--dc-space-xs) var(--dc-space-md);
	}
</style>
