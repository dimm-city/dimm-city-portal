<script>
	// Who is at the table. The host can remove a player, let a removed one back in, and lock the table.
	import { tick } from 'svelte';
	import { on } from 'svelte/events';
	import { get } from 'svelte/store';
	import { Button, Switch } from '@dimm-city/ui';
	import { Dialog, QuietLink } from '@dimm-city/ui/game';
	import { apiTable, host, isHost, letBackIn, lockTable, players, removedPeople, removeSeat, showPlayerList, tableLocked } from './PortalStore.js';
	import { attach, click } from './attach.js';
	import { toast } from './toast.js';

	/** @type {HTMLElement | undefined} */
	let content = $state();
	/** The player the host is asked about: their seat, and their row in the list. @type {{ id: string, row: number } | null} */
	let asked = $state(null);
	/** The removed person being let back in, likewise. @type {{ id: string, row: number } | null} */
	let returning = $state(null);
	let busy = $state(false);

	const warn = (/** @type {string | undefined} */ error) => toast.push(error ?? '', { classes: ['warning'] });

	/** Put the keyboard on one of the buttons that carry `mark`, or else on the dialog. @param {string} mark @param {number} row */
	async function focus(mark, row = 0) {
		await tick();
		const buttons = /** @type {NodeListOf<HTMLElement> | undefined} */ (content?.querySelectorAll(`[${mark}]`));
		(buttons?.[Math.min(row, buttons.length - 1)] ?? content?.closest('dialog'))?.focus();
	}
	// A row goes when the hub's next roster comes, whether the host removed that player or they left while the host was asked: the
	// keyboard, which was in it, goes to the row that took its place
	$effect(() => {
		if (!asked || $players.some((p) => p.id === asked?.id)) return;
		const { row } = asked;
		asked = null;
		focus('data-remove', row);
	});
	$effect(() => {
		if (!returning || $removedPeople.some((r) => r.seat === returning?.id)) return;
		const { row } = returning;
		returning = null;
		focus('data-return', row);
	});
	$effect(() => {
		if (!$showPlayerList) asked = returning = null;
	});

	/** @param {string} id */
	function ask(id) {
		asked = { id, row: get(players).findIndex((p) => p.id === id) };
		focus('data-cancel');
	}
	function cancel() {
		const row = asked?.row;
		asked = null;
		focus('data-remove', row);
	}
	/** Escape answers the question, not the dialog it stands in. @param {KeyboardEvent} event */
	function escape(event) {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		cancel();
	}

	/**
	 * What follows from removing a player. A site decides who returns to its tables. On any other a signed-in person's account stays out until
	 * let back in; a guest, or the same person without that account, stays out only while the table is locked.
	 * @param {{ guest?: boolean }} p
	 */
	const consequence = (p) => {
		if ($apiTable) return 'The site that runs this table decides whether they can come back.';
		if (p.guest) return $tableLocked ? 'The table is locked, so they can’t come back with the invite link.' : 'They can come back with the invite link unless you also lock the table.';
		return `Their account can’t come back until you let it back in.${$tableLocked ? '' : ' They can still join as a guest unless you also lock the table.'}`;
	};

	/** @param {{ id: string, name: string }} p @param {boolean} lock lock the table too, once the player is removed */
	async function remove(p, lock) {
		if (busy) return;
		busy = true;
		const removed = await removeSeat(p.id);
		const locked = removed.ok && lock ? await lockTable(true) : { ok: true, error: '' };
		busy = false;
		if (!removed.ok) {
			warn(removed.error);
			if (asked) cancel();
		} else if (!locked.ok) warn(`${p.name} was removed, but the table was not locked. ${locked.error}`);
		else toast.push(`${p.name} was removed.`);
	}

	/** They may join again by the link, with a new seat. @param {{ seat: string, name: string }} r */
	async function letIn(r) {
		returning = { id: r.seat, row: get(removedPeople).findIndex((q) => q.seat === r.seat) };
		const done = await letBackIn(r.seat);
		if (done.ok) return void toast.push(`${r.name} can join again.`);
		returning = null;
		warn(done.error);
	}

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

<Dialog bind:open={$showPlayerList} title="Players">
	<div class="content" bind:this={content}>
		<ul>
			<li>{@render person(`${$host?.name} (host)`, $host?.connected !== false)}</li>
			{#each $players as p (p.id)}
				<li>
					{#if asked?.id === p.id}
						<div class="question" role="group" aria-labelledby="remove-question" aria-describedby="remove-consequence" {...attach((node) => on(node, 'keydown', escape))}>
							<strong id="remove-question">Remove {p.name}?</strong>
							<p id="remove-consequence">{consequence(p)}</p>
							<div class="answers">
								<Button variant="outline" data-cancel="" {...click(cancel)}>Cancel</Button>
								{#if !$apiTable && !$tableLocked}<Button variant="outline" {busy} {...click(() => remove(p, true))}>Remove and lock</Button>{/if}
								<Button tone="danger" {busy} {...click(() => remove(p, false))}>Remove</Button>
							</div>
						</div>
					{:else}
						{@render person(p.name, p.connected)}
						{#if $isHost}<QuietLink type="button" tone="danger" data-remove="" aria-label="Remove {p.name}" {...click(() => ask(p.id))}>Remove</QuietLink>{/if}
					{/if}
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
							<QuietLink type="button" data-return="" aria-label="Let {r.name} back in" {...click(() => letIn(r))}>Let back in</QuietLink>
						</li>
					{/each}
				</ul>
			{/if}
			<Switch label="Lock the table" hint="Nobody new can join with the invite link. Players here can still come back." bind:checked={lockShown} onchange={setLock} />
		{:else if $tableLocked}
			<p>The host has locked this table: nobody new can join.</p>
		{/if}
	</div>
	{#snippet footer()}<Button variant="outline" {...click(() => ($showPlayerList = false))}>Close</Button>{/snippet}
</Dialog>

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
		min-height: var(--dc-target-min);
	}
	li + li {
		border-block-start: var(--dc-hairline-width) solid var(--dcg-line);
	}
	/* A name can be 60 characters with no space */
	.person,
	strong {
		overflow-wrap: anywhere;
	}
	small {
		color: var(--dc-text-muted);
	}
	.question {
		grid-column: 1 / -1;
		display: grid;
		gap: var(--dc-space-xs);
		padding-block: var(--dc-space-sm) var(--dc-space-md);
	}
	.answers {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-gap-actions);
		margin-block-start: var(--dc-space-xs);
	}
</style>
