<script>
	// A page's title, how what it names stands now, and at its end what can be done with it.

	/** `named`: the title is a name somebody typed, and is set as they typed it. @type {{ title: string, named?: boolean, note?: string, actions?: import('svelte').Snippet }} */
	let { title, named = false, note = '', actions } = $props();
</script>

<header>
	<div class="title">
		<h1 class:named>{title}</h1>
		{#if note}<p>{note}</p>{/if}
	</div>
	{#if actions}<div class="do">{@render actions()}</div>{/if}
</header>

<style>
	/* The title at the start, what can be done at the end; under the title in a narrow window */
	header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: var(--dc-space-md);
	}
	.title {
		flex: 1000 1 14rem;
		overflow-wrap: anywhere;
	}
	.do {
		flex: 1 0 auto;
		max-inline-size: 100%;
		align-items: center;
		justify-content: end;
	}
	/* On a phone they stand under each other, the main one, the last, first */
	@media (max-width: 30rem) {
		.do {
			flex-wrap: wrap-reverse;
		}
	}
	p {
		margin-block-start: var(--dc-space-xs);
		color: var(--dc-text-muted);
		font: var(--dcg-type-mono-small);
		letter-spacing: var(--dcg-tracking-mono);
		text-transform: uppercase;
	}
	/* A name somebody typed is set in the label face, as on its card: the brush face has few letters of other languages */
	h1.named {
		font: 700 var(--dc-size-7) / 1.2 var(--dc-font-label);
		letter-spacing: var(--dcg-tracking-caps);
		word-spacing: normal;
		text-wrap: balance;
	}
</style>
