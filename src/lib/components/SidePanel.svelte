<script>
	// A panel beside the board: one stands open at a time, at the right of the board, or on a phone under it. It is kept while
	// another one is open, so a form half filled in is still there.
	import { tick, untrack } from 'svelte';
	import { X } from '@dimm-city/ui/icons';
	import { IconButton } from '@dimm-city/ui/game';
	import { click } from './attach.js';
	import { panel } from './PortalStore.js';

	/**
	 * `log`: what it holds is a log, whose lines are read out as they come, and which the keyboard can scroll; `foot` stays in view
	 * under what scrolls.
	 * @type {{ name: 'items' | 'characters' | 'chat' | 'players', title: string, log?: boolean, children: import('svelte').Snippet, foot?: import('svelte').Snippet }}
	 */
	let { name, title, log = false, children, foot } = $props();

	/** @type {HTMLElement | undefined} */
	let root = $state();
	const shown = $derived($panel === name);

	// Opened with a press the panel takes the keyboard; one the table opened by itself does not
	$effect(() => {
		if (shown && untrack(() => /** @type {HTMLElement | null} */ (document.activeElement)?.dataset.tab === name)) root?.focus();
	});

	// Closed with the keyboard in it, whatever closes it: that goes back to the button that opened it, in the bar or on a phone among
	// the tabs
	$effect.pre(() => {
		if (shown || !root?.contains(document.activeElement)) return;
		tick().then(() => {
			const buttons = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(`[data-tab='${name}']`));
			[...buttons].find((button) => button.checkVisibility())?.focus();
		});
	});
	const close = () => ($panel = '');
	/** @param {KeyboardEvent} event */
	function keydown(event) {
		// In a picture's dialog it closes that
		if (event.key !== 'Escape' || event.defaultPrevented || /** @type {Element} */ (event.target).closest('dialog')) return;
		event.stopPropagation();
		close();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="side-panel float" aria-label={title} tabindex="-1" hidden={!shown} onkeydown={keydown} bind:this={root}>
	<header>
		<h2 class="panel-title">{title}</h2>
		<IconButton label="Close {title.toLowerCase()}" {...click(close)}><X /></IconButton>
	</header>
	{#if log}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="body" role="log" aria-label="{title} messages" tabindex="0" data-dc-focus>{@render children()}</div>
	{:else}
		<div class="body" data-dc-focus-room>{@render children()}</div>
	{/if}
	{#if foot}<footer>{@render foot()}</footer>{/if}
</section>

<style>
	.side-panel {
		display: flex;
		flex-direction: column;
		min-height: 0;
		height: 100%;
		background: var(--portal-panel);
		border-inline-start: var(--dc-hairline-width) solid var(--dc-border-strong);
		color: var(--dc-text-body);
		outline: none;
		/* What stands on the panel's own surface (a sheet's head) */
		--dcg-surface-panel: var(--dc-surface-raised);
	}
	.side-panel[hidden] {
		display: none;
	}
	header {
		display: flex;
		flex: none;
		justify-content: space-between;
		align-items: center;
		min-block-size: 3.5rem;
		padding-inline: var(--dc-space-md) var(--dc-space-xs);
		border-block-end: var(--dc-hairline-width) solid var(--dcg-line);
		background: var(--portal-panel-head);
	}
	.body {
		flex: 1;
		min-height: 0;
		padding: var(--dc-space-md);
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	/* One size for every button in a panel, a finger high where fingers press it */
	.body {
		--dc-button-height: var(--dc-target-min);
		--dc-button-face-height: var(--dc-target-min);
		--dc-button-padding-block: 0;
		--dc-button-padding-inline: var(--dc-space-md);
	}
	/* A part of the panel is named as the panel is, smaller */
	.body :global(h3) {
		font: var(--dcg-type-tab);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
	@media (pointer: fine) {
		.body {
			--dc-button-height: 2.25rem;
			--dc-button-face-height: 2.25rem;
		}
	}
	/* A button beside a field is as high as the field */
	.body :global([data-dc='field'] .dc-button) {
		--dc-button-height: var(--dc-target-min);
		--dc-button-face-height: var(--dc-target-min);
	}
	/* While play stands still the dots and the arrows rest as the buttons with words do */
	.side-panel :global([data-dc='icon-button']:is(:disabled, [aria-disabled='true'])) {
		color: var(--dc-border-strong);
		cursor: default;
	}
	footer {
		position: relative;
		flex: none;
		padding: var(--dc-space-md);
		border-block-start: var(--dc-hairline-width) solid var(--dcg-line);
		background: var(--portal-panel-head);
	}
	/* A row's menu under the panel's Close, its dots by the panel's edge like a fold's arrow */
	.body :global([data-dc='menu']:not(.named-menu > *)) {
		margin-inline-end: calc(var(--dc-space-xs) - var(--dc-space-md));
	}
	/* Over the map it is a plate of its own */
	:global(.free) .side-panel {
		position: relative;
		border: 0;
		background: none;
		> header {
			clip-path: polygon(9px 0, 100% 0, 100% 100%, 0 100%, 0 9px);
		}
		> footer {
			clip-path: polygon(0 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%);
		}
	}
	@container portal (max-width: 37.5em) {
		.side-panel {
			border-inline-start: 0;
			border-block-start: var(--dc-hairline-width) solid var(--dc-border-strong);
		}
	}
</style>
