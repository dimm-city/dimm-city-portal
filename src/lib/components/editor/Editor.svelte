<script>
	import 'js-draw/bundledStyles';
	import './Editor.css';
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import { beginCommandSync, editor, player, resyncRequests } from '../PortalStore.js';
	import { createPortalEditor } from './Editor.js';

	let { backgroundImageUrl } = $props();
	/**
	 * @type {HTMLElement}
	 */
	let editorElement = $state();

	/** @type {{ destroy: () => void } | null} */
	let instance = null;

	// One editor per mount: it is built here and taken down when the session ends, so a later
	// session starts from nothing. The toolbar is built once, for the role the player has now.
	// When the canvas has to be rebuilt from the hub's log the editor asks for a fresh one and the
	// old one is simply destroyed.
	/** @param {import('js-draw').Mat33} [viewport] */
	function start(viewport) {
		instance = createPortalEditor(editorElement, {
			backgroundImageUrl,
			isHost: get(player)?.host === true,
			viewport,
			rebuild: (view) => {
				instance?.destroy();
				start(view);
			}
		});
		beginCommandSync();
	}

	onMount(() => {
		start();
		// The connection dropped while a change was being sent: take the log as the truth.
		let seen = get(resyncRequests);
		const unsubscribe = resyncRequests.subscribe((count) => {
			if (count === seen) return;
			seen = count;
			if (!instance) return;
			// Same as the refusal path: a fresh editor that replays the log, in the user's current view.
			const view = get(editor)?.viewport.transform;
			instance.destroy();
			start(view);
		});
		return () => {
			unsubscribe();
			instance?.destroy();
		};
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
