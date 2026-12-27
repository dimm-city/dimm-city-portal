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
	/* The tabs are their card's title to the eye; its heading is read out */
	:global([data-dc='card']):has(.modes) :global(h2) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.modes {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		/* The space the card keeps under its title */
		margin-block-start: calc(-1 * var(--dc-space-md));
		border-block-end: var(--dc-hairline-width) solid var(--dc-border);
	}
	button {
		min-height: var(--dc-target-min);
		padding: var(--dc-space-sm);
		margin-block-end: calc(-1 * var(--dc-hairline-width));
		border-block-end: 3px solid transparent;
		font: var(--dc-type-button);
		letter-spacing: var(--dc-type-label-tracking);
		text-transform: var(--dc-type-label-case);
		color: var(--dc-text-body);
	}
	button:hover {
		color: var(--dc-link-hover);
	}
	button[aria-pressed='true'] {
		border-block-end-color: var(--dc-accent);
		color: var(--dc-accent);
	}
	/* Each on one line of a phone */
	@media (max-width: 30rem) {
		.modes {
			grid-template-columns: repeat(2, auto);
		}
		button {
			padding-inline: 0;
			letter-spacing: 0.04em;
		}
	}
	@media (forced-colors: active) {
		/* These colours show a see-through line too */
		button {
			border-block-end-color: Canvas;
		}
		button[aria-pressed='true'] {
			border-block-end-color: Highlight;
		}
	}
</style>
