<script>
	import { assetUrl } from './assets.js';

	let {
		title = '',
		show = $bindable(false),
		onclose,
		fit = false,
		labelledby = undefined,
		header,
		children,
		footer
	} = $props();

	/**
	 * @type {HTMLDialogElement | undefined}
	 */
	let dialog = $state(); // HTMLDialogElement

	export const open = () => {
		show = true;
	};

	export const close = () => {
		show = false;
	};

	$effect(() => {
		if (!dialog) return;
		if (show && !dialog.open) dialog.showModal();
		else if (!show && dialog.open) dialog.close();
	});

	/** Fires for every way the dialog closes, including Escape. */
	function handleClose(event) {
		// A close followed by a reopen in the same tick queues this event after the reopen.
		if (dialog?.open) return;
		show = false;
		onclose?.(event);
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<dialog
	bind:this={dialog}
	onclose={handleClose}
	onclick={(e) => {
		if (e.target === e.currentTarget) close();
	}}
	class:fit
	aria-labelledby={labelledby}
>
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div onclick={(e) => e.stopPropagation()} class="dialog-container">
		<div class="dialog-grid">
			<div class="dialog-header">
				{#if header}
					{@render header()}
				{:else}
					<h4>{title}</h4>
				{/if}
			</div>
			<!-- A body that scrolls (large text on a phone) is a Tab stop in some browsers: its frame shows the marks -->
			<div class="dialog-scroll" data-dc-focus="scroll">
				<div class="dialog-body">
					{@render children?.()}
				</div>
			</div>
			<div class="dialog-footer">
				{#if footer}
					{@render footer()}
				{:else}
					<button data-dc-focus onclick={close}>Close</button>
				{/if}
			</div>
		</div>
		<button data-dc-focus class="close-button" onclick={close} aria-label="Close"><svg class="bi" width="1em" height="1em" fill="currentColor" aria-hidden="true"
				><use href="{assetUrl('/assets/bootstrap-icons.svg')}#x" /></svg
			></button
		>
	</div>
</dialog>

<style>
	dialog {
		border-radius: 0;
		border: none;
		padding: 0;
		position: absolute;
		background-color: var(--color-bg-transparent);
		/* outline-color: var(--dc-accent);
		outline-style: solid;
		outline-width: 1px; */
		color: var(--dc-text-body);
		/* No wider than the window, at any text size */
		min-width: min(30ch, calc(100vw - 1rem));
		min-height: 30ch;
		margin: auto;
	}
	/* A dialog with a question in it is as tall as the question, not as a list */
	dialog.fit {
		min-height: 0;
		max-width: calc(100vw - 1rem);
	}
	dialog > div {
		padding: var(--dc-space-md);
		position: relative;
		display: grid;
		height: 100%;
	}
	.dialog-container {
		background: var(--dc-surface-raised);
		border: 1px solid var(--dc-text-strong);
		backdrop-filter: var(--filter-backdrop);
		border-radius: var(--dc-card-radius);
		padding: var(--dc-space-sm);
		transition: background var(--dc-dur-overlay) ease-in;
	}
	.dialog-grid {
		display: grid;
		/* The dialog's width, not its widest word's: at large text the question and the buttons wrap */
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: min-content auto min-content;
		height: 100%;
		overflow: hidden;
		/* Room inside the clip for the focus marks round the buttons, without moving them; content-box,
		   so the room does not come out of the height and the body keeps its whole row */
		padding: var(--dc-focus-room);
		margin: calc(-1 * var(--dc-focus-room));
		box-sizing: content-box;
	}

	.dialog-scroll {
		display: grid;
		min-height: 0;
	}
	.dialog-body {
		min-height: 0;
		overflow-y: auto;
		overflow-x: hidden;
		margin-top: var(--dc-space-md);
		padding-inline: var(--dc-space-sm);
	}
	.dialog-footer {
		margin-top: var(--dc-space-md);
	}
	.dialog-footer > button {
		width: 100%;
		padding: var(--dc-space-xs);
		font-family: var(--font-header);
		letter-spacing: var(--spacing-letter);
		color: var(--dc-text-on-accent);
		background-color: var(--dc-link);
		border-radius: var(--dc-card-radius);
		transition:
			background-color var(--dc-dur-state) ease-in,
			color var(--dc-dur-state) ease-in;
	}
	/* The library button's hover: its fill and its label */
	@media (hover: hover) {
		.dialog-footer > button:hover {
			background-color: var(--dc-button-fill-hover);
			color: var(--dc-button-text-hover);
		}
	}
	button.close-button {
		font-size: 1.5rem;
		display: block;
		position: absolute;
		/* In from the corner by the room its focus marks stand in, so the dialog does not clip them */
		right: var(--dc-focus-room);
		top: var(--dc-focus-room);
		padding: 0;
		margin: 0;
		background-color: transparent;
		color: var(--dc-link);
	}
	button.close-button:hover {
		color: var(--dc-link-hover);
	}

	dialog {
		/* animation: fade-out var(--dc-dur-overlay) ease-out forwards; */
		animation: slideOutUp;
		animation-duration: var(--dc-dur-overlay);
	}

	dialog[open] {
		display: grid;
		/* animation: fade-in var(--dc-dur-overlay) ease-out; */
		animation: slideInDown ease-in;
		animation-duration: var(--dc-dur-overlay);
	}

	dialog::backdrop {
		display: block;
		/* animation: backdrop-fade-out var(--dc-dur-overlay) ease-out forwards; */
		background-color: rgba(255, 0, 0, 0);
		transition: background-color var(--dc-dur-overlay) ease-in;
	}

	dialog[open]::backdrop {
		background-color: var(--color-bg-transparent);
		transition: background-color var(--dc-dur-overlay) ease-in;
		/* animation: backdrop-fade-in var(--dc-dur-overlay) ease-out;  */
	}

	/* Animation keyframes */

	/* The slide the dialog opens and closes with. The dialog brings its own, so a page that embeds
	   the portal needs no animation stylesheet. */
	@keyframes slideInDown {
		from {
			transform: translate3d(0, -100%, 0);
			visibility: visible;
		}
		to {
			transform: translate3d(0, 0, 0);
		}
	}

	@keyframes slideOutUp {
		from {
			transform: translate3d(0, 0, 0);
		}
		to {
			visibility: hidden;
			transform: translate3d(0, -100%, 0);
		}
	}

	@keyframes fade-in {
		0% {
			opacity: 0;
			transform: scale(0);
			display: none;
		}

		100% {
			opacity: 1;
			transform: scale(1);
			display: block;
			position: absolute;
		}
	}

	@keyframes fade-out {
		0% {
			opacity: 1;
			transform: scale(1);
			display: block;
			position: absolute;
		}
		100% {
			opacity: 0;
			transform: scale(0);
			position: absolute;
		}
	}
	/* In forced colours decorative layers behind text go, so text sits on Canvas with no backplates: the shade and the see-through panel */
	@media (forced-colors: active) {
		dialog,
		dialog[open]::backdrop {
			background-color: transparent;
		}
		.dialog-container {
			background: Canvas;
			backdrop-filter: none;
		}
	}
</style>
