<script>
	// The table's board editor for one board on its own: no table, no hub, no players. It is given a scene of a room export (its
	// `board`, or none for an empty one) with the export's `files`, and tells `onsave` the board and the files it names in the same shape.
	// The store is the page's one, so a page holds one table or one editor: a second `startBoard` throws (PortalStore.js).
	import { onDestroy, onMount, untrack } from 'svelte';
	import { ConfirmDialog, ToastRegion } from '@dimm-city/ui/game';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/game/fonts.css';
	import '@dimm-city/ui/game/theme.css';
	import { answer, question } from './confirm.js';
	import { toast, toasts } from './toast.js';
	import { endBoard, startBoard } from './PortalStore.js';
	import './styles.css';

	/** @type {{ board?: Record<string, any> | null, files?: { id: string, type: string, sha256?: string, data: string }[], onsave: (saved: { board: import('./editor/savedBoard.js').Board, files: { id: string, type: string, sha256: string, data: string }[] }) => void }} */
	let { board = null, files = [], onsave } = $props();
	/** @type {import('svelte').Component<any> | null} */
	let Editor = $state(null);
	// Read once, on purpose: the board it is opened on
	untrack(() => startBoard(board, files));
	onMount(() => {
		import('./editor/Editor.svelte').then((m) => (Editor = m.default), (e) => {
			console.error('The editor could not load', e);
			toast.push('The editor could not be loaded. Reload the page to try again.', { classes: ['error'] });
		});
	});
	onDestroy(endBoard);
	let asking = $state(false);
	/** @type {import('./confirm.js').Question | null} */
	let asked = $state(null);
	$effect(() => {
		asking = !!$question;
		if ($question) asked = $question;
	});
</script>

<div class="portal-container in-session host" data-dc-theme="system">
	<ToastRegion {toasts} placement="top" max={2} />
	<ConfirmDialog
		bind:open={asking}
		title={asked?.title ?? ''}
		message={asked?.message}
		confirmLabel={asked?.yes}
		destructive={!asked?.undoable}
		onconfirm={() => answer(true)}
		oncancel={() => answer(false)}
	/>
	{#if Editor}<Editor {onsave} />{:else}<p class="portal-loading" role="status">Opening the board…</p>{/if}
</div>

<style>
	/* The table's layout (Portal.svelte) without its panels and dice: the bar, then the board */
	.portal-container {
		position: relative;
		isolation: isolate;
		display: grid;
		grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
		width: 100%;
		height: 100dvh;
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
