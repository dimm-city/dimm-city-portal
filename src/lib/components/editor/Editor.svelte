<script>
	import 'js-draw/bundledStyles';
	import './Editor.css';
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import ChatPanel from '../ChatPanel.svelte';
	import { beginCommandSync, chatAnnouncement, chatOpen, player } from '../PortalStore.js';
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
		return () => {
			instance?.destroy();
		};
	});
</script>

<div class="editor-container">
	<div bind:this={editorElement}></div>
	{#if $chatOpen}<ChatPanel />{/if}
	<div class="chat-announcement" aria-live="polite">{$chatAnnouncement}</div>
</div>

<style>
	.editor-container {
		display: grid;
		/* The toolbar's width must not set the track's: the editor is as wide as the window. */
		grid-template-columns: minmax(0, 1fr);
		/* js-draw's hover label of the last button hangs past the right edge; clip it, so the page does not widen. */
		overflow-x: clip;
		width: 100%;
		height: 100%;
		position: relative;
		container-type: inline-size;
	}
	/* Read out, never seen, and out of the layout. */
	.chat-announcement {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
