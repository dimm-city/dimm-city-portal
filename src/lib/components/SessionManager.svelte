<script>
	import { Button, Field } from '@dimm-city/ui';
	import { FieldRow, Name, Notice, Panel } from '@dimm-city/ui/game';
	import '@dimm-city/ui/game/theme.css';
	import FormNotice from './FormNotice.svelte';
	import ModeTabs from './ModeTabs.svelte';
	import {
		acceptInvite,
		player,
		sessionMode,
		handleCreateSession,
		handleJoinSession,
		invitedPortalId,
		invitedTable,
		noticeOnPage,
		tablesOnPage,
		connectionStatus,
		entering,
		joinRefusal,
		nameRefusal,
		signedIn
	} from './PortalStore.js';
	import { NAME_MAX, nameHint } from './names.js';
	import { getLocalValue, setLocalValue } from './StoreUtils.js';
	import { tick } from 'svelte';

	/** `ruleSets`: the rule sets a person creating a table picks from (`config.ruleSets`); none, and nothing is asked. @type {{ ruleSets?: { name: string, title: string }[] }} */
	let { ruleSets = [] } = $props();

	/** The name last given in this browser, kept for a year: it is filled in, and still the person's to change. */
	const NAME_KEY = 'dc-portal-name';
	if (!$player?.name) $player = { ...$player, name: getLocalValue(NAME_KEY) ?? '' };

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
	/** Sent while the Portal could not be reached: it goes when it can, and until then the button says it was pressed. */
	let waiting = $state(false);
	$effect(() => {
		if ($connectionStatus !== 'offline') waiting = false;
	});

	// A name the hub refused: the keyboard goes to the field that says why
	$effect(() => {
		if ($nameRefusal) tick().then(() => form?.querySelector('[aria-invalid="true"]')?.focus());
	});

	/** Says what is missing; true when the form can be sent. */
	function check() {
		const join = $sessionMode === 'join';
		nameError = !($player?.name ?? '').trim() && !$signedIn ? 'Enter your name.' : '';
		tableError = !join && !portalName.trim() ? 'Enter a name for the table.' : '';
		const typed = portalId.trim();
		idError = !join || invitedView ? '' : !typed ? 'Paste the invite link.' : /^https?:/i.test(typed) && !linked(typed)?.searchParams.get('session') ? 'This is not an invite link. Ask your host for theirs.' : '';
		if (!nameError && !tableError && !idError) return true;
		tick().then(() => form?.querySelector('[aria-invalid="true"]')?.focus());
		return false;
	}

	/** @param {string} typed */
	const linked = (typed) => (URL.canParse(typed) ? new URL(typed) : null);
	/** The table a person names: by its invite link, whose seat (a player's own link) this browser keeps, or by its ID alone. @param {string} typed */
	function tableNamed(typed) {
		const link = linked(typed.trim());
		const id = link?.searchParams.get('session') ?? typed.trim();
		if (link?.hash) acceptInvite(id, link.hash.slice(1));
		return id;
	}

	/** @param {SubmitEvent} event */
	function submit(event) {
		event.preventDefault();
		if ($entering || !check()) return;
		const who = { name: ($player?.name ?? '').trim() };
		if (!$signedIn) setLocalValue(NAME_KEY, who.name, Date.now() + 365 * 86_400_000);
		waiting = $connectionStatus === 'offline';
		if ($sessionMode === 'join') handleJoinSession({ sessionId: tableNamed(portalId), player: who });
		else handleCreateSession({ name: portalName.trim(), player: who, ...(ruleSet ? { ruleset: ruleSet } : {}) });
	}
</script>

<div class="session-form-container">
	<!-- Who was invited reads the table's name over the form; else the two uses of the form are its title -->
	<Panel lit title={invitedView && !invitedName ? 'Join a table' : undefined} region={invitedView} labelledby={invitedName ? 'portal-invited' : undefined} above={invitedView ? undefined : modes}>
		{#if invitedName}
			<div class="invited"><Name id="portal-invited" kicker="You are invited to" name={invitedName} /></div>
			{#if $invitedTable.locked}<p>The host has locked this table: nobody new can join until they unlock it.</p>
			{:else if $invitedTable.paused}<p>The table is paused. You can join and wait for the host.</p>{/if}
		{/if}
		{#if !$noticeOnPage}<FormNotice />{/if}
		{#if invitedView && $joinRefusal}<Notice tone="danger" role="alert">{$joinRefusal}</Notice>{/if}
		<form novalidate onsubmit={submit} bind:this={form}>
			<FieldRow action={send}>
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
						<Field control="select" label="Rule set" hint="Sets the dice and the characters." bind:value={ruleSet}>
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
			</FieldRow>
		</form>
	</Panel>
</div>
{#snippet modes()}<ModeTabs />{/snippet}
{#snippet send()}<Button type="submit" variant={$tablesOnPage ? 'outline' : 'primary'} busy={$entering || waiting}>{waiting ? 'Waiting…' : $sessionMode === 'join' ? 'Join table' : 'Create table'}</Button>{/snippet}

<style>
	/* One width in both modes, that of the page it stands on (page.css), and no wider than the screen */
	.session-form-container {
		inline-size: min(100% - 2 * var(--dc-space-md), 28rem);
		margin-inline: auto;
		container-type: inline-size;
		/* The fields run the card's width: they are not held at the measure of running text */
		--dc-measure: none;
	}
	/* A narrow window with large text (up to 312 px at the browser's default text size, 624 px at twice
	   it): the page's side room goes to the card */
	@media (max-width: 19.5em) {
		.session-form-container {
			inline-size: min(100% - 2 * var(--dc-space-xs), 28rem);
		}
	}
	/* One field under another, or all in one line where the page gives the form its whole width */
	form {
		--dcg-fieldrow-min: 100%;
		--dc-button-min-width: 100%;
	}
	@container (width >= 44rem) {
		form {
			--dcg-fieldrow-min: 40%;
		}
	}
	@container (width >= 56rem) {
		form {
			--dcg-fieldrow-min: 12rem;
		}
	}
	/* What is wrong stands next to the field, before its hint, as in every other form */
	form :global(.dc-field__error[class][id]) {
		grid-row: 3;
	}
	form :global([data-dc='field']:has(.dc-field__error) .dc-field__hint[id]) {
		grid-row: 4;
	}
	.invited {
		padding-block: var(--dc-space-md);
		text-align: center;
	}
</style>
