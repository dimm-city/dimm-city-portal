<script>
	// One board on its own, opened when this mounts (never on the server): `BoardEditor` makes a new one whenever its board changes.
	import { onMount } from 'svelte';
	import { ToastRegion } from '@dimm-city/ui/game';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/game/fonts.css';
	import '@dimm-city/ui/game/theme.css';
	import Questions from './Questions.svelte';
	import { toast, toasts } from './toast.js';
	import { endBoard, startBoard } from './PortalStore.js';
	import './styles.css';

	/** @type {{ board?: Record<string, any> | null, files?: { id: string, type: string, sha256?: string, data: string }[], theme?: string, onsave: (saved: { board: import('./editor/savedBoard.js').Board, files: { id: string, type: string, sha256: string, data: string }[] }) => void }} */
	let { board = null, files = [], theme = 'system', onsave } = $props();
	/** @type {import('svelte').Component<any> | null} */
	let Editor = $state(null);
	let started = $state(false);
	onMount(() => {
		startBoard(board, files);
		started = true;
		import('./editor/Editor.svelte').then((m) => (Editor = m.default), (e) => {
			console.error('The editor could not load', e);
			toast.push('The editor could not be loaded. Reload the page to try again.', { classes: ['error'] });
		});
		return endBoard;
	});
</script>

<div class="portal-container in-session host" data-dc-theme={theme}>
	<ToastRegion {toasts} placement="top" max={2} />
	<Questions />
	{#if Editor && started}<Editor {onsave} />{:else}<p class="portal-loading" role="status">Opening the board…</p>{/if}
</div>

<style>
	/* The table's layout (Portal.svelte) without its panels and dice: the bar, then the board */
	.portal-container {
		position: relative;
		isolation: isolate;
		display: grid;
		grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
		width: 100%;
		height: var(--portal-board-height, 100dvh);
		container: portal / inline-size;
		--dcg-toast-inset: calc(var(--portal-toast-top, 0px) + 1rem);
		--dcg-toast-padding-block: 2px;
	}
	.portal-container > :global(*) {
		--portal-tools-start: 19rem;
	}
	.portal-container > :global(.bar) {
		grid-area: 1 / 1;
	}
	.portal-container > :global(.editor-container) {
		grid-area: 2 / 1;
	}
	.portal-loading {
		grid-area: 1 / 1 / -1;
	}
</style>
