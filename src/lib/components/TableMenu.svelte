<script>
	// What a person seldom does at the table: the host's page for it, pausing it, ending or deleting it, and leaving it.
	import { Menu } from '@dimm-city/ui/game';
	import { apiTable, endSession, hostPageLink, isHost, leaveSession, managed, pauseSession, playStopped, sessionName } from './PortalStore.js';
	import { ask, deleting } from './confirm.js';
	import { danger } from './DangerMark.svelte';

	async function end() {
		if (await ask({ title: 'End session?', message: 'Play stops for everyone. The table is kept.', yes: 'End session' })) endSession();
	}
	async function remove() {
		if (await ask(deleting($sessionName ?? ''))) endSession();
	}

	const items = $derived.by(() => {
		// The seat is kept, for whoever left to come back to
		const leave = { label: 'Leave table', onselect: leaveSession };
		if (!$isHost) return [leave];
		// The host's page for this table, where the site serves it: it leads back here
		const manage = hostPageLink();
		return [
			...(manage ? [{ label: 'Manage table', onselect: () => window.location.assign(manage) }] : []),
			// A site that runs its tables resumes them itself
			...($managed || $playStopped ? [] : [{ label: 'Pause table', onselect: pauseSession }]),
			leave,
			// A table a site or the operator made is theirs to delete
			$apiTable ? { label: 'End session', icon: danger, onselect: end } : { label: 'Delete table', icon: danger, onselect: remove }
		];
	});
</script>

<span class="table">
	<Menu label="Table" {items} />
	<span class="tip" aria-hidden="true">Table</span>
</span>

<style>
	/* Named and lit under the pointer as the bar's other buttons are; at the window's edge, its name stays inside it */
	.table {
		position: relative;
		display: grid;
		justify-items: end;
	}
	@media (hover: hover) {
		.table :global([data-dc='icon-button'][class]:hover) {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
			color: var(--dc-text-strong);
		}
	}
</style>
