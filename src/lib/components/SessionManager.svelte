<script>
	import { Button, Card, Field } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import ModeTabs from './ModeTabs.svelte';
	import {
		acceptInvite,
		player,
		sessionMode,
		handleCreateSession,
		handleJoinSession,
		invitedPortalId,
		invitedTable,
		notice,
		connectionStatus,
		entering,
		refusal,
		joinRefusal,
		nameRefusal,
		signedIn
	} from './PortalStore.js';
	import { NAME_MAX, nameHint } from './names.js';
	import { tick } from 'svelte';

	/** `ruleSets`: the rule sets a person creating a table picks from (`config.ruleSets`); none, and nothing is asked. @type {{ ruleSets?: { name: string, title: string }[] }} */
	let { ruleSets = [] } = $props();

	let portalId = $state('');
	// The invite link is only known once the connection is set up, and is forgotten when it leads nowhere.
	$effect(() => {
		portalId = $invitedPortalId;
	});
	let portalName = $state('');
	let ruleSet = $state('');
	// An invite link names the table: the person is asked only for a name
	const invitedView = $derived(!!$invitedPortalId && $sessionMode === 'join' && $connectionStatus !== 'refused');
	// The table's name, once the hub has told it
	const invitedName = $derived(invitedView && $invitedTable.id === $invitedPortalId ? $invitedTable.name : '');

	// A field left empty is told at the field, and the keyboard goes to the first one
	let nameError = $state('');
	let tableError = $state('');
	let idError = $state('');
	$effect(() => {
		$sessionMode;
		nameError = tableError = idError = '';
	});
	/** @type {HTMLFormElement | undefined} */
	let form = $state();

	// A name the hub refused: the keyboard goes to the field that says why
	$effect(() => {
		if ($nameRefusal) tick().then(() => form?.querySelector('[aria-invalid="true"]')?.focus());
	});

	/** Says what is missing; true when the form can be sent. */
	function check() {
		const join = $sessionMode === 'join';
		nameError = !($player?.name ?? '').trim() && !$signedIn ? 'Enter your name.' : '';
		tableError = !join && !portalName.trim() ? 'Enter a name for the table.' : '';
		idError = join && !invitedView && !portalId.trim() ? 'Paste the invite link.' : '';
		if (!nameError && !tableError && !idError) return true;
		tick().then(() => form?.querySelector('[aria-invalid="true"]')?.focus());
		return false;
	}

	/** The table a person names: by its invite link, whose seat (a player's own link) this browser keeps, or by its ID alone. @param {string} typed */
	function tableNamed(typed) {
		const link = URL.canParse(typed.trim()) ? new URL(typed.trim()) : null;
		const id = link?.searchParams.get('session') ?? typed.trim();
		if (link?.hash) acceptInvite(id, link.hash.slice(1));
		return id;
	}

	/** @param {SubmitEvent} event */
	function submit(event) {
		event.preventDefault();
		if ($entering || !check()) return;
		const who = { name: ($player?.name ?? '').trim() };
		if ($sessionMode === 'join') handleJoinSession({ sessionId: tableNamed(portalId), player: who });
		else handleCreateSession({ name: portalName.trim(), player: who, ...(ruleSet ? { ruleset: ruleSet } : {}) });
	}
</script>

<div class="session-form-container">
	<Card title={invitedView || $sessionMode === 'join' ? 'Join a table' : 'Create a table'} headingLevel={2}>
		{#if invitedName}
			<p class="invited">{invitedName}</p>
			{#if $invitedTable.paused}<p>The session is paused. You can join and wait for the host.</p>{/if}
		{:else if !invitedView}<ModeTabs />{/if}
		{#if $notice}<Notice role="status">{$notice}</Notice>{/if}
		{#if $connectionStatus === 'refused'}
			<Notice tone="danger" role="status">The Portal refused the connection{$refusal ? `: ${$refusal}` : ''}.</Notice>
		{:else if !$notice && $connectionStatus === 'offline'}
			<Notice tone="warning" role="status">Can’t reach the Portal. Trying again…</Notice>
		{/if}
		{#if invitedView && $joinRefusal}<Notice tone="danger" role="alert">{$joinRefusal}</Notice>{/if}
		<form novalidate onsubmit={submit} bind:this={form}>
			{#if !$signedIn}
				<Field
					label="Your name"
					name="player-name"
					bind:value={$player.name}
					hint={nameHint($player?.name)}
					error={nameError || $nameRefusal}
					oninput={() => {
						nameError = '';
						$nameRefusal = '';
					}}
					maxlength={NAME_MAX}
					required
				/>
			{/if}
			{#if $sessionMode !== 'join'}
				<Field
					label="Table name"
					name="portal-name"
					bind:value={portalName}
					hint={nameHint(portalName)}
					error={tableError}
					oninput={() => (tableError = '')}
					maxlength={NAME_MAX}
					required
				/>
				{#if ruleSets.length}
					<Field control="select" label="Rule set" hint="Sets the dice and rolls of the new table." bind:value={ruleSet}>
						<option value="">No rule set (plain dice)</option>
						{#each ruleSets as set (set.name)}<option value={set.name}>{set.title}</option>{/each}
					</Field>
				{/if}
			{:else if !invitedView}
				<Field
					label="Invite link"
					hint="Or the table’s ID."
					name="portal-id"
					bind:value={portalId}
					error={idError || $joinRefusal}
					oninput={() => {
						idError = '';
						$joinRefusal = '';
					}}
					required
				/>
			{/if}
			<Button type="submit" busy={$entering}>{$sessionMode === 'join' ? 'Join table' : 'Create table'}</Button>
		</form>
	</Card>
</div>

<style>
	/* One width in both modes, that of the page it stands on (page.css), and no wider than the screen */
	.session-form-container {
		inline-size: min(100% - 2 * var(--dc-space-md), 46rem);
		margin-inline: auto;
		/* The fields run the card's width: they are not held at the measure of running text */
		--dc-measure: none;
	}
	/* A narrow window with large text (up to 312 px at the browser's default text size, 624 px at twice
	   it): the page's side room goes to the card */
	@media (max-width: 19.5em) {
		.session-form-container {
			inline-size: min(100% - 2 * var(--dc-space-xs), 46rem);
		}
	}
	/* Two fields to a line where there is room, and the button under them */
	form {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
		align-items: start;
		gap: var(--dc-space-md);
	}
	form > :global(.dc-button) {
		grid-column: 1 / -1;
		justify-self: start;
	}
	@media (max-width: 30rem) {
		form > :global(.dc-button) {
			justify-self: stretch;
		}
	}
	/* The table's name, as its host typed it */
	.invited {
		font-weight: bold;
		overflow-wrap: anywhere;
	}
</style>
