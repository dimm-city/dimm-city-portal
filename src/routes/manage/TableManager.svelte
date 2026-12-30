<script>
	// One table, as its operator or its host manages it. Every button is one API command (api.js): the screen decides nothing
	// the Portal does not, and what a caller may not do the Portal refuses (a host's page does not offer the operator's commands).
	import { onMount, tick } from 'svelte';
	import { Button, ButtonRow, Card, Field, Switch } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { click } from '../../lib/components/attach.js';
	import Ask from './Ask.svelte';
	import CopyField from './CopyField.svelte';
	import { call, hostLink, opId, playLink, readText, write } from './api.js';
	import { deleting } from '../../lib/components/confirm.js';
	import { endMessage, keptWords, stateWords, when } from './words.js';
	import { NAME_MAX, nameHint } from '../../lib/components/names.js';
	import { rollParts, rollText } from '../../lib/components/rolls.js';

	/** `name` and `note`: the table's name and its state in words, once it is read, for the page's title. @type {{ room: string, role: 'operator'|'host', name?: string, note?: string, onleft?: () => void, onexpired?: () => void }} */
	let { room, role, name = $bindable(''), note = $bindable(''), onleft, onexpired } = $props();
	const operator = $derived(role === 'operator');

	/** @type {any} */
	let view = $state(null);
	let missing = $state(false);
	let error = $state('');
	let notice = $state('');
	/** @type {Ask} */
	let ask;

	/** The settings form as typed; `ruleset` is '' for none. */
	let settings = $state({ name: '', invites: true, guestsPrivate: true, autoEnd: '', autoDelete: '', ruleset: '' });
	/** The settings as last read: a field that differs from them was edited, and is left as typed when the table is read again. @type {Record<string, string|boolean>} */
	let settingsRead = $state.snapshot(settings);
	/** What is wrong, at its field. */
	let settingsErrors = $state({ name: '', autoEnd: '', autoDelete: '' });
	/** The rule sets this Portal has, one of each name. @type {{ name: string, title: string }[]} */
	let ruleSets = $state([]);

	let seatName = $state('');
	let seatNameError = $state('');
	/** The links just made, shown once at their seat: what it is sent. @type {{ seat: string, said: string, play: string, manage?: string }|null} */
	let links = $state(null);
	/** The seat whose Rename is open, by id; the new name typed there, and what is wrong with it. */
	let renaming = $state('');
	let newName = $state('');
	let renameError = $state('');
	/** Whether the details of the session's record are open. */
	let recordOpen = $state(false);

	const LOG_PAGE = 20;
	/** What was said and rolled at the table, as this caller may see it (`GET …/events`), newest first. @type {any[]} */
	let events = $state([]);
	let eventsShown = $state(LOG_PAGE);
	let logFailed = $state(false);

	/** @type {any} */
	let record = $state(null);
	/** @type {any[]} */
	let operations = $state([]);
	/** The command under way, '' for none: a second press does nothing. */
	let busy = $state('');

	const PAGE = 100;

	async function load() {
		const answer = await call('GET', `/rooms/${encodeURIComponent(room)}`);
		if (answer.status === 401) return onexpired?.();
		if (!answer.ok) {
			if (answer.status === 404) missing = true;
			else error = answer.error;
			return;
		}
		view = answer;
		name = answer.name;
		note = stateWords(answer);
		record = null;
		operations = [];
		// A closed table is its name, its state and the close's receipt, nothing more: there is nothing else to read.
		if (answer.state === 'closed') return;
		readSettings(answer);
		await readEvents();
		if (operator && ['paused', 'ended'].includes(answer.state)) {
			const header = await call('GET', `/rooms/${encodeURIComponent(room)}/sittings/${answer.sitting}/record`);
			if (header.ok) record = header;
		}
	}
	onMount(() => {
		call('GET', '/portal').then((portal) => {
			ruleSets = [...new Map((portal.ruleSets ?? []).map((/** @type {{ name: string, title: string }} */ r) => [r.name, r])).values()];
		});
		load();
		const timer = setInterval(refresh, READ_MS);
		return () => clearInterval(timer);
	});

	/** The form takes what the table has now, except in a field being edited. @param {Record<string, any>} table */
	function readSettings(table) {
		const days = (/** @type {number|null} */ n) => (n === null ? '' : String(n));
		const { invites, privateForGuests, autoEndDays, autoDeleteDays, ruleset } = table.settings;
		const now = { name: table.name, invites, guestsPrivate: privateForGuests, autoEnd: days(autoEndDays), autoDelete: days(autoDeleteDays), ruleset: ruleset ?? '' };
		const form = /** @type {Record<string, string|boolean>} */ (settings);
		for (const [key, value] of Object.entries(now)) if (form[key] === settingsRead[key]) form[key] = value;
		settingsRead = now;
	}

	/** How often the page is read again while it is looked at: who is at the table, whether it plays, what is said. */
	const READ_MS = 10_000;
	/** What the table is now, where nothing here waits for an answer. */
	async function refresh() {
		if (document.hidden || busy || !view || view.state === 'closed') return;
		const answer = await call('GET', `/rooms/${encodeURIComponent(room)}`);
		if (busy || !answer.ok) return;
		if (answer.state !== view.state || answer.sitting !== view.sitting) return load();
		view = answer;
		name = answer.name;
		note = stateWords(answer);
		readSettings(answer);
		await readEvents();
	}

	/** The table's log, read whole: it holds the last hundred messages and fifty rolls. */
	async function readEvents() {
		const answer = await call('GET', `/rooms/${encodeURIComponent(room)}/events`);
		logFailed = !answer.ok;
		if (answer.ok) events = answer.events.reverse();
	}

	/**
	 * Send one command, then read the table again. A refusal is shown in the Portal's own words.
	 * @param {string} what - what is being done, for the busy state
	 * @param {() => Promise<Record<string, any>>} send
	 * @param {string} [done] - what to say when it worked
	 * @param {() => Promise<unknown>} [then] - how the table is read again after it worked
	 */
	async function act(what, send, done = '', then = load) {
		if (busy) return;
		busy = what;
		error = '';
		notice = '';
		const answer = await send();
		if (answer.ok) await then();
		busy = '';
		if (answer.ok) notice = done;
		else error = answer.error;
		if (answer.status === 401) onexpired?.();
		return answer;
	}

	const base = $derived(`/rooms/${encodeURIComponent(room)}`);
	const start = () => act('start', () => call('POST', `${base}/sittings`, { op: opId() }), 'The session has started.');
	/** @param {'paused'|'active'|'ended'} state @param {string} done @param {() => Promise<unknown>} [then] */
	const change = (state, done, then) => act(state, () => write('PATCH', `${base}/sittings/${view.sitting}`, view, { state }), done, then);

	async function end() {
		const yes = await ask.confirm({ title: 'End session?', message: endMessage(view), yes: 'End session' });
		if (yes) await change('ended', 'The session has ended.');
	}

	async function close() {
		const yes = await ask.confirm({
			title: 'Close table?',
			message: `Nobody can play at “${view.name}” again, and an unfinished session is lost. This can’t be undone.`,
			yes: 'Close table'
		});
		if (yes) await act('close', () => call('PATCH', base, { op: opId(), state: 'closed' }), 'The table is closed.');
	}

	async function remove() {
		if (!(await ask.confirm(deleting(view.name)))) return;
		// A table opened in the browser goes with its one session, which its host may end
		if (operator) await act('delete', () => call('DELETE', base), '', async () => onleft?.());
		else await change('ended', '', async () => onleft?.());
	}

	/** @param {SubmitEvent} event */
	async function saveSettings(event) {
		event.preventDefault();
		/** Whole days, null for never, NaN for what is neither. @param {string} typed */
		const days = (typed) => (typed.trim() === '' ? null : /^0*[1-9]\d*$/.test(typed.trim()) ? Number(typed.trim()) : NaN);
		const { name, invites, guestsPrivate, ruleset } = settings;
		const [autoEndDays, autoDeleteDays] = [days(settings.autoEnd), days(settings.autoDelete)];
		// The host's table has a name and a rule set to change
		const kept = operator ? { invites, privateForGuests: guestsPrivate, autoEndDays, autoDeleteDays } : {};
		const wrong = 'Enter 1 or more, or leave it empty.';
		settingsErrors = { name: name.trim() ? '' : 'Enter the table’s name.', autoEnd: Number.isNaN(autoEndDays) ? wrong : '', autoDelete: Number.isNaN(autoDeleteDays) ? wrong : '' };
		if (Object.values(settingsErrors).some(Boolean)) return;
		// The table is read again as saved: nothing is being edited any more
		await act('settings', () => call('PUT', base, { name, settings: { ...kept, ruleset: ruleset || null } }), 'The settings are saved.', () => {
			settingsRead = $state.snapshot(settings);
			return load();
		});
	}

	/**
	 * A new seat's id, made from its name: its letters and digits, with a number after it when another seat has that id.
	 * @param {string} typed
	 */
	function seatIdFor(typed) {
		const plain = typed.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
		const base = plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'seat';
		const taken = new Set(view.seats.map((/** @type {{ id: string }} */ s) => s.id));
		let id = base;
		for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
		return id;
	}

	/** @param {SubmitEvent} event */
	async function addSeat(event) {
		event.preventDefault();
		seatNameError = seatName.trim() ? '' : 'Enter the seat’s name.';
		if (seatNameError) return;
		const seat = { id: seatIdFor(seatName.trim()), name: seatName.trim(), host: false };
		const answer = await act('seat', () => write('PUT', `${base}/seats/${encodeURIComponent(seat.id)}`, view, { name: seat.name }));
		if (!answer?.ok) return;
		seatName = '';
		// A new seat is sent its link: it is shown at once
		await makeLink(seat, `Copy ${seat.name}’s link now. You can’t see it again.`);
	}

	/** @param {{ id: string }} seat */
	function openRename(seat) {
		renaming = renaming === seat.id ? '' : seat.id;
		newName = renameError = '';
	}

	/** @param {{ id: string, name: string }} seat */
	async function rename(seat) {
		const name = newName.trim();
		renameError = name ? '' : 'Enter the new name.';
		if (renameError) return;
		const answer = await act('rename', () => write('PUT', `${base}/seats/${encodeURIComponent(seat.id)}`, view, { name }), `${seat.name} is now called ${name}.`);
		if (answer?.ok) renaming = '';
	}

	/** @param {{ id: string, name: string }} seat */
	async function dropSeat(seat) {
		const yes = await ask.confirm({
			title: 'Remove this seat?',
			message: `${seat.name} leaves now and loses their items and characters.${view.settings.invites ? ' They can rejoin with the table’s invite link.' : ''}`,
			yes: 'Remove'
		});
		if (!yes) return;
		const answer = await act('remove', () => write('DELETE', `${base}/seats/${encodeURIComponent(seat.id)}`, view), `${seat.name} is removed.`);
		// The link shown for a removed seat no longer opens anything
		if (answer?.ok && links?.seat === seat.id) links = null;
	}

	/** A new link for a seat, which ends the one it has: asked first. @param {{ id: string, name: string, host: boolean }} seat */
	async function invite(seat) {
		const yes = await ask.confirm({
			title: seat.host ? 'New host links?' : 'New link?',
			message: `The link${seat.host ? 's' : ''} ${seat.name} has now stop${seat.host ? '' : 's'} working at once.`,
			yes: seat.host ? 'Make new host links' : 'Make a new link',
			undoable: true
		});
		if (yes) await makeLink(seat, `Copy ${seat.name}’s new link${seat.host ? 's' : ''} now. The old one${seat.host ? 's' : ''} no longer work${seat.host ? '' : 's'}.`);
	}

	/** @param {{ id: string, name: string, host: boolean }} seat @param {string} said */
	async function makeLink(seat, said) {
		const answer = await act('invite', () => write('POST', `${base}/seats/${encodeURIComponent(seat.id)}/invite`, view), '');
		if (!answer?.ok) return;
		links = { seat: seat.id, said, play: playLink(room, seat.id, answer.secret), ...(seat.host ? { manage: hostLink(room, seat.id, answer.secret) } : {}) };
		await tick();
		// A scroll still under way would carry on past a link that is in view right now, so it is stopped first
		scrollTo({ top: scrollY, behavior: 'instant' });
		document.querySelector('[data-links]')?.scrollIntoView({ block: 'nearest' });
	}

	/** @param {string} line */
	const parse = (line) => JSON.parse(line);

	async function readOperations() {
		if (busy) return;
		busy = 'operations';
		error = notice = '';
		const after = operations.length ? operations[operations.length - 1].n : 0;
		const answer = await readText(`${base}/sittings/${view.sitting}/record/operations?after=${after}&limit=${PAGE}`);
		if (answer.ok) operations = [...operations, ...answer.text.split('\n').filter(Boolean).map(parse)];
		else error = 'The record could not be read. Try again.';
		busy = '';
	}

	async function download() {
		const answer = await readText(`${base}/export?sitting=${encodeURIComponent(view.sitting)}`);
		if (!answer.ok) {
			error = 'The session could not be downloaded. Try again.';
			return;
		}
		const url = URL.createObjectURL(new Blob([answer.text], { type: 'application/json' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = `${room}-${view.sitting}.json`;
		a.click();
		URL.revokeObjectURL(url);
	}

	const acknowledge = () =>
		act('ack', () => call('POST', `${base}/sittings/${view.sitting}/ack`, { op: opId(), generation: record.generation, finalSeq: record.finalSeq, digest: record.digest }), 'The record is marked as read.');

	const sitting = $derived(view?.state);
	const canSeat = $derived(sitting === 'active');
	// A link can be made during a sitting and between sittings (the host is handed one before the first Start), not while paused.
	const canLink = $derived(sitting === 'active' || sitting === 'none' || sitting === 'ended');
	/** @param {any} actor */
	const who = (actor) => actor?.seat ?? actor?.caller ?? '';
</script>

<Ask bind:this={ask} />

{#if missing}
	<Notice tone="danger" role="alert">There is no such table here.</Notice>
{:else if !view}
	{#if error}<Notice tone="danger" role="alert">{error}</Notice>{:else}<p class="loading" role="status">Loading…</p>{/if}
{:else}
	<div class="manager" data-table={room}>
		{#if error}<div class="told"><Notice tone="danger" role="alert">{error}</Notice></div>{/if}
		{#if notice}<div class="told"><Notice tone="success" role="status">{notice}</Notice></div>{/if}

		{#if sitting !== 'closed'}
			<Card title="Session" headingLevel={2}>
				{#if view.managed && sitting !== 'active'}
					<p data-testid={sitting === 'paused' ? 'site-resumes' : 'site-starts'}>The site that runs this table {sitting === 'paused' ? 'resumes the session' : 'starts its next session'}.</p>
				{/if}
				<div class="do">
					{#if (sitting === 'none' || sitting === 'ended') && !view.managed}
						<Button variant="primary" busy={busy === 'start'} {...click(start)}>Start a session</Button>
					{:else if sitting === 'paused' && !view.managed}
						<Button variant="primary" busy={busy === 'active'} {...click(() => change('active', 'The session is running again.'))}>Resume</Button>
					{/if}
					<!-- The host's way back to the table, as Your tables opens it -->
					{#if !operator}<Button variant={sitting === 'active' ? 'primary' : 'outline'} href="/?mode=join&session={encodeURIComponent(room)}">Go to the table</Button>{/if}
					{#if sitting === 'active'}
						<Button variant="outline" busy={busy === 'paused'} {...click(() => change('paused', 'The session is paused.'))}>Pause</Button>
					{/if}
					{#if view.kept && (sitting === 'active' || sitting === 'paused')}
						<Button variant="outline" tone="danger" busy={busy === 'ended'} {...click(end)}>End session</Button>
					{/if}
				</div>
			</Card>

			<Card title="Seats" headingLevel={2}>
				{#if !canSeat}<p>{sitting === 'paused' ? 'Resume the session' : 'Start a session'} to add or change seats.</p>{/if}
				<ul class="rows">
					{#each view.seats as seat (seat.id)}
						<li data-seat={seat.id}>
							<div class="what">
								<strong>{seat.name}</strong>
								{#if seat.host || seat.connected}<small>{[seat.host && 'Host', seat.connected && 'At the table'].filter(Boolean).join(', ')}</small>{/if}
							</div>
							<!-- The seat's name is in each button's accessible name; on screen it stands at the row's head -->
							<div class="do">
								{#if canLink && !(seat.host && !operator)}
									<Button variant="outline" aria-label={seat.host ? undefined : `New link for ${seat.name}`} {...click(() => invite(seat))}>{seat.host ? 'New host links' : 'New link'}</Button>
								{/if}
								{#if canSeat}
									<Button variant="outline" aria-label="Rename {seat.name}" aria-expanded={renaming === seat.id} {...click(() => openRename(seat))}>Rename</Button>
								{/if}
								{#if canSeat && !seat.host}
									<Button variant="outline" tone="danger" aria-label="Remove {seat.name}" {...click(() => dropSeat(seat))}>Remove</Button>
								{/if}
							</div>
							{#if links?.seat === seat.id}
								<div class="under" data-links={links.seat}>
									<p role="status">{links.said}</p>
									<CopyField label="Invite link" name="Invite link for {seat.name}" value={links.play} action="Copy invite link" />
									{#if links.manage}<CopyField label="Host link" value={links.manage} action="Copy host link" />{/if}
								</div>
							{/if}
							{#if canSeat && renaming === seat.id}
								<form
									class="under"
									novalidate
									onsubmit={(event) => {
										event.preventDefault();
										rename(seat);
									}}
								>
									<Field
										label="New name"
										aria-label="New name for {seat.name}"
										hint={nameHint(newName)}
										maxlength={NAME_MAX}
										autocomplete="off"
										bind:value={newName}
										error={renameError}
										oninput={() => (renameError = '')}
										required
									>
										{#snippet beside()}<Button type="submit" variant="outline" aria-label="Save the new name of {seat.name}" busy={busy === 'rename'}>Save name</Button>{/snippet}
									</Field>
									{#if operator}<p><small>Seat ID: <code>{seat.id}</code></small></p>{/if}
								</form>
							{/if}
						</li>
					{/each}
				</ul>
				{#if canSeat}
					<form novalidate onsubmit={addSeat}>
						<Field label="Seat name" hint={nameHint(seatName)} maxlength={NAME_MAX} autocomplete="off" bind:value={seatName} error={seatNameError} oninput={() => (seatNameError = '')} required>
							{#snippet beside()}<Button type="submit" variant="outline" busy={busy === 'seat'}>Add seat</Button>{/snippet}
						</Field>
					</form>
				{/if}
			</Card>

			<Card title="Log" headingLevel={2}>
				{#if logFailed}<Notice tone="danger" role="alert">The log could not be loaded.</Notice>
				{:else if !events.length}<p>Nothing has been said or rolled yet.</p>{/if}
				{#if events.length}
					<ol class="lines" aria-label="Log, newest first">
						{#each events.slice(0, eventsShown) as event (event.id)}
							<li>
								<!-- A roll as the table tells it -->
								{#if event.type === 'roll'}<span>{rollText(rollParts({ ...event.data, playerName: event.name }))}</span>
								{:else}<span><strong>{event.name}</strong> {event.data.text}</span>{/if}
								<small>{when(event.at)}{event.data.to ? ', private' : ''}</small>
							</li>
						{/each}
					</ol>
					{#if events.length > eventsShown}<ButtonRow><Button variant="outline" {...click(() => (eventsShown += LOG_PAGE))}>Show more</Button></ButtonRow>{/if}
				{/if}
			</Card>
		{/if}

		{#if (operator || !view.kept) && sitting !== 'closed'}
			<Card title="Settings" headingLevel={2}>
				<form class="settings" novalidate onsubmit={saveSettings}>
					<Field label="Table name" hint={nameHint(settings.name)} maxlength={NAME_MAX} autocomplete="off" bind:value={settings.name} error={settingsErrors.name} oninput={() => (settingsErrors.name = '')} required />
					<Field label="Rule set" control="select" hint={view.kept ? 'Applies from the next session.' : 'Sets the dice, the rolls and the characters.'} bind:value={settings.ruleset}>
						<option value="">No rule set (plain dice)</option>
						{#each ruleSets as set (set.name)}<option value={set.name}>{set.title}</option>{/each}
					</Field>
					{#if operator}
						<Field label="End a session after days without play" hint="Leave empty for never." inputmode="numeric" autocomplete="off" bind:value={settings.autoEnd} error={settingsErrors.autoEnd} oninput={() => (settingsErrors.autoEnd = '')} />
						<Field label="Delete the table after days without change" hint="Leave empty for never." inputmode="numeric" autocomplete="off" bind:value={settings.autoDelete} error={settingsErrors.autoDelete} oninput={() => (settingsErrors.autoDelete = '')} />
						<Switch label="Let people join by invite link" bind:checked={settings.invites} layout="row" />
						{#if view.managed}
							<Switch label="Private messages for guests" hint="Lets your site send private messages and rolls to guests." bind:checked={settings.guestsPrivate} layout="row" />
						{/if}
					{/if}
					<Button type="submit" variant="outline" busy={busy === 'settings'}>{busy === 'settings' ? 'Saving…' : 'Save settings'}</Button>
				</form>
				{#if operator}<p><small>Table ID: <code>{room}</code></small></p>{/if}
			</Card>

			{#if record}
				<Card title="Record of the session" headingLevel={2}>
					<p data-record={record.state}>{record.state === 'paused' ? 'Paused' : 'Ended'} on {when(record.at)}{record.state === 'acknowledged' ? ', marked as read' : ''}.</p>
					<div class="do">
						{#if record.state !== 'acknowledged'}<Button variant="outline" {...click(download)}>Download the session</Button>{/if}
						{#if record.state === 'ended'}<Button variant="outline" busy={busy === 'ack'} {...click(acknowledge)}>Mark as read</Button>{/if}
						<Button variant="outline" aria-expanded={recordOpen} {...click(() => (recordOpen = !recordOpen))}>Details</Button>
					</div>
					{#if recordOpen}
						<dl class="facts">
							<div><dt>Operations</dt><dd>{record.count}</dd></div>
							<div><dt>Digest</dt><dd><code>{record.digest}</code></dd></div>
						</dl>
						{#if operations.length}
							<ol class="lines" aria-label="Operations">
								{#each operations as line (line.n)}
									<li value={line.n}>
										<span><strong>{line.type}</strong>{line.target ? ` ${line.target}` : ''}</span>
										<small>{[when(line.at), who(line.actor)].filter(Boolean).join(', ')}</small>
										<code>{JSON.stringify(line.data)}</code>
									</li>
								{/each}
							</ol>
						{/if}
						{#if record.state !== 'acknowledged' && operations.length < record.count}
							<ButtonRow><Button variant="outline" busy={busy === 'operations'} {...click(readOperations)}>{operations.length ? 'Show more operations' : 'Show the operations'}</Button></ButtonRow>
						{/if}
					{/if}
				</Card>
			{/if}
		{/if}

		{#if sitting === 'closed'}
			<Card title="Table closed" headingLevel={2}>
				<p data-receipt={room}>Closed on {when(view.receipt?.at)}. Nobody can play here any more.</p>
				{#if operator}<ButtonRow><Button variant="outline" tone="danger" aria-label="Delete table {view.name}" {...click(remove)}>Delete table</Button></ButtonRow>{/if}
			</Card>
		{:else if !view.kept}
			<Card title="Delete table" headingLevel={2}>
				<p>{keptWords(view) || 'The table stays until you delete it.'}</p>
				<ButtonRow><Button variant="outline" tone="danger" aria-label="Delete table {view.name}" busy={busy === 'ended'} {...click(remove)}>Delete table</Button></ButtonRow>
			</Card>
		{:else if operator}
			<Card title="Close or delete" headingLevel={2}>
				<p>A closed table keeps its name and nothing else. A deleted one is gone.</p>
				<ButtonRow>
					<Button variant="outline" tone="danger" aria-label="Close table {view.name}" {...click(close)}>Close table</Button>
					<Button variant="outline" tone="danger" aria-label="Delete table {view.name}" {...click(remove)}>Delete table</Button>
				</ButtonRow>
			</Card>
		{/if}
	</div>
{/if}

<style>
	.manager {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-lg);
	}
	/* What the last press did, in view wherever on the page it was */
	.told {
		position: sticky;
		inset-block-start: var(--dc-space-sm);
		z-index: 1;
	}
	.lines {
		list-style: none;
		display: grid;
		gap: var(--dc-space-md);
	}
	.lines li {
		display: grid;
		overflow-wrap: anywhere;
	}
	form,
	.under {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	/* What a seat's button opens takes the row under it */
	.under {
		flex-basis: 100%;
		margin-block: var(--dc-space-sm);
	}
	/* Two fields to a line where there is room */
	.settings {
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
		align-items: start;
		column-gap: var(--dc-space-xl);
	}
	.settings > :global(button) {
		grid-column: 1 / -1;
	}
	.facts {
		display: grid;
		gap: var(--dc-space-sm);
		overflow-wrap: anywhere;
	}
</style>
