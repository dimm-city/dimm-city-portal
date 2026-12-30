<script>
	// The handouts: what the host shows the players, a letter, a picture, a clue. The host has a row for each, which opens on what it
	// holds and who sees it, and keeps the ones nobody sees yet as notes; a player reads those they were shown.
	import { Button, Field } from '@dimm-city/ui';
	import { Chip, Fold, Menu } from '@dimm-city/ui/game';
	import { tick } from 'svelte';
	import { randomId } from '../id.js';
	import { deleteItem, hideItem, isHost, items, itemsNew, panel, players, putItem, putPicture, ruleSet, showItem, updateItem } from './PortalStore.js';
	import NamedMenu from './NamedMenu.svelte';
	import Picture from './Picture.svelte';
	import { fileIdOf, itemParts } from './participationView.js';
	import { toast } from './toast.js';
	import { click } from './attach.js';
	import { ask } from './confirm.js';
	import { danger } from './DangerMark.svelte';
	import WhilePlaying from './WhilePlaying.svelte';
	import { pickFile } from './pickFile.js';

	/** What the host writes at the table; a site's items have types of their own. */
	const OWN = 'note';

	/** The host's rows that are open, by item id. @type {Record<string, boolean>} */
	let opened = $state({});
	/** What the form writes: `new`, an item's id, or nothing while it is closed. */
	let writing = $state('');
	let title = $state('');
	let text = $state('');
	/** The picture as it is at the table, and one chosen in its place, with an address to show it by. */
	let picture = $state('');
	/** @type {{ file: File, url: string } | null} */
	let chosen = $state.raw(null);
	// A handout needs a title: an empty one is told at the field
	let titleError = $state('');
	let pictureError = $state('');
	let busy = $state(false);
	/** @type {HTMLElement | undefined} */
	let root = $state();

	// What is new to a player is marked, and in view, until they close the panel or go to another
	let open = false;
	$effect(() => {
		if (open && $panel !== 'items') itemsNew.set([]);
		open = $panel === 'items';
		if (open && $itemsNew.length) tick().then(() => root?.querySelector('[data-new]')?.scrollIntoView({ block: 'nearest' }));
	});

	/** Show a refusal; the panel changes only when the hub's answer arrives. @param {Promise<{ ok: boolean, error?: string }>} change */
	async function done(change) {
		const result = await change;
		if (!result.ok) toast.push(result.error ?? '', { classes: ['warning'] });
		return result.ok;
	}

	/** Put the keyboard on something the panel draws next. @param {string} what a selector in the panel */
	const focus = (what) => tick().then(() => /** @type {HTMLElement | null | undefined} */ (root?.querySelector(what))?.focus());

	/** @param {File | null} file */
	function choose(file) {
		if (chosen) URL.revokeObjectURL(chosen.url);
		chosen = file && { file, url: URL.createObjectURL(file) };
		pictureError = '';
	}
	/** Open the form, empty or on an item. @param {any} [item] */
	function write(item) {
		writing = item?.id ?? 'new';
		title = item?.data?.title ?? '';
		text = item?.data?.text ?? '';
		picture = fileIdOf(item?.data?.picture);
		titleError = '';
		choose(null);
		focus('#item-title');
	}
	function close() {
		const was = writing;
		writing = '';
		choose(null);
		focus(was === 'new' ? '[data-add]' : `[data-item="${was}"] .more button`);
	}

	/** @param {SubmitEvent} event */
	async function save(event) {
		event.preventDefault();
		if (busy) return;
		if (!title.trim()) {
			titleError = 'Enter a title.';
			return void focus('#item-title');
		}
		busy = true;
		await send();
		busy = false;
	}
	async function send() {
		const isNew = writing === 'new';
		const id = isNew ? randomId() : writing;
		let file = picture;
		if (chosen) {
			const put = await putPicture(chosen.file);
			if (!put.ok) return void (pictureError = put.error);
			file = put.file;
		}
		const { picture: _was, ...rest } = isNew ? {} : ($items.find((i) => i.id === id)?.data ?? {});
		const data = { ...rest, title: title.trim(), text, ...(file ? { picture: file } : {}) };
		const files = file ? [file] : [];
		if (!(await done(isNew ? putItem({ id, type: OWN, data, files }) : updateItem(id, data, files)))) return;
		opened[id] = true;
		close();
	}

	// An item's data is the site's or the host's: it is drawn as text, never as markup, through its type's view when the rule set
	// gives one (labels and fields by path, a picture by file id, a safe link) and as a plain entry when it does not.
	/** @param {any} item */
	const viewOf = (item) => $ruleSet?.views?.items?.[item.type];
	/** @param {any} item */
	const partsOf = (item) => itemParts(viewOf(item), item);
	/** Deleting cannot be undone: ask first. @param {any} item */
	async function remove(item) {
		if (!(await ask({ title: 'Delete handout?', message: `“${partsOf(item).title}” goes for everyone it was shown to. This can’t be undone.`, yes: 'Delete handout' }))) return;
		if (await done(deleteItem(item.id))) focus('[data-add]');
	}

	/** What the menu of an item offers: a site's item, or one the rule set lays out, is written elsewhere. @param {any} item */
	const actions = (item) => [
		...(item.type === OWN && !viewOf(item) ? [{ label: 'Edit', onselect: () => write(item) }] : []),
		{ label: 'Delete', icon: danger, onselect: () => remove(item) }
	];

	/** The seats an item is shown to, when it is shown to some of them. @param {any} item @returns {string[]} */
	const seatsOf = (item) => (Array.isArray(item.audience) ? item.audience : []);
	/** @param {string} id */
	const nameOf = (id) => $players.find((p) => p.id === id)?.name ?? 'a player who left';
	/** Who an item is shown to, said on its row. @param {any} item */
	const seenBy = (item) => {
		if (item.audience === 'everyone') return 'Shown to everyone';
		const seats = seatsOf(item);
		return seats.length ? `Shown to ${seats.map(nameOf).join(', ')}` : 'Only you see it';
	};
	/** Who may be shown an item, or have it hidden from them again, one press each: everybody has a button of their own. @param {any} item */
	const audienceOf = (item) => {
		const everyone = item.audience === 'everyone';
		const all = $players.map((p) => p.id);
		const seats = everyone ? all : seatsOf(item).filter((id) => all.includes(id));
		/** @param {string[]} to */
		const show = (to) => done(to.length ? showItem(item.id, to) : hideItem(item.id));
		return [
			...(!everyone && seats.length ? [{ label: 'Hide from everyone', onselect: () => done(hideItem(item.id)) }] : []),
			...$players.map((p) =>
				seats.includes(p.id)
					? { label: `Hide from ${p.name}`, onselect: () => show(seats.filter((id) => id !== p.id)) }
					: { label: `Show to ${p.name}`, onselect: () => show([...seats, p.id]) }
			)
		];
	};
</script>

{#snippet content(/** @type {ReturnType<typeof itemParts>} */ parts)}
	{#if parts.picture}<Picture id={parts.picture.file} alt={parts.picture.alt} title={parts.title} />{/if}
	{#if parts.fields.length}
		<dl>
			{#each parts.fields as f, i (i)}<div><dt>{f.label}</dt><dd>{f.value}</dd></div>{/each}
		</dl>
	{/if}
	{#if parts.text}<p>{parts.text}</p>{/if}
	{#if parts.link}<a class="link" href={parts.link.href} target="_blank" rel="noopener noreferrer">{parts.link.label}</a>{/if}
{/snippet}

{#snippet form()}
	<WhilePlaying>
		<form novalidate onsubmit={save}>
			<Field label="Title" id="item-title" autocomplete="off" maxlength={100} required bind:value={title} error={titleError} oninput={() => (titleError = '')} />
			<Field label="Text" control="textarea" rows={5} maxlength={2000} bind:value={text} />
			<div class="picture" role="group" aria-labelledby="item-picture">
				<span class="label" id="item-picture">Picture</span>
				{#if chosen}<img src={chosen.url} alt="" />{:else if picture}<Picture id={picture} />{/if}
				<div class="actions">
					<Button variant="outline" {...click(async () => choose((await pickFile('image/*')) ?? chosen?.file ?? null))}>{chosen || picture ? 'Change' : 'Choose a picture'}</Button>
					{#if chosen || picture}<Button variant="outline" {...click(() => (choose(null), (picture = '')))}>Remove</Button>{/if}
				</div>
				{#if pictureError}<p class="error" role="alert">{pictureError}</p>{/if}
			</div>
			<div class="actions">
				<Button type="submit" {busy}>Save</Button>
				<Button variant="outline" {...click(close)}>Cancel</Button>
			</div>
		</form>
	</WhilePlaying>
{/snippet}

<div class="items" bind:this={root}>
	{#if $isHost}
		{#if $items.length}
			<ul class="folds">
				{#each $items as item (item.id)}
					{@const parts = partsOf(item)}
					<li data-item={item.id}>
						<Fold title={parts.title} meta={seenBy(item)} bind:open={() => opened[item.id] ?? false, (v) => (opened[item.id] = v)}>
							{#if writing === item.id}
								{@render form()}
							{:else}
								{@render content(parts)}
								<div class="actions">
									<WhilePlaying>
										{@const everyone = item.audience === 'everyone'}
										<Button variant={item.audience === 'host' ? undefined : 'outline'} {...click(() => done(everyone ? hideItem(item.id) : showItem(item.id, 'everyone')))}>{everyone ? 'Hide from everyone' : 'Show to everyone'}</Button>
										<span class="more"><Menu label={parts.title} items={actions(item)} /></span>
										{#if $players.length}<NamedMenu text="Choose who" label="Choose who sees {parts.title}" items={audienceOf(item)} />{/if}
									</WhilePlaying>
								</div>
							{/if}
						</Fold>
					</li>
				{/each}
			</ul>
		{:else if !writing}<p class="empty">Letters, pictures and clues for your players. Only you see one until you show it.</p>{/if}
		{#if writing === 'new'}{@render form()}
		{:else if !writing}<WhilePlaying><div><Button variant="outline" data-add="" {...click(() => write())}>New handout</Button></div></WhilePlaying>{/if}
	{:else}
		<ul>
			{#each $items as item (item.id)}
				{@const parts = partsOf(item)}
				{@const isNew = $itemsNew.includes(item.id)}
				<li class="shown" data-item={item.id} data-new={isNew || undefined}>
					<div class="title"><strong>{parts.title}</strong>{#if isNew}<Chip label="New" tone="info" />{/if}</div>
					{@render content(parts)}
				</li>
			{/each}
		</ul>
	{/if}
</div>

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
	/* From edge to edge of the panel, the first right under its head, with a name, its arrow and what it holds on the edges of the rest */
	.folds {
		--dcg-row-padding-inline: var(--dc-space-md);
		--dcg-panel-padding: var(--dc-space-sm) var(--dc-space-md) var(--dc-space-md);
		gap: 0;
		margin: calc(-1 * var(--dc-space-md)) calc(-1 * var(--dc-space-md)) 0;
	}
	li {
		overflow-wrap: anywhere;
	}
	.shown {
		display: grid;
		justify-items: start;
		gap: var(--dc-space-sm);
	}
	.shown + .shown {
		padding-block-start: var(--dc-space-md);
		border-block-start: var(--dc-hairline-width) solid var(--dcg-line);
	}
	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--dc-space-xs) var(--dc-space-sm);
	}
	p {
		white-space: pre-wrap;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--dc-space-sm);
	}
	.more {
		align-self: center;
		margin-inline-start: auto;
	}
	.picture {
		display: grid;
		justify-items: start;
		gap: var(--dc-space-sm);
	}
	.label {
		color: var(--dc-text-label);
		font: var(--dc-type-label);
		letter-spacing: var(--dc-type-label-tracking);
		text-transform: var(--dc-type-label-case);
	}
	img {
		max-width: 100%;
		max-height: 12rem;
	}
	.error {
		color: var(--dc-danger);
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
