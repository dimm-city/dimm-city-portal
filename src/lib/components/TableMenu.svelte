<script>
	// What a person seldom does at the table: the host's page for it, and pausing, ending or leaving it.
	import { Menu } from '@dimm-city/ui/game';
	import { apiTable, endSession, hostPageLink, isHost, leaveSession, managed, pauseSession, playStopped, scenes, tableLocked } from './PortalStore.js';
	import { ask } from './confirm.js';
	import { showWarning } from './StoreUtils.js';

	/** @type {{ board: { saveScene: () => Promise<void> } }} */
	let { board } = $props();

	async function end() {
		// A table a site or the operator made is kept by them; one opened in the browser is deleted when it ends.
		if ($apiTable) {
			if (await ask({ title: 'End session?', message: 'Play stops for everyone. The table is kept.', yes: 'End session' })) endSession();
			return;
		}
		if ($scenes.length > 1) {
			const message = `Play stops for everyone, and the table is deleted with its ${$scenes.length} scenes. To keep a scene, save it to a file first.`;
			if (await ask({ title: 'End session?', message, yes: 'End session' })) endSession();
			return;
		}
		const said = await ask({ title: 'End session?', message: 'Play stops for everyone, and the table is deleted. You can save the scene first.', yes: 'End session', also: 'Save and end' });
		if (said === 'also') {
			try {
				await board.saveScene();
			} catch (e) {
				console.error('The scene could not be saved', e);
				return void showWarning('The scene could not be saved, so the session goes on. Try to save it again.');
			}
		}
		if (said) endSession();
	}
	async function leave() {
		// Whoever has left is new to the table: a locked one lets them in no more
		const message = $tableLocked ? 'The table is locked, so you can’t come back by the invite link.' : 'Your invite link brings you back.';
		if (await ask({ title: 'Leave table?', message, yes: 'Leave table', undoable: true })) leaveSession();
	}

	const items = $derived.by(() => {
		if (!$isHost) return [{ label: 'Leave table', onselect: leave }];
		// The host's page for this table, where the site serves it: it leads back here
		const manage = hostPageLink();
		return [
			...(manage ? [{ label: 'Manage table', onselect: () => window.location.assign(manage) }] : []),
			// A site that runs its tables resumes them itself
			...($managed || $playStopped ? [] : [{ label: 'Pause session', onselect: pauseSession }]),
			{ label: 'End session', onselect: end }
		];
	});
</script>

<Menu label="Table" {items} />
