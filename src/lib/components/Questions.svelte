<script>
	// The question the page asks (confirm.js), in the one dialog the Portal and a board on its own (BoardEditor) both stand on.
	import { ConfirmDialog } from '@dimm-city/ui/game';
	import { answer, question } from './confirm.js';

	let asking = $state(false);
	// The question stays on the dialog while it fades out, after the store has let go of it
	/** @type {import('./confirm.js').Question | null} */
	let asked = $state(null);
	$effect(() => {
		asking = !!$question;
		if ($question) asked = $question;
	});
</script>

<ConfirmDialog
	bind:open={asking}
	title={asked?.title ?? ''}
	message={asked?.message}
	confirmLabel={asked?.yes}
	destructive={!asked?.undoable}
	onconfirm={() => answer(true)}
	oncancel={() => answer(false)}
/>
