<script>
	// A picture of the table: a file of the table's files, read through the hub's per-request audience check. While it loads, or when
	// the hub refuses it, nothing is drawn (the alt text is not shown for a file that is not there).
	import { pictureUrl } from './PortalStore.js';

	/** @type {{ id: string, alt?: string }} */
	let { id, alt = '' } = $props();
	let url = $state('');
	$effect(() => {
		const wanted = id;
		url = '';
		pictureUrl(wanted).then(
			(u) => {
				if (wanted === id) url = u;
			},
			() => {}
		);
	});
</script>

{#if url}<img src={url} {alt} loading="lazy" />{/if}

<style>
	img {
		display: block;
		max-width: 100%;
		max-height: 12rem;
		object-fit: contain;
	}
</style>
