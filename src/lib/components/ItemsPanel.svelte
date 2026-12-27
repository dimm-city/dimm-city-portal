<script>
	// What the host shows the players. The host has a row for each item, which opens on what it holds and who sees it; a player reads
	// the items they were shown.
	import { Button, ButtonRow, Field } from '@dimm-city/ui';
	import { Fold, QuietLink } from '@dimm-city/ui/game';
	import { tick } from 'svelte';
	import { randomId } from '../id.js';
	import { deleteItem, hideItem, isHost, items, putItem, players, ruleSet, showItem } from './PortalStore.js';
	import NamedMenu from './NamedMenu.svelte';
	import Picture from './Picture.svelte';
	import { itemParts } from './participationView.js';
	import { toast } from './toast.js';
	import { click } from './attach.js';
	import { ask } from './confirm.js';

	/** `open`: the panel's fold. `onshown`: the host has just shown this player something. @type {{ open?: boolean, onshown?: () => void }} */
	let { open = $bindable(false), onshown } = $props();

	/** The host's rows that are open, by item id. @type {Record<string, boolean>} */
	let opened = $state({});
	let adding = $state(false);
	let title = $state('');
	let text = $state('');
	// An item needs a title: an empty one is told at the field
	let titleError = $state('');
	let busy = $state(false);
	/** @type {HTMLElement | undefined} */
	let root = $state();

	/** Show a refusal; the panel changes only when the hub's answer arrives. @param {Promise<{ ok: boolean, error?: string }>} change */
	async function done(change) {
		const result = await change;
		if (!result.ok) toast.push(result.error ?? '', { classes: ['warning'] });
		return result.ok;
	}

	/** Put the keyboard on something the panel draws next. @param {string} what a selector in the panel */
	const focus = (what) => tick().then(() => /** @type {HTMLElement | null | undefined} */ (root?.querySelector(what))?.focus());

	/** The form for a new item, or back from it. @param {boolean} on */
	function form(on) {
		adding = on;
		title = text = titleError = '';
		focus(on ? '#item-title' : '[data-add]');
	}

	/** @param {SubmitEvent} event */
	async function add(event) {
		event.preventDefault();
		if (busy) return;
		if (!title.trim()) {
			titleError = 'Enter a title for the item.';
			return void focus('#item-title');
		}
		const id = randomId();
		busy = true;
		const added = await done(putItem({ id, type: 'note', data: { title: title.trim(), text } }));
		busy = false;
		if (!added) return;
		opened[id] = true;
		form(false);
	}

	// An item's data is the site's or the host's: it is drawn as text, never as markup, through its type's view when the rule set
	// gives one (labels and fields by path, a picture by file id, a safe link) and as a plain entry when it does not.
	/** @param {any} item */
	const partsOf = (item) => itemParts($ruleSet?.views?.items?.[item.type], item);
	// A player is told when the host shows them an item or takes one back, and the fold opens on a new one. What is there when
	// the panel is drawn (a reload, a rejoin) is not news.
	/** @type {Map<string, string> | null} */
	let seen = null;
	$effect(() => {
		const now = new Map($items.map((item) => [item.id, partsOf(item).title]));
		const before = seen;
		seen = now;
		if (!before || $isHost) return;
		const added = [...now].filter(([id]) => !before.has(id));
		for (const [, title] of added) toast.push(`${title} was shown to you: it is under Items.`, {});
		for (const [id, title] of before) if (!now.has(id)) toast.push(`${title} is no longer shown to you.`, {});
		if (!added.length) return;
		open = true;
		onshown?.();
	});
	/** Deleting cannot be undone: ask first. @param {any} item */
	async function remove(item) {
		if (!(await ask({ title: 'Delete item?', message: `“${partsOf(item).title}” goes for everyone it was shown to. This can’t be undone.`, yes: 'Delete item' }))) return;
		if (await done(deleteItem(item.id))) focus('[data-add]');
	}

	/** The seats an item is shown to, when it is shown to some of them. @param {any} item @returns {string[]} */
	const seatsOf = (item) => (Array.isArray(item.audience) ? item.audience : []);
	/** Who sees an item, said on its row. @param {any} item */
	const seenBy = (item) => {
		if (item.audience === 'everyone') return 'Shown to everyone';
		const n = seatsOf(item).length;
		return n ? `Shown to ${n} player${n === 1 ? '' : 's'}` : 'Hidden from players';
	};
	/** @param {string[]} seats */
	const names = (seats) => seats.map((id) => $players.find((p) => p.id === id)?.name ?? 'a player who left').join(', ');
	/** Who an item can still be shown to: one press shows it. @param {any} item */
	const showTo = (item) => {
		const everyone = item.audience === 'everyone';
		const seats = seatsOf(item);
		return [
			{ label: 'Everyone', disabled: everyone, onselect: () => done(showItem(item.id, 'everyone')) },
			...$players.map((p) => ({ label: p.name, disabled: everyone || seats.includes(p.id), onselect: () => done(showItem(item.id, [...seats, p.id])) }))
		];
	};
</script>

{#snippet content(/** @type {ReturnType<typeof itemParts>} */ parts)}
	{#if parts.picture}<Picture id={parts.picture.file} alt={parts.picture.alt} />{/if}
	{#if parts.fields.length}
		<dl>
			{#each parts.fields as f, i (i)}<div><dt>{f.label}</dt><dd>{f.value}</dd></div>{/each}
		</dl>
	{/if}
	{#if parts.text}<p>{parts.text}</p>{/if}
	{#if parts.link}<a href={parts.link.href} target="_blank" rel="noopener noreferrer">{parts.link.label}</a>{/if}
{/snippet}

{#if $isHost || $items.length}
	<Fold title="Items ({$items.length})" bind:open data-panel="">
		<div class="items" bind:this={root}>
			{#if $isHost}
				{#if $items.length}
					<ul class="folds">
						{#each $items as item (item.id)}
							{@const parts = partsOf(item)}
							<li data-item={item.id}>
								<Fold title={parts.title} meta={seenBy(item)} bind:open={() => opened[item.id] ?? false, (v) => (opened[item.id] = v)}>
									{@render content(parts)}
									{#if seatsOf(item).length}<small>Shown to {names(seatsOf(item))}.</small>{/if}
									<div class="actions">
										<NamedMenu text="Show to" label="Show to: {parts.title}" items={showTo(item)} />
										{#if item.audience === 'everyone' || seatsOf(item).length}
											<QuietLink type="button" aria-label="Hide {parts.title}" {...click(() => done(hideItem(item.id)))}>Hide</QuietLink>
										{/if}
										<QuietLink type="button" tone="danger" aria-label="Delete {parts.title}" {...click(() => remove(item))}>Delete</QuietLink>
									</div>
								</Fold>
							</li>
						{/each}
					</ul>
				{:else if !adding}<p class="empty">No items yet. Players see an item when you show it to them.</p>{/if}
				{#if adding}
					<form novalidate onsubmit={add}>
						<Field
							label="Title"
							id="item-title"
							autocomplete="off"
							maxlength={100}
							required
							bind:value={title}
							error={titleError}
							oninput={() => (titleError = '')}
						/>
						<Field label="Text" control="textarea" rows={4} maxlength={2000} bind:value={text} />
						<ButtonRow>
							<Button type="submit" variant="secondary" {busy}>Add item</Button>
							<Button variant="outline" back {...click(() => form(false))}>Cancel</Button>
						</ButtonRow>
					</form>
				{:else}
					<div><Button variant="secondary" data-add="" {...click(() => form(true))}>Add item</Button></div>
				{/if}
			{:else}
				<ul>
					{#each $items as item (item.id)}
						{@const parts = partsOf(item)}
						<li data-item={item.id}><strong>{parts.title}</strong>{@render content(parts)}</li>
					{/each}
				</ul>
			{/if}
		</div>
	</Fold>
{/if}

<style>
	.items,
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	ul {
		list-style: none;
		padding: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	/* The rows run to the panel's edges, one line between them */
	.folds {
		gap: 0;
		margin: calc(-1 * var(--dcg-panel-padding)) calc(-1 * var(--dcg-panel-padding)) 0;
	}
	li {
		overflow-wrap: anywhere;
	}
	p {
		white-space: pre-wrap;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--dc-space-xs) var(--dc-space-md);
		/* The menu's words start where the text above does */
		margin-inline-start: calc(-1 * var(--dc-space-sm));
	}
	.empty,
	dt {
		color: var(--dc-text-muted);
	}
	dl div {
		display: flex;
		gap: var(--dc-space-sm);
	}
</style>
