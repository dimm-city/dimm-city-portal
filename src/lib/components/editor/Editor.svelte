<script>
	import 'js-draw/bundledStyles';
	import './Editor.css';
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import ChatPanel from '../ChatPanel.svelte';
	import { Notice } from '@dimm-city/ui/game';
	import { beginCommandSync, chatAnnouncement, chatOpen, isHost, player, playStopped } from '../PortalStore.js';
	import { createPortalEditor } from './Editor.js';
	import { finishMenus } from './menus.js';

	/** `children` stand on the board, under the toolbar. @type {{ backgroundImageUrl?: string, children?: import('svelte').Snippet }} */
	let { backgroundImageUrl, children } = $props();
	/**
	 * @type {HTMLElement}
	 */
	let editorElement = $state();
	/** @type {HTMLElement} */
	let onBoard = $state();

	/** @type {{ destroy: () => void } | null} */
	let instance = null;
	/** The board holds nothing yet. */
	let empty = $state(false);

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
			onempty: (nothing) => (empty = nothing),
			rebuild: (view) => {
				instance?.destroy();
				start(view);
			}
		});
		beginCommandSync();
	}

	// js-draw builds its own controls, some only when a menu first opens: each one takes the library's
	// focus marks (focus.css) in place of the browser's outline (a field is marked round its parent, its
	// label or row)
	const CONTROL = 'button, [role="button"], [role="switch"], [role="menuitem"]';
	const FIELD = '.toolbar-edgemenu-container :is(input, select, textarea)';
	function markControls() {
		finishMenus(editorElement);
		// The canvas was two Tab stops: itself, then its hidden keyboard field (which a screen reader
		// announces with js-draw's instructions). The field is the one stop; its keys reach the canvas's
		// listeners all the same, and the canvas shows the marks round it. A click still focuses the canvas.
		const canvas = editorElement.querySelector('.imageEditorRenderArea:not([data-dc-focus])');
		if (canvas) {
			canvas.setAttribute('data-dc-focus', 'within');
			canvas.setAttribute('data-dc-focus-backing', '');
			canvas.tabIndex = -1;
		}
		// The toolbar ends at a rule, and a tool's menu is a scroller of controls (focus.css)
		for (const bar of editorElement.querySelectorAll('.toolbar-edge-toolbar:not([data-dc-focus-bar])'))
			bar.setAttribute('data-dc-focus-bar', '');
		for (const menu of editorElement.querySelectorAll('.toolbar-edgemenu:not([data-dc-focus-room])'))
			menu.setAttribute('data-dc-focus-room', '');
		for (const control of editorElement.querySelectorAll(`:is(${CONTROL}):not([data-dc-focus], [aria-hidden])`)) {
			control.setAttribute('data-dc-focus', '');
		}
		for (const field of editorElement.querySelectorAll(FIELD)) {
			const frame = field.parentElement;
			if (frame && !frame.hasAttribute('data-dc-focus')) frame.setAttribute('data-dc-focus', 'within');
		}
		// The text tool's "Text to insert" box sits in its own overlay, outside the canvas: the overlay
		// is its host
		const textBox = editorElement.querySelector('.textEditorOverlay:not([data-dc-focus])');
		if (textBox) {
			textBox.setAttribute('data-dc-focus', 'within');
			textBox.setAttribute('data-dc-focus-backing', '');
		}
	}

	// A toolbar button's name (js-draw's label, shown on hover and for a moment on focus) opens under
	// the whole toolbar, clear of its icons at any text size: Editor.css places it at this line
	function placeLabels() {
		const toolbar = editorElement.querySelector('.toolbar-root');
		if (!toolbar) return;
		const bottom = toolbar.getBoundingClientRect().bottom - editorElement.getBoundingClientRect().top;
		editorElement.parentElement?.style.setProperty('--portal-toolbar-bottom', `${Math.round(bottom)}px`);
		// The toasts are in the browser's top layer, so they stand against the window: under the toolbar there, and the notices
		// on the board (on the portal's root, which they hang from; it follows a scroll or a resize)
		const notices = onBoard.getBoundingClientRect();
		const inWindow = Math.max(0, Math.round(notices.height ? notices.bottom : toolbar.getBoundingClientRect().bottom));
		editorElement.closest('.portal-container')?.style.setProperty('--portal-toolbar-window-bottom', `${inWindow}px`);
	}

	// A pressed toolbar button's name goes until the pointer comes back, instead of lying on the board
	/** @param {Event} event */
	function hideName(event) {
		const button = event.target instanceof Element ? event.target.closest('.toolbar-edge-toolbar .toolbar-button') : null;
		button?.setAttribute('data-pressed', '');
		button?.addEventListener('pointerleave', () => button.removeAttribute('data-pressed'), { once: true });
	}

	// js-draw lifts the "Text to insert" box by the font's ascent (a transform), so the box's overlay,
	// the marks' host, sits a line lower than the text: the marks go round the box where it is drawn
	/** @param {Event} event */
	function frameTextBox(event) {
		const box = /** @type {HTMLElement} */ (event.target);
		if (!(box instanceof HTMLTextAreaElement) || !box.parentElement?.matches('.textEditorOverlay')) return;
		const host = box.parentElement;
		requestAnimationFrame(() => {
			// The box goes when it is typed out (Enter, Escape, a click elsewhere)
			if (!box.isConnected) return;
			const lift = new DOMMatrix(getComputedStyle(box).transform).m42;
			host.style.setProperty('--text-box-top', `${box.offsetTop + lift}px`);
			host.style.setProperty('--text-box-left', `${box.offsetLeft}px`);
			host.style.setProperty('--text-box-width', `${box.offsetWidth}px`);
			host.style.setProperty('--text-box-height', `${box.offsetHeight}px`);
		});
	}

	// Escape closes every tool menu: js-draw closes one on Escape unless a tool took the key first, and the selection tool
	// takes it (to clear the selection) while its own menu is open. The menu's close button does what js-draw's Escape does.
	/** @param {KeyboardEvent} event */
	function escapeCloses(event) {
		if (event.key !== 'Escape' || !(event.target instanceof Element)) return;
		const menu = event.target.closest('.toolbar-edgemenu');
		const close = menu?.querySelector(':scope > button.drag-elem');
		if (!(close instanceof HTMLElement)) return;
		event.stopPropagation();
		close.click();
	}

	onMount(() => {
		start();
		editorElement.addEventListener('keyup', escapeCloses, { capture: true });
		editorElement.addEventListener('pointerdown', hideName);
		// js-draw sets the box's size and lift when it opens and as it is typed in
		editorElement.addEventListener('focusin', frameTextBox);
		editorElement.addEventListener('input', frameTextBox);
		markControls();
		placeLabels();
		const observer = new MutationObserver(() => {
			markControls();
			placeLabels();
		});
		observer.observe(editorElement, { childList: true, subtree: true });
		const sizes = new ResizeObserver(placeLabels);
		sizes.observe(editorElement);
		sizes.observe(onBoard);
		// Any scroll that moves the toolbar in the window (the page around the portal, or a scroller in it)
		addEventListener('scroll', placeLabels, { capture: true, passive: true });
		addEventListener('resize', placeLabels);
		return () => {
			observer.disconnect();
			sizes.disconnect();
			removeEventListener('scroll', placeLabels, { capture: true });
			removeEventListener('resize', placeLabels);
			editorElement.removeEventListener('focusin', frameTextBox);
			editorElement.removeEventListener('input', frameTextBox);
			editorElement.removeEventListener('keyup', escapeCloses, { capture: true });
			editorElement.removeEventListener('pointerdown', hideName);
			instance?.destroy();
			editorElement.closest('.portal-container')?.style.removeProperty('--portal-toolbar-window-bottom');
		};
	});
</script>

<div class="editor-container">
	<div bind:this={editorElement}></div>
	<div class="on-board" bind:this={onBoard}>
		{@render children?.()}
		{#if empty && $isHost && !$playStopped}<Notice>Start with a map: add a picture with Image, draw one, or load a saved scene.</Notice>{/if}
	</div>
	{#if $chatOpen}<ChatPanel />{/if}
	<div class="chat-announcement" aria-live="polite">{$chatAnnouncement}</div>
</div>

<style>
	.editor-container {
		display: grid;
		/* The toolbar's width must not set the track's: the editor is as wide as the window. */
		grid-template-columns: minmax(0, 1fr);
		/* Nor the drawing's height the row's: the board shrinks with the window as it grows with it. */
		grid-template-rows: minmax(0, 1fr);
		/* js-draw's hover label of the last button hangs past the right edge; clip it, so the page does not widen. */
		overflow-x: clip;
		width: 100%;
		height: 100%;
		position: relative;
		container-type: inline-size;
	}
	/* The notices, centred under the toolbar, as wide as their words, and no wider than reads well */
	.on-board {
		display: grid;
		justify-items: center;
		gap: var(--dc-space-sm);
		position: absolute;
		top: calc(var(--portal-toolbar-bottom, 0px) + var(--dc-space-sm));
		inset-inline: var(--dc-space-sm);
		z-index: 0;
		width: fit-content;
		max-width: min(40rem, 100% - 2 * var(--dc-space-sm));
		margin-inline: auto;
		/* Words over the board: what is drawn under them is not lost */
		pointer-events: none;
	}
	.on-board :global(a) {
		pointer-events: auto;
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
