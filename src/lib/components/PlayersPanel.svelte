<script>
	// Who is at the table. The host can invite, give a player a new link to their seat, remove a player, let a removed one back in, and lock
	// the table.
	import { tick } from 'svelte';
	import { get } from 'svelte/store';
	import { Button, Switch } from '@dimm-city/ui';
	import { Menu } from '@dimm-city/ui/game';
	import { apiTable, copySeatLink, copySessionUrl, host, isHost, letBackIn, lockTable, players, removedPeople, removeSeat, tableLocked } from './PortalStore.js';
	import { click } from './attach.js';
	import { ask } from './confirm.js';
	import { toast } from './toast.js';

	/** @type {HTMLElement | undefined} */
	let content = $state();

	const warn = (/** @type {string | undefined} */ error) => toast.push(error ?? '', { classes: ['warning'] });
	/** The row that held the keyboard is gone: it goes to the panel, once the question has closed. */
	async function focusPanel() {
		await tick();
		const dialog = document.querySelector('dialog[open]');
		if (dialog) await new Promise((closed) => dialog.addEventListener('close', closed, { once: true }));
		content?.closest('section')?.focus();
	}

	/**
	 * What follows from removing a player. A site decides who returns to its tables. On any other a signed-in person's account stays out until
	 * let back in; a guest, or the same person without that account, stays out only while the table is locked.
	 * @param {{ guest?: boolean }} p
	 */
	const consequence = (p) => {
		if ($apiTable) return 'The site that runs this table decides whether they can come back.';
		if (p.guest) return $tableLocked ? 'The table is locked, so they can’t come back with the invite link.' : 'They can come back with the invite link unless you lock the table.';
		return `Their account can’t come back until you let it back in.${$tableLocked ? '' : ' They can still join as a guest unless you lock the table.'}`;
	};

	/** @param {{ id: string, name: string, guest?: boolean, tokenComponentId: string | null }} p */
	async function remove(p) {
		const message = `${p.tokenComponentId ? 'Their token leaves the board. ' : ''}${consequence(p)}`;
		if (!(await ask({ title: `Remove ${p.name}?`, message, yes: 'Remove' }))) return;
		const removed = await removeSeat(p.id);
		if (!removed.ok) return warn(removed.error);
		toast.push(`${p.name} was removed.`);
		focusPanel();
	}

	/** For a player on another device, or whose browser has forgotten them. @param {{ id: string, name: string }} p */
	async function newLink(p) {
		const message = `It takes ${p.name} back to their seat on any device. The browser they play in now can’t return to it.`;
		if (!(await ask({ title: `New link for ${p.name}?`, message, yes: 'Copy new link', undoable: true }))) return;
		const made = await copySeatLink(p.id, p.name);
		if (!made.ok) warn(made.error);
	}

	/** They may join again by the link, with a new seat. @param {{ seat: string, name: string }} r */
	async function letIn(r) {
		const done = await letBackIn(r.seat);
		if (!done.ok) return warn(done.error);
		toast.push(`${r.name} can join again.`);
		focusPanel();
	}

	/** @param {{ id: string, name: string, guest?: boolean, tokenComponentId: string | null }} p */
	const actions = (p) => [
		// A site gives its players their seats itself
		...($apiTable ? [] : [{ label: 'Copy a new link', onselect: () => newLink(p) }]),
		{ label: 'Remove', onselect: () => remove(p) }
	];

	// The switch shows the hub's state: a refused change goes back to it.
	let lockShown = $state(false);
	$effect(() => {
		lockShown = $tableLocked;
	});
	/** @param {boolean} on */
	async function setLock(on) {
		const done = await lockTable(on);
		if (done.ok) return;
		lockShown = get(tableLocked);
		warn(done.error);
	}
</script>

{#snippet person(/** @type {string} */ name, /** @type {boolean} */ connected)}
	<span class="person">{name}{#if !connected}{' '}<small>not connected</small>{/if}</span>
{/snippet}

<div class="content" bind:this={content}>
	{#if $isHost}<div><Button variant="outline" {...click(copySessionUrl)}>Invite players</Button></div>{/if}
	<ul>
		<li>{@render person(`${$host?.name} (host)`, $host?.connected !== false)}</li>
		{#each $players as p (p.id)}
			<li>
				{@render person(p.name, p.connected)}
				{#if $isHost}<Menu label={p.name} items={actions(p)} />{/if}
			</li>
		{/each}
	</ul>
	{#if $isHost && !$apiTable}
		{#if $removedPeople.length}
			<h3 id="removed-heading">Removed</h3>
			<ul aria-labelledby="removed-heading">
				{#each $removedPeople as r (r.seat)}
					<li>
						{@render person(r.name, true)}
						<Button variant="outline" aria-label="Let {r.name} back in" {...click(() => letIn(r))}>Let back in</Button>
					</li>
				{/each}
			</ul>
		{/if}
		<Switch label="Lock the table" hint="Nobody new can join with the invite link. Players here can still come back." bind:checked={lockShown} onchange={setLock} />
	{:else if $tableLocked}
		<p>The host has locked this table: nobody new can join.</p>
	{/if}
</div>

<style>
	.content {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	ul {
		list-style: none;
	}
	/* The name, and what the host can do about them at the row's end: all of a list's buttons on one line */
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		column-gap: var(--dc-space-md);
		min-height: 3rem;
	}
	li + li {
		border-block-start: var(--dc-hairline-width) solid var(--dcg-line);
	}
	/* A name can be 60 characters with no space */
	.person {
		overflow-wrap: anywhere;
	}
	small {
		color: var(--dc-text-muted);
	}
</style>
