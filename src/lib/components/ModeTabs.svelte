<script>
	// The form's two uses, side by side above it: a table is created, or joined by its ID.
	import { joinRefusal, nameRefusal, sessionMode } from './PortalStore.js';

	/** @param {'create' | 'join'} mode */
	function pick(mode) {
		$joinRefusal = '';
		$nameRefusal = '';
		$sessionMode = mode;
	}
</script>

<div class="modes" role="group" aria-label="Create or join">
	<button type="button" data-dc-focus aria-pressed={$sessionMode !== 'join'} onclick={() => pick('create')}>Create a table</button>
	<button type="button" data-dc-focus aria-pressed={$sessionMode === 'join'} onclick={() => pick('join')}>Join a table</button>
</div>

<style>
	/* The head of the panel they stand in, from edge to edge */
	.modes {
		display: grid;
		flex: 1;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		align-self: stretch;
		margin-block: calc(-1 * var(--dcg-head-padding-block));
		margin-inline: calc(-1 * var(--dcg-panel-padding));
	}
	button {
		padding: var(--dc-space-sm);
		/* Above too, so the words stand in the middle */
		border-block: 3px solid transparent;
		font: var(--dcg-type-tab);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
		color: var(--dc-text-muted);
	}
	button:hover {
		color: var(--dc-text-strong);
	}
	button[aria-pressed='true'] {
		border-block-end-color: var(--portal-on-edge);
		background: var(--portal-on);
		color: var(--dc-text-strong);
	}
	/* Over a form in one line they are as wide as their words, and start where its fields do */
	@container (width >= 44rem) {
		.modes {
			grid-template-columns: repeat(2, auto);
			justify-content: start;
		}
		button {
			padding-inline: var(--dcg-panel-padding);
		}
	}
	@media (forced-colors: active) {
		/* These colours show a see-through line too */
		button {
			border-block-color: Canvas;
		}
		button[aria-pressed='true'] {
			border-block-end-color: Highlight;
		}
	}
</style>
