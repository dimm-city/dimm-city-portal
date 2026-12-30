<script>
	// A picture of the table: a file of the table's files, read through the hub's per-request audience check. While it loads, or when
	// the hub refuses it, nothing is drawn (the alt text is not shown for a file that is not there); a refused one is asked for again
	// when what this seat may read may have changed (`pictureAccess`: it came back, an item or a participation changed, a new sitting).
	import LargePicture from './LargePicture.svelte';
	import { pictureAccess, pictureUrl } from './PortalStore.js';

	/** `title`: with it a press shows the picture in the whole window, under that name. @type {{ id: string, alt?: string, title?: string }} */
	let { id, alt = '', title = '' } = $props();
	let large = $state(false);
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

{#if url && title}
	<button type="button" aria-label="Show the picture of {title} large" data-dc-focus onclick={() => (large = true)}><img src={url} {alt} loading="lazy" /></button>
	{#if large}<LargePicture {url} {alt} {title} onclose={() => (large = false)} />{/if}
{:else if url}<img src={url} {alt} loading="lazy" />{/if}

<style>
	button {
		position: relative;
		display: block;
		width: fit-content;
		max-width: 100%;
		cursor: zoom-in;
	}
	img {
		display: block;
		max-width: 100%;
		max-height: 20rem;
		object-fit: contain;
	}
</style>
