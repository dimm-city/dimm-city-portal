<script>
	// Something said on the board that stays until it is over, with what can be done about it.
	/**
	 * @type {{
	 *   label: string,
	 *   actions?: { label: string, main?: boolean, onpress: () => unknown }[],
	 *   busy?: boolean,
	 *   children: import('svelte').Snippet
	 * }}
	 */
	let { label, actions = [], busy = false, children } = $props();
</script>

<div class="note" role="group" aria-label={label}>
	<p role="status">{@render children()}</p>
	{#if actions.length}
		<div>
			{#each actions as { label, main, onpress } (label)}
				<button type="button" class:do={main} disabled={busy} data-dc-focus onclick={onpress}>{label}</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.note {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: var(--dc-space-xs) var(--dc-space-md);
		padding: var(--dc-space-xs) var(--dc-space-md);
		border: var(--dc-hairline-width) solid var(--dc-accent);
		background: var(--portal-panel);
		color: var(--dc-text-strong);
		font: var(--dc-type-small);
		pointer-events: auto;
	}
	/* Its last button by the edge */
	.note:has(button) {
		padding-inline-end: var(--dc-space-xs);
	}
	p {
		overflow-wrap: anywhere;
	}
	.note div {
		display: flex;
		flex-wrap: wrap;
	}
	button {
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		position: relative;
		display: grid;
		place-items: center;
		min-block-size: 2.25rem;
		padding-inline: var(--dc-space-md);
		color: var(--dc-text-body);
	}
	.do {
		background: var(--dc-accent);
		color: var(--dc-text-on-accent);
		font-weight: bold;
	}
	/* What is said and what can be done about it share the line of a phone */
	@container portal (max-width: 37.5em) {
		button {
			padding-inline: var(--dc-space-sm);
		}
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--dc-target-min);
		}
	}
	@media (hover: hover) {
		button:not(.do, :disabled):hover {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
			color: var(--dc-text-strong);
		}
	}
	@media (forced-colors: active) {
		.do {
			forced-color-adjust: none;
			background: Highlight;
			color: HighlightText;
		}
	}
</style>
