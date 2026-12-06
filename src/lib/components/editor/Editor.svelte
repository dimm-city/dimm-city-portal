<script>
	import 'js-draw/bundledStyles';
	import './Editor.css';
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import { beginCommandSync, player } from '../PortalStore.js';
	import { createPortalEditor } from './Editor.js';

	let { backgroundImageUrl } = $props();
	/**
	 * @type {HTMLElement}
	 */
	let editorElement = $state();

	// One editor per mount: it is built here and taken down when the session ends, so a later
	// session starts from nothing. The toolbar is built once, for the role the player has now.
	onMount(() => {
		const instance = createPortalEditor(editorElement, {
			backgroundImageUrl,
			isHost: get(player)?.host === true
		});
		beginCommandSync();
		return () => instance.destroy();
	});
</script>

<div class="editor-container">
	<div bind:this={editorElement}></div>
</div>

<style>
	.editor-container {
		display: grid;
		width: 100%;
		height: 100%;
		position: relative;
		container-type: inline-size;
	}
</style>
