<script>
	// The phone's bar of panels, at the bottom of the screen (Portal.svelte shows it there alone): one is open at a time, over
	// the board and above the bar, and pressing its tab again closes it.
	import { assetUrl } from './assets.js';
	import { DICE_BOX, DICE_PATH } from './icons/dice.js';
	import { chatUnread, playStopped } from './PortalStore.js';

	/** @type {{ names: ('items' | 'characters' | 'chat' | 'dice')[], current: string, onpress: (name: any) => void }} */
	let { names, current, onpress } = $props();
	const LABELS = { items: 'Items', characters: 'Characters', chat: 'Chat', dice: 'Dice' };
	const ICONS = { items: 'box', characters: 'person', chat: 'chat-dots' };
</script>

<div class="tabs" role="group" aria-label="Panels" data-dc-focus-bar>
	{#each names as name (name)}
		<button
			type="button"
			data-tab={name}
			data-dc-focus
			class:unread={name === 'chat' && $chatUnread > 0}
			aria-expanded={current === name}
			aria-label={name === 'chat' && $chatUnread ? `Chat, ${$chatUnread} unread` : undefined}
			disabled={name === 'dice' && $playStopped}
			onclick={() => onpress(name)}
		>
			<span class="icon" aria-hidden="true">
				<svg width="100%" height="100%" fill="currentColor" viewBox={name === 'dice' ? DICE_BOX : undefined}>
					{#if name === 'dice'}<path d={DICE_PATH} />{:else}<use href="{assetUrl('/assets/bootstrap-icons.svg')}#{ICONS[name]}" />{/if}
				</svg>
			</span>
			{LABELS[name]}
		</button>
	{/each}
</div>

<style>
	.tabs {
		display: flex;
		/* Room for the first and the last tab's focus marks inside the window */
		padding-inline: var(--dc-focus-room);
		border-block-start: 1px solid var(--dc-accent);
		background: var(--dc-surface-page);
	}
	/* As wide as its word needs, so that large text still fits four */
	button {
		display: grid;
		flex: 1 1 auto;
		justify-items: center;
		align-content: center;
		gap: 2px;
		min-width: 44px;
		min-height: 3rem;
		border-block-start: 3px solid transparent;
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
		button[aria-expanded='true'] {
			border-block-start-color: Highlight;
		}
		.unread .icon::after {
			background-color: Highlight;
		}
	}
</style>
