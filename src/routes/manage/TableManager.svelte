<script>
	// One table, as its operator or its host manages it. Every button is one API command (api.js): the screen decides nothing
	// the Portal does not, and what a caller may not do the Portal refuses (a host's page does not offer the operator's commands).
	import { onMount, tick } from 'svelte';
	import { Button, ButtonRow, Card, Field, Switch } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';
	import Ask from './Ask.svelte';
	import CopyField from './CopyField.svelte';
	import { call, hostLink, opId, playLink, readText, write } from './api.js';
	import { rollParts, rollText } from '../../lib/components/rolls.js';

	/** @type {{ room: string, role: 'operator'|'host', onleft?: () => void, onexpired?: () => void }} */
	let { room, role, onleft, onexpired } = $props();
	const operator = $derived(role === 'operator');

	/** @type {any} */
	let view = $state(null);
	let missing = $state(false);
	let error = $state('');
	let notice = $state('');
	/** @type {Ask} */
	let ask;

	// The settings form, read from the table each time it is loaded.
	let name = $state('');
	let invites = $state(true);
	let guestsPrivate = $state(true);
	let autoEnd = $state('');
	let autoDelete = $state('');
	let settingsError = $state('');
	/** The rule set the table plays by ('' for none) and the names this Portal has. */
	let ruleset = $state('');
	/** @type {string[]} */
	let ruleSetNames = $state([]);
	/** The name people are shown for each, by name (`title`). @type {Record<string, string>} */
	let ruleSetTitles = $state({});

	let seatName = $state('');
	let seatNameError = $state('');
	/** The new name typed for each seat, by id. @type {Record<string, string>} */
	let renames = $state({});
	/** A refused new name, at its seat's field, by id. @type {Record<string, string>} */
	let renameErrors = $state({});
	/** The links just made, shown once at their seat: what it is sent. @type {{ seat: string, said: string, play: string, manage?: string }|null} */
	let links = $state(null);
	/** The seat whose Rename is open, by id. */
	let renaming = $state('');
	/** Whether the raw record of the session is open. */
	let recordOpen = $state(false);

	/** What was said and rolled at the table, as this caller may see it (`GET …/events`). @type {any[]} */
	let events = $state([]);

	/** @type {any} */
	let record = $state(null);
	/** @type {any[]} */
	let operations = $state([]);
	let moreOperations = $state(false);
	let busy = $state('');

	const PAGE = 100;

	async function load() {
		const answer = await call('GET', `/rooms/${encodeURIComponent(room)}`);
		if (answer.status === 401) return onexpired?.();
		if (!answer.ok) {
			missing = true;
			return;
		}
		view = answer;
		name = answer.name;
		record = null;
		operations = [];
		moreOperations = false;
		// A closed table is its name, its state and the close's receipt, nothing more: there is nothing else to read.
		if (answer.state === 'closed') return;
		invites = answer.settings.invites;
		guestsPrivate = answer.settings.privateForGuests;
		autoEnd = answer.settings.autoEndDays === null ? '' : String(answer.settings.autoEndDays);
		autoDelete = answer.settings.autoDeleteDays === null ? '' : String(answer.settings.autoDeleteDays);
		ruleset = answer.settings.ruleset ?? '';
		await readEvents(true);
		if (operator && ['paused', 'ended'].includes(answer.state)) {
			const header = await call('GET', `/rooms/${encodeURIComponent(room)}/sittings/${answer.sitting}/record`);
			if (header.ok) record = header;
		}
	}
	onMount(() => {
		call('GET', '/portal').then((portal) => {
			const sets = /** @type {{ name: string, title: string }[]} */ (portal.ruleSets ?? []);
			ruleSetNames = [...new Set(sets.map((r) => r.name))];
			ruleSetTitles = Object.fromEntries(sets.map((r) => [r.name, r.title]));
		});
		load();
	});

	/** The table's log: from the start, or what came after the last one shown. @param {boolean} [fresh] */
	async function readEvents(fresh = false) {
		const after = !fresh && events.length ? events[events.length - 1].id : 0;
		const answer = await call('GET', `/rooms/${encodeURIComponent(room)}/events?after=${after}`);
		if (answer.ok) events = fresh ? answer.events : [...events, ...answer.events];
	}

	/**
	 * Send one command, then read the table again. A refusal is shown in the Portal's own words.
	 * @param {string} what - what is being done, for the busy state
	 * @param {() => Promise<Record<string, any>>} send
	 * @param {string} [done] - what to say when it worked
	 * @param {() => Promise<unknown>} [then] - how the table is read again after it worked
	 */
	async function act(what, send, done = '', then = load) {
		busy = what;
		error = '';
		notice = '';
		const answer = await send();
		busy = '';
		if (!answer.ok) {
			error = answer.error;
			if (answer.status === 401) onexpired?.();
			return answer;
		}
		notice = done;
		await then();
		return answer;
	}

	const base = $derived(`/rooms/${encodeURIComponent(room)}`);
	const start = () => act('start', () => call('POST', `${base}/sittings`, { op: opId() }), 'The session has started.');
	/** @param {'paused'|'active'|'ended'} state @param {string} done @param {() => Promise<unknown>} [then] */
	const change = (state, done, then) => act(state, () => write('PATCH', `${base}/sittings/${view.sitting}`, view, { state }), done, then);

	async function end() {
		const yes = await ask.confirm({
			title: `End the session at ${view.name}`,
			message: `The session at “${view.name}” ends for good. A table a site or the operator created keeps its seats, items and record; a table created in the browser is deleted with its board, chat and rolls.`,
			yes: `End the session at ${view.name}`
		});
		if (!yes) return;
		// A table created in the browser went with its session: it is not there to read again
		await change('ended', 'The session has ended.', async () => ((await call('GET', base)).ok ? load() : onleft?.()));
	}


	async function close() {
		const yes = await ask.confirm({
			title: `Close ${view.name}`,
			message: `Closing “${view.name}” refuses every later command and discards the unfinished session, its record and its Pauses. Only a receipt is kept. It cannot be undone.`,
			yes: `Close ${view.name}`
		});
		if (yes) await act('close', () => call('PATCH', base, { op: opId(), state: 'closed' }), 'The table is closed.');
	}

	async function remove() {
		const yes = await ask.confirm({
			title: `Delete ${view.name}`,
			message: `Deleting “${view.name}” (${room}) removes it and everything in it, files included. Its id can never be used again.`,
			yes: `Delete ${view.name}`
		});
		if (!yes) return;
		const answer = await act('delete', () => call('DELETE', base));
		if (answer?.ok) onleft?.();
	}

	/** @param {SubmitEvent} event */
	async function saveSettings(event) {
		event.preventDefault();
		/** @param {string} typed */
		const days = (typed) => (typed.trim() === '' ? null : /^\d+$/.test(typed.trim()) ? Number(typed.trim()) : NaN);
		const [end, del] = [days(autoEnd), days(autoDelete)];
		if (Number.isNaN(end) || Number.isNaN(del) || end === 0 || del === 0) {
			settingsError = 'Days are whole numbers from 1. Leave a field empty for never.';
			return;
		}
		settingsError = '';
		await act('settings', () => call('PUT', base, { name, settings: { invites, privateForGuests: guestsPrivate, autoEndDays: end, autoDeleteDays: del, ruleset: ruleset || null } }), 'Saved.');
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
		await makeLink(seat, `${seat.name} is added. Send them this link; it is shown once.`);
	}

	/** @param {{ id: string, name: string }} seat */
	async function rename(seat) {
		renameErrors[seat.id] = (renames[seat.id] ?? '').trim() ? '' : 'Enter the new name.';
		if (renameErrors[seat.id]) return;
		await act('rename', () => write('PUT', `${base}/seats/${encodeURIComponent(seat.id)}`, view, { name: (renames[seat.id] ?? '').trim() }), 'Renamed.');
		renames[seat.id] = '';
	}

	/** @param {{ id: string, name: string }} seat */
	async function dropSeat(seat) {
		const yes = await ask.confirm({
			title: `Remove ${seat.name}`,
			message: `Removing ${seat.name}${operator ? ` (${seat.id})` : ''} disconnects them now and ends their links. Their items and characters do not carry over to a seat added again under the same name.${view.managed ? '' : ' The table’s invite link still lets anyone join, them included.'}`,
			yes: `Remove ${seat.name}`
		});
		if (!yes) return;
		const answer = await act('remove', () => write('DELETE', `${base}/seats/${encodeURIComponent(seat.id)}`, view), `${seat.name} is removed.`);
		// The link shown for a removed seat no longer opens anything
		if (answer?.ok && links?.seat === seat.id) links = null;
	}

	/** A new link for a seat, which ends the one it has: asked first. @param {{ id: string, name: string, host: boolean }} seat */
	async function invite(seat) {
		const yes = await ask.confirm({
			title: seat.host ? `New host links for ${seat.name}` : `New link for ${seat.name}`,
			message: `The link${seat.host ? 's' : ''} ${seat.name} has now stop${seat.host ? '' : 's'} working at once, and ${seat.name} will need the new one.`,
			yes: seat.host ? 'Make new host links' : 'Make a new link'
		});
		if (yes) await makeLink(seat, `A new link for ${seat.name}. It is shown once, and the old one has stopped working.`);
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
		const after = operations.length ? operations[operations.length - 1].n : 0;
		const answer = await readText(`${base}/sittings/${view.sitting}/record/operations?after=${after}&limit=${PAGE}`);
		if (!answer.ok) {
			error = 'The record could not be read. Try again.';
			return;
		}
		const lines = answer.text.split('\n').filter(Boolean).map(parse);
		operations = [...operations, ...lines];
		moreOperations = operations.length < record.count;
	}

	async function download() {
		const answer = await readText(`${base}/export?sitting=${encodeURIComponent(view.sitting)}`);
		if (!answer.ok) {
			error = 'The export could not be made. Try again.';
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
		act('ack', () => call('POST', `${base}/sittings/${view.sitting}/ack`, { op: opId(), generation: record.generation, finalSeq: record.finalSeq, digest: record.digest }), 'The record is acknowledged.');

	const sitting = $derived(view?.state);
	const canSeat = $derived(sitting === 'active');
	// A link can be made during a sitting and between sittings (the host is handed one before the first Start), not while paused.
	const canLink = $derived(sitting === 'active' || sitting === 'none' || sitting === 'ended');
	/** @param {string} at */
	const when = (at) => (at ? new Date(at).toLocaleString() : '');
	/** The table's state in words. @type {Record<string, string>} */
	const STATE_WORDS = { none: 'Not started', active: 'Running', paused: 'Paused', ended: 'Ended', closed: 'Closed' };
	/** @param {any} actor */
	const who = (actor) => actor?.seat ?? actor?.caller ?? '';
</script>

<Ask bind:this={ask} />

{#if missing}
	<p role="alert">No such table here.</p>
{:else if !view}
	<p role="status">Loading the table…</p>
{:else}
	<div class="manager" data-table={room}>
		<header>
			<h2>{view.name}</h2>
			<!-- The table's id is the operator's to know; a host is shown the table by its name -->
			<p>
				{#if operator}<code>{room}</code> ·{/if}
				<strong>{STATE_WORDS[view.state] ?? view.state}</strong>
			</p>
			<!-- The host's way back to the table, as Your tables opens it -->
			{#if !operator && sitting !== 'closed'}<p><a href="/?mode=join&session={encodeURIComponent(room)}">Open the table</a></p>{/if}
		</header>
		{#if error}<p class="refusal" role="alert">{error}</p>{/if}
		{#if notice}<p class="notice" role="status">{notice}</p>{/if}

		{#if sitting !== 'closed'}
			<Card title="Session" headingLevel={3}>
				<p>
					{#if sitting === 'none'}No session has been played at this table.
					{:else if sitting === 'ended'}The last session has ended.
					{:else if sitting === 'paused'}The session is paused: nothing is accepted until it is resumed.
					{:else}A session is running.{/if}
				</p>
				<ButtonRow>
					{#if (sitting === 'none' || sitting === 'ended') && view.managed}
						<p data-testid="site-starts">The site that runs this table starts its next session.</p>
					{:else if sitting === 'none' || sitting === 'ended'}
						<Button variant="primary" busy={busy === 'start'} {...click(start)}>Start a session</Button>
					{:else}
						{#if sitting === 'active'}
							<Button variant="outline" busy={busy === 'paused'} {...click(() => change('paused', 'The session is paused.'))}>Pause</Button>
						{:else if view.managed}
							<p data-testid="site-resumes">The site that runs this table resumes the session.</p>
						{:else}
							<Button variant="primary" busy={busy === 'active'} {...click(() => change('active', 'The session is resumed.'))}>Resume</Button>
						{/if}
						<Button variant="outline" {...click(end)}>End the session</Button>
					{/if}
				</ButtonRow>
			</Card>

			<Card title="Seats" headingLevel={3}>
				{#if !canSeat}<p>Start or resume a session to add or change seats.</p>{/if}
				<ul class="seats">
					{#each view.seats as seat (seat.id)}
						<li data-seat={seat.id}>
							<div class="seat">
								<span class="seat-name">{seat.name}</span>
								<small>{operator ? `${seat.id} · ` : ''}{seat.host ? 'host · ' : ''}{seat.connected ? 'here' : 'away'}</small>
							</div>
							<div class="seat-actions">
								{#if canLink && !(seat.host && !operator)}
									<!-- The seat's name is in the button's accessible name; on screen it stands at the row's head -->
									<Button variant="outline" aria-label={seat.host ? undefined : `New link for ${seat.name}`} {...click(() => invite(seat))}>{seat.host ? 'New host links' : 'New link'}</Button>
								{/if}
								{#if canSeat}
									<Button
										variant="outline"
										aria-label="Rename {seat.name}"
										aria-expanded={renaming === seat.id}
										{...click(() => (renaming = renaming === seat.id ? '' : seat.id))}>Rename</Button
									>
								{/if}
								{#if canSeat && !seat.host}
									<Button variant="outline" aria-label="Remove {seat.name}" {...click(() => dropSeat(seat))}>Remove</Button>
								{/if}
							</div>
							{#if links?.seat === seat.id}
								<div class="links" data-links={links.seat}>
									<p role="status">{links.said}</p>
									<CopyField label="Play link for {seat.name}" value={links.play} action="Copy play link" />
									{#if links.manage}<CopyField label="Host panel link" value={links.manage} action="Copy host link" />{/if}
								</div>
							{/if}
							{#if canSeat && renaming === seat.id}
								<form
									novalidate
									onsubmit={(event) => {
										event.preventDefault();
										rename(seat);
									}}
								>
									<Field
										label="New name for {seat.name}"
										hint="Up to 60 characters."
										maxlength={60}
										value={renames[seat.id] ?? ''}
										error={renameErrors[seat.id] ?? ''}
										oninput={(typed) => {
											renames[seat.id] = typed;
											renameErrors[seat.id] = '';
										}}
										required
									/>
									<Button type="submit">Rename</Button>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
				{#if canSeat}
					<form class="add-seat" novalidate onsubmit={addSeat}>
						<Field label="Seat name" hint="Up to 60 characters." maxlength={60} autocomplete="off" bind:value={seatName} error={seatNameError} oninput={() => (seatNameError = '')} required />
						<Button type="submit" busy={busy === 'seat'}>Add seat</Button>
					</form>
				{/if}
			</Card>
		{/if}

		{#if sitting === 'closed'}
			<Card title="Closed" headingLevel={3}>
				<p>This table was closed and accepts nothing more. Only the receipt is kept.</p>
				<dl class="facts" data-receipt={room}>
					<div><dt>At</dt><dd>{when(view.receipt?.at)}</dd></div>
					<div><dt>Session</dt><dd>{view.receipt?.sitting ?? 'none'}</dd></div>
					<div><dt>Last number</dt><dd>{view.receipt?.finalSeq}</dd></div>
					<div><dt>Discarded</dt><dd>{view.receipt?.discarded ? 'yes' : 'no'}</dd></div>
				</dl>
			</Card>
		{:else}
		<Card title="Log" headingLevel={3}>
			<p><small>What was said and rolled at the table, as {operator ? 'everyone could see it' : 'you saw it'}.</small></p>
			{#if events.length}
				<ol class="operations" aria-label="Log">
					{#each events as event (event.id)}
						<li>
							{#if event.type === 'roll'}
								<!-- As the table tells it -->
								<span>{rollText(rollParts({ ...event.data, playerName: event.name }))}</span>
								<small>{event.data.to ? 'privately · ' : ''}{when(event.at)}</small>
							{:else}
								<strong>{event.name}</strong>
								<small>said{event.data.to ? ' privately' : ''} · {when(event.at)}</small>
								<span>{event.data.text}</span>
							{/if}
						</li>
					{/each}
				</ol>
			{:else}
				<p>Nothing yet.</p>
			{/if}
			<ButtonRow><Button variant="outline" {...click(() => readEvents())}>Read newer</Button></ButtonRow>
		</Card>
		{/if}

		{#if operator && sitting !== 'closed'}
			<Card title="Settings" headingLevel={3}>
				<form class="settings" onsubmit={saveSettings}>
					<Field label="Table name" maxlength={60} bind:value={name} required />
					<Field label="Rule set" control="select" hint="The next session plays by it; a running one keeps its own." bind:value={ruleset}>
						<option value="">No rule set (plain dice)</option>
						{#each ruleSetNames as name (name)}<option value={name}>{ruleSetTitles[name]}</option>{/each}
					</Field>
					<Switch label="Invite links" hint="Off: the table is joined by ticket only." bind:checked={invites} layout="row" />
					<Switch
						label="Private messages and rolls for guests"
						hint="For a client that sends to chosen seats, such as a site's own. This Portal's table sends every message and roll to everyone."
						bind:checked={guestsPrivate}
						layout="row"
					/>
					<Field label="End a session after no activity (days)" hint="Leave empty for never." inputmode="numeric" autocomplete="off" bind:value={autoEnd} />
					<Field label="Delete the table after no change (days)" hint="Leave empty for never." inputmode="numeric" autocomplete="off" bind:value={autoDelete} error={settingsError} />
					<Button type="submit" busy={busy === 'settings'}>Save settings</Button>
				</form>
			</Card>

			{#if record}
				<Card title="Record of the session" headingLevel={3}>
					<ButtonRow><Button variant="outline" {...click(() => (recordOpen = !recordOpen))}>{recordOpen ? 'Hide' : 'Show'} the record</Button></ButtonRow>
					{#if recordOpen}
						<dl class="facts" data-record={record.state}>
							<div><dt>State</dt><dd>{record.state}</dd></div>
							<div><dt>At</dt><dd>{when(record.at)}</dd></div>
							<div><dt>Operations</dt><dd>{record.count}</dd></div>
							<div><dt>Digest</dt><dd><code>{record.digest}</code></dd></div>
						</dl>
						<ButtonRow>
							<Button variant="outline" {...click(readOperations)}>{operations.length ? 'Read more operations' : 'Read the operations'}</Button>
							<Button variant="outline" {...click(download)}>Download the export</Button>
							{#if record.state === 'ended'}<Button variant="outline" {...click(acknowledge)}>Acknowledge the record</Button>{/if}
						</ButtonRow>
						{#if operations.length}
							<ol class="operations" aria-label="Operations">
								{#each operations as line (line.n)}
									<li value={line.n}>
										<strong>{line.type}</strong>
										<small>{who(line.actor)}{line.target ? ` · ${line.target}` : ''} · {when(line.at)}</small>
										<code>{JSON.stringify(line.data)}</code>
									</li>
								{/each}
							</ol>
							{#if moreOperations}<p><small>{operations.length} of {record.count} shown.</small></p>{/if}
						{/if}
					{/if}
				</Card>
			{/if}
		{/if}

		{#if operator}
			<Card title="Close or delete" headingLevel={3}>
				<p>Closing discards the unfinished session. Deleting removes the table and its id for good.</p>
				<ButtonRow>
					{#if sitting !== 'closed'}<Button variant="outline" {...click(close)}>Close {view.name}</Button>{/if}
					<Button variant="outline" {...click(remove)}>Delete {view.name}</Button>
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
		/* Rows and forms run the card's width: they are not held at the measure of running text */
		--dc-measure: none;
	}
	h2 {
		overflow-wrap: anywhere;
	}
	.refusal {
		color: var(--dc-danger, var(--dc-accent));
	}
	.notice {
		color: var(--dc-accent);
	}
	.seats,
	.operations {
		list-style: none;
		display: grid;
		gap: var(--dc-space-md);
	}
	/* One row for each seat: who it is, then what can be done; what a button opens takes the row under it */
	.seats li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--dc-space-xs) var(--dc-space-md);
		overflow-wrap: anywhere;
	}
	.seat {
		display: grid;
		flex: 1 1 10rem;
	}
	.seats li + li {
		padding-block-start: var(--dc-space-md);
		border-block-start: 1px solid var(--dc-border);
	}
	.seat-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-space-xs) var(--dc-space-sm);
	}
	.seats form,
	.links {
		flex-basis: 100%;
	}
	.seat-name {
		font-weight: bold;
	}
	.operations li {
		display: grid;
		gap: var(--dc-space-2xs, 0.125rem);
		overflow-wrap: anywhere;
	}
	form,
	.links {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
		margin-top: var(--dc-space-md);
	}
	form > :global(button) {
		justify-self: start;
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
	.links {
		margin-block: var(--dc-space-xs);
	}
	.facts {
		display: grid;
		gap: var(--dc-space-xs);
		overflow-wrap: anywhere;
	}
	.facts div {
		display: grid;
		gap: 0;
	}
</style>
