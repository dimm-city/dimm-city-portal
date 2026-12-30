<script>
	// The dice, and the table's panels, one open at a time: icons in the bar, or on a phone tabs with their names at the bottom of the
	// screen.
	import { assetUrl } from './assets.js';
	import { chatUnread, diceOpen, isHost, items, panel, playStopped, ruleSet, targets } from './PortalStore.js';
	import BarButton from './editor/BarButton.svelte';

	/** `named`: the phone's tabs. @type {{ named?: boolean }} */
	let { named = false } = $props();

	const PANELS = [
		{ name: 'dice', label: 'Dice', icon: 'dice-5' },
		{ name: 'items', label: 'Handouts', icon: 'file-earmark-text' },
		{ name: 'characters', label: 'Characters', icon: 'person' },
		{ name: 'chat', label: 'Chat', icon: 'chat-dots' },
		{ name: 'players', label: 'Players', icon: 'people' }
	];
	const here = $derived(
		PANELS.filter(({ name }) => (name === 'items' ? $isHost || $items.length : name === 'characters' ? $ruleSet?.views?.participation && $targets.length : true))
	);
	/** @param {string} name */
	const press = (name) => (name === 'dice' ? ($diceOpen = !$diceOpen) : ($panel = $panel === name ? '' : name));
	/** @param {string} name */
	const isOpen = (name) => (name === 'dice' ? $diceOpen : $panel === name);
	// A panel that has gone (the last item was taken back) is not left open on nothing
	$effect(() => {
		if ($panel && !here.some((p) => p.name === $panel)) $panel = '';
	});
</script>

{#if named}
	<div class="tabs" role="group" aria-label="Panels" data-dc-focus-bar>
		{#each here as { name, label, icon } (name)}
			{@const unread = name === 'chat' ? $chatUnread : 0}
			<button
				type="button"
				data-tab={name}
				data-dc-focus
				class:unread={unread > 0}
				aria-expanded={isOpen(name)}
				aria-label={unread ? `${label}, ${unread} unread` : undefined}
				disabled={name === 'dice' && $playStopped}
				onclick={() => press(name)}
			>
				<span class="icon" aria-hidden="true">
					<svg width="100%" height="100%" fill="currentColor"><use href="{assetUrl('/assets/bootstrap-icons.svg')}#{icon}" /></svg>
				</span>
				<span class="label">{label}</span>
			</button>
		{/each}
	</div>
{:else}
	{#each here as { name, label, icon } (name)}
		<BarButton
			name={label}
			{icon}
			tab={name}
			expanded={isOpen(name)}
			unread={name === 'chat' ? $chatUnread : 0}
			disabled={name === 'dice' && $playStopped}
			onclick={() => press(name)}
		/>
	{/each}
{/if}

<style>
	.tabs {
		display: flex;
		/* Room for the first and the last tab's focus marks inside the window */
		padding-inline: var(--dc-focus-room);
		border-block-start: var(--dc-hairline-width) solid var(--dc-accent);
		background: var(--dc-surface-page);
	}
	/* As wide as its word needs; very large text is cut short, never wider than the screen */
	button {
		display: grid;
		flex: 1 1 auto;
		justify-items: center;
		align-content: center;
		gap: 2px;
		min-width: 44px;
		min-height: 3rem;
		border-block-start: var(--dc-pick-edge) solid transparent;
		font: var(--dc-type-small);
		color: var(--dc-text-strong);
	}
	button[aria-expanded='true'] {
		border-block-start-color: var(--dc-accent);
		color: var(--dc-accent);
		font-weight: bold;
	}
	button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.label {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.icon {
		position: relative;
		width: 1.25rem;
		height: 1.25rem;
	}
	/* Messages came in while the chat was closed: the toolbar button's dot */
	.unread .icon::after {
		content: '';
		position: absolute;
		top: -2px;
		right: -4px;
		width: 0.6rem;
		height: 0.6rem;
		border-radius: 50%;
		background-color: var(--dc-link);
	}
	@media (forced-colors: active) {
		/* These colours show a see-through line too */
		button {
			border-block-start-color: Canvas;
		}
		button[aria-expanded='true'] {
			border-block-start-color: Highlight;
		}
		.unread .icon::after {
			background-color: Highlight;
		}
	}
</style>
