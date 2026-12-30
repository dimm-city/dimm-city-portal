<script>
	// Said on the board while the host's page shows a scene that is not on the table, with the two ways on.
	import { openScene, playStopped, sceneId, showScene, tableScene } from './PortalStore.js';
	import { toast } from './toast.js';

	let busy = $state(false);

	/** @param {Promise<{ ok: boolean, error?: string }>} change */
	async function go(change) {
		busy = true;
		const { ok, error } = await change;
		busy = false;
		if (!ok) toast.push(error ?? '', { classes: ['warning'] });
	}
</script>

<div role="group" aria-label="This scene">
	<p role="status">Only you see this scene.</p>
	<div>
		{#if !$playStopped}<button type="button" class="do" disabled={busy} data-dc-focus onclick={() => go(showScene($sceneId))}>Show to players</button>{/if}
		<button type="button" disabled={busy} data-dc-focus onclick={() => go(openScene($tableScene))}>Back to the table</button>
	</div>
</div>

<style>
	[role='group'] {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: var(--dc-space-xs) var(--dc-space-md);
		padding: var(--dc-space-xs) var(--dc-space-xs) var(--dc-space-xs) var(--dc-space-md);
		border: var(--dc-hairline-width) solid var(--dc-accent);
		background: var(--portal-panel);
		color: var(--dc-text-strong);
		font: var(--dc-type-small);
		pointer-events: auto;
	}
	[role='group'] div {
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
