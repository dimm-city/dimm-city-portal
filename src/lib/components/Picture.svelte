<script>
	// A picture of the table: a file of the table's files, read through the hub's per-request audience check. While it loads, or when
	// the hub refuses it, nothing is drawn (the alt text is not shown for a file that is not there); a refused one is asked for again
	// when what this seat may read may have changed (`pictureAccess`: it came back, an item or a participation changed, a new sitting).
	import { pictureAccess, pictureUrl } from './PortalStore.js';

	/** @type {{ id: string, alt?: string }} */
	let { id, alt = '' } = $props();
	let url = $state('');
	let shown = '';
	$effect(() => {
		const wanted = id;
		void $pictureAccess;
		if (shown !== wanted) {
			url = '';
			shown = wanted;
		}
		// Asked again each time: a file read already answers at once, and one read anew in a new sitting may be another picture.
		pictureUrl(wanted).then(
			(u) => {
				if (shown === wanted) url = u;
			},
			() => {
				if (shown === wanted) url = '';
			}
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
