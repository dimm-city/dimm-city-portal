<script>
	// Said on the board while the host's page shows a scene that is not on the table, with the two ways on.
	import { openScene, playStopped, sceneId, showScene, tableScene } from './PortalStore.js';
	import BoardNote from './BoardNote.svelte';
	import { toast } from './toast.js';

	let busy = $state(false);

	/** @param {Promise<{ ok: boolean, error?: string }>} change */
	async function go(change) {
		busy = true;
		const { ok, error } = await change;
		busy = false;
		if (!ok) toast.push(error ?? '', { classes: ['warning'] });
	}
	const actions = $derived([
		...($playStopped ? [] : [{ label: 'Show to players', main: true, onpress: () => go(showScene($sceneId)) }]),
		{ label: 'Back to the table', onpress: () => go(openScene($tableScene)) }
	]);
</script>

<BoardNote label="This scene" {actions} {busy}>Only you see this scene.</BoardNote>
