<script>
	// Something said on the board that stays until it is over, with what can be done about it.
	/**
	 * `yours`: it is this seat's to act on now, and stands out. `steady`: its words change while its button is pressed again and again,
	 * which stays where it is.
	 * @type {{
	 *   label: string,
	 *   actions?: { label: string, main?: boolean, onpress?: () => unknown, href?: string }[],
	 *   busy?: boolean,
	 *   yours?: boolean,
	 *   steady?: boolean,
	 *   children: import('svelte').Snippet
	 * }}
	 */
	let { label, actions = [], busy = false, yours = false, steady = false, children } = $props();
</script>

<div class={["note plate", { yours, steady }]} role="group" aria-label={label}>
	<p role="status">{@render children()}</p>
	{#if actions.length}
		<div>
			{#each actions as { label, main, onpress, href } (label)}
				{#if href}<a class="act" class:do={main} {href} data-dc-focus>{label}</a>
				{:else}<button type="button" class="act" class:do={main} disabled={busy} data-dc-focus onclick={onpress}>{label}</button>{/if}
			{/each}
		</div>
	{/if}
</div>

<style>
	.note {
		/* As high with a button as without */
		--act: 2.25rem;
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--dc-space-md);
		min-block-size: calc(var(--act) + 2 * var(--dc-space-xs));
		font: var(--dc-type-body);
		pointer-events: auto;
	}
	.note.plate {
		--plate-edge: var(--dc-accent);
		padding: var(--dc-space-xs) var(--dc-space-md);
		color: var(--dc-text-strong);
	}
	/* What is the case now has this colour all through the app: here all of the plate */
	.note.yours {
		--plate-edge: var(--portal-on-edge);
		color: var(--dc-text-on-accent);
		&::after {
			content: none;
		}
	}
	/* Its last button by the edge */
	.note.plate:has(.act) {
		padding-inline-end: var(--dc-space-sm);
	}
	p {
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.steady {
		inline-size: 30rem;
		max-inline-size: 100%;
		justify-content: space-between;
	}
	.note div {
		display: flex;
		flex: none;
	}
	.act {
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		position: relative;
		display: grid;
		place-items: center;
		min-block-size: var(--act);
		padding-inline: var(--dc-space-md);
		color: var(--dc-link);
		font: var(--dcg-type-tab);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
		text-decoration: none;
	}
	.do {
		--dc-focus: var(--dc-text-on-accent);
		background: var(--dc-accent);
		color: var(--dc-text-on-accent);
	}
	/* What is said and what can be done about it share the line of a narrow board, each at its end */
	@container board (max-width: 37.5em) {
		.note {
			justify-content: space-between;
			gap: var(--dc-space-sm);
			font: var(--dc-type-small);
		}
		.act {
			padding-inline: var(--dc-space-sm);
		}
	}
	@media (pointer: coarse) {
		.note {
			--act: var(--dc-target-min);
		}
	}
	@media (hover: hover) {
		.act:not(.do, :disabled):hover {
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
