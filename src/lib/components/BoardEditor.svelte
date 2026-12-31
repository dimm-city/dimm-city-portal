<script>
	// The table's board editor for one board on its own: no table, no hub, no players. It is given a scene of a room export (its
	// `board`, or none for an empty one) with the export's `files`, and tells `onsave` the board and the files it names in the same shape.
	// The store is the page's one, so a page holds one table or one editor: a second one throws (PortalStore.js). A different `board` or
	// `files` closes the board that is open and opens the new one, so the editor never hands one scene's board to another's `onsave`.
	import OpenBoard from './OpenBoard.svelte';

	/** @type {{ board?: Record<string, any> | null, files?: { id: string, type: string, sha256?: string, data: string }[], onsave: (saved: { board: import('./editor/savedBoard.js').Board, files: { id: string, type: string, sha256: string, data: string }[] }) => void }} */
	let { board = null, files = [], onsave } = $props();
</script>

{#key board}
	{#key files}
		<OpenBoard {board} {files} {onsave} />
	{/key}
{/key}
