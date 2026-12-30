<script>
	// A button of the table's bar, or of the options under it: an icon alone, its name on hover, on keyboard focus and to a screen
	// reader. `pressed`: the tool in hand, or a choice that is made. `expanded`: what it opens is open. `tab`: the panel it opens.
	// `swatch`: a colour in place of the icon. `key`: the key that does the same, told with the name.
	import SpriteIcon from '../SpriteIcon.svelte';
	import UnreadCount from '../UnreadCount.svelte';

	/**
	 * @type {{
	 *   name: string, icon?: string, swatch?: string, pressed?: boolean, expanded?: boolean, disabled?: boolean, unread?: number, tab?: string, key?: string,
	 *   onclick: (event: MouseEvent) => void, children?: import('svelte').Snippet
	 * }}
	 */
	let { name, icon, swatch, pressed, expanded, disabled = false, unread = 0, tab, key, onclick, children } = $props();
	/** Pressed, and the pointer or the focus is still there: its name has been read, and would cover what the press brought */
	let used = $state(false);
</script>

<button
	type="button"
	class:colour={swatch}
	data-tab={tab}
	aria-label={unread ? `${name}, ${unread} unread` : name}
	aria-pressed={pressed}
	aria-expanded={expanded}
	aria-keyshortcuts={key}
	{disabled}
	data-dc-focus
	onclick={(event) => {
		used = true;
		onclick(event);
	}}
	onpointerleave={() => (used = false)}
	onblur={(event) => (used &&= event.currentTarget.matches(':hover'))}
>
	{#if swatch}<span class="swatch" style:background={swatch}></span>{:else if children}{@render children()}{:else if icon}<SpriteIcon name={icon} />{/if}
	{#if unread}<span class="count"><UnreadCount count={unread} /></span>{/if}
	{#if !used}<span class="name" aria-hidden="true">{name}{#if key}<kbd>{key}</kbd>{/if}</span>{/if}
</button>

<style>
	button {
		/* The marks stand inside the square, so the bar's edge never cuts them */
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		position: relative;
		display: grid;
		place-items: center;
		flex: none;
		inline-size: var(--bar-button, var(--dc-target-min));
		block-size: var(--bar-button, var(--dc-target-min));
		color: var(--dc-text-body);
		transition:
			color var(--dc-dur-state) ease-out,
			background-color var(--dc-dur-state) ease-out;
	}
	/* In hand, chosen or open: as the library draws the current one of its tabs */
	button:is([aria-expanded='true'], [aria-pressed='true']) {
		background: var(--portal-on);
		box-shadow: inset 0 calc(-1 * var(--dc-pick-edge)) var(--portal-on-edge);
		color: var(--dc-text-strong);
	}
	.swatch {
		width: 1.25rem;
		height: 1.25rem;
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
	}
	/* A colour is chosen by a ring round it: the accent behind it would change how it looks */
	button.colour[aria-pressed] {
		background: none;
		box-shadow: none;
	}
	.colour[aria-pressed='true'] > .swatch {
		outline: 2px solid var(--dc-text-strong);
		outline-offset: 2px;
	}
	button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	@media (hover: hover) {
		button:not(:disabled, [aria-pressed='true'], [aria-expanded='true']):hover {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
			color: var(--dc-text-strong);
		}
	}
	/* Under the button, over the board */
	.name {
		position: absolute;
		inset-block-start: calc(100% + var(--dc-space-sm));
		z-index: 3;
		padding: 2px var(--dc-space-sm);
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
		background: var(--portal-panel);
		color: var(--dc-text-strong);
		font: var(--dc-type-small);
		white-space: nowrap;
		pointer-events: none;
		visibility: hidden;
	}
	kbd {
		margin-inline-start: var(--dc-space-sm);
		color: var(--dc-text-muted);
		font: inherit;
	}
	button:focus-visible > .name {
		visibility: visible;
	}
	@media (hover: hover) {
		button:hover > .name {
			visibility: visible;
		}
	}
	/* What it opened, or its options, stand where its name would */
	button:is([aria-expanded='true'], [aria-pressed='true']) > .name {
		visibility: hidden;
	}
	.count {
		position: absolute;
		inset: 0.25rem 0.25rem auto auto;
	}
	@media (forced-colors: active) {
		.swatch {
			forced-color-adjust: none;
		}
		button[aria-pressed='true'] {
			forced-color-adjust: none;
			background: Highlight;
			color: HighlightText;
		}
		button[aria-expanded='true'] {
			outline: 2px solid Highlight;
			outline-offset: -2px;
		}
	}
</style>
