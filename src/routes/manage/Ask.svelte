<script>
	// A named yes-or-no before a destructive change: the dialog says what is acted on, and its confirming button says what it does.
	import { ConfirmDialog } from '@dimm-city/ui/game';
	import '@dimm-city/ui/game/theme.css';

	let open = $state(false);
	let question = $state({ title: '', message: '', yes: '' });
	/** @type {((yes: boolean) => void) | null} */
	let resolve = null;

	/**
	 * @param {{ title: string, message: string, yes: string }} asked
	 * @returns {Promise<boolean>}
	 */
	export function confirm(asked) {
		question = asked;
		open = true;
		return new Promise((done) => (resolve = done));
	}

	/** @param {boolean} yes */
	function finish(yes) {
		open = false;
		resolve?.(yes);
		resolve = null;
	}
</script>

<ConfirmDialog
	bind:open
	title={question.title}
	message={question.message}
	confirmLabel={question.yes}
	cancelLabel="Keep it"
	onconfirm={() => finish(true)}
	oncancel={() => finish(false)}
/>
