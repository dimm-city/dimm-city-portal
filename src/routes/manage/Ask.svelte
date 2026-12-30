<script>
	// A yes-or-no before a change that touches other people: the confirming button says what it does, in red where it cannot be undone.
	import { ConfirmDialog } from '@dimm-city/ui/game';
	import '@dimm-city/ui/game/theme.css';

	let open = $state(false);
	let question = $state({ title: '', message: '', yes: '', undoable: false });
	/** @type {((yes: boolean) => void) | null} */
	let resolve = null;
	/** The answer given, until the dialog has closed. @type {boolean | null} */
	let answer = null;
	let shut = true;

	/**
	 * @param {{ title: string, message: string, yes: string, undoable?: boolean }} asked
	 * @returns {Promise<boolean>}
	 */
	export function confirm(asked) {
		question = { undoable: false, ...asked };
		answer = null;
		shut = false;
		open = true;
		return new Promise((done) => (resolve = done));
	}

	/** @param {boolean} yes */
	function finish(yes) {
		open = false;
		answer = yes;
		settle();
	}

	// The asker hears the answer once the dialog has closed: what it does next may take this component off the page,
	// and the dialog must not be closing then.
	function settle() {
		if (answer === null || !shut) return;
		resolve?.(answer);
		resolve = null;
	}

	function closed() {
		shut = true;
		settle();
	}
</script>

<div onclosecapture={closed}>
	<ConfirmDialog
		bind:open
		title={question.title}
		message={question.message}
		confirmLabel={question.yes}
		destructive={!question.undoable}
		onconfirm={() => finish(true)}
		oncancel={() => finish(false)}
	/>
</div>

<style>
	div {
		display: contents;
	}
</style>
