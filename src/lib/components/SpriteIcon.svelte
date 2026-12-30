<script>
	// One icon of the Bootstrap Icons sprite: decoration, sized by the text it stands in unless its place sizes it.
	import { assetUrl } from './assets.js';

	/** @type {{ name: string }} */
	let { name } = $props();
</script>

<svg fill="currentColor" aria-hidden="true"><use href="{assetUrl('/assets/bootstrap-icons.svg')}#{name}" /></svg>

<style>
	svg {
		width: 1.25em;
		height: 1.25em;
		flex: none;
	}
</style>
