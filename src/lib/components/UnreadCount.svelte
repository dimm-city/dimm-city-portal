<script>
	// How much came in while a panel was closed, on the button that opens it. The button's name says it too.
	/** @type {{ count: number }} */
	let { count } = $props();
</script>

<span aria-hidden="true">{count > 99 ? '99+' : count}</span>

<style>
	span {
		display: grid;
		place-items: center;
		min-inline-size: 1.125rem;
		block-size: 1.125rem;
		padding-inline: 0.25rem;
		border-radius: 0.5625rem;
		background: var(--dc-link);
		color: var(--dc-surface-page);
		font-size: 0.6875rem;
		font-weight: bold;
		line-height: 1;
	}
	@media (forced-colors: active) {
		span {
			forced-color-adjust: none;
			background: Highlight;
			color: HighlightText;
		}
	}
</style>
