<script>
	// One table, as its operator or its host manages it. Every button is one API command (api.js): the screen decides nothing
	// the Portal does not, and what a caller may not do the Portal refuses (a host's page does not offer the operator's commands).
	import { onMount, tick } from 'svelte';
	import { Button, Field, Switch } from '@dimm-city/ui';
	import { Dialog, List, ListRow, Menu, Notice, Panel } from '@dimm-city/ui/game';
	import { click } from '../../lib/components/attach.js';
	import Ask from './Ask.svelte';
	import CopyField from './CopyField.svelte';
	import PageTitle from './PageTitle.svelte';
	import { sharing } from '../sharing.js';
	import { call as request, freeId, hostLink, inviteLink, opId, playLink, readText, toWrong } from './api.js';
	import { danger } from '../../lib/components/DangerMark.svelte';
	import SeatDisc from '../../lib/components/SeatDisc.svelte';
	import { deleting } from '../../lib/components/confirm.js';
	import { day, endMessage, keptWords, stateWords, time, when } from './words.js';
	import { NAME_MAX, nameHint } from '../../lib/components/names.js';
	import { rollParts, rollWords } from '../../lib/components/rolls.js';
	import { tellNews } from '../../lib/components/toast.js';

	/**
	 * `as`: the credential of the host's seat this browser keeps; without one a request is whoever the browser is signed in as. `seated`:
	 * whether this browser gets to the host's seat by itself, which a host link alone does not do. `name` and `kept`: the table's name, and
	 * whether it was opened over the API, once it is read, for the page round it.
	 * @type {{ room: string, role: 'operator'|'host', as?: string, seated?: boolean, name?: string, kept?: boolean, onleft?: () => void, onexpired?: () => void }}
	 */
	let { room, role, as, seated = false, name = $bindable(''), kept = $bindable(false), onleft, onexpired } = $props();
	const operator = $derived(role === 'operator');

	/** @param {string} method @param {string} path @param {Record<string, any>} [body] */
	const call = (method, path, body) => request(method, path, body, as);
	/** A write inside a sitting: it names the sitting and the generation as last read. @param {string} method @param {string} path @param {Record<string, any>} [body] */
	const write = (method, path, body = {}) => call(method, path, { op: opId(), sitting: view.sitting, generation: view.generation, ...body });

	/** @type {any} */
	let view = $state(null);
	let missing = $state(false);
	let error = $state('');
	/** @type {Ask} */
	let ask;

	/** The settings form as typed; `ruleset` is '' for none. */
	let settings = $state({ name: '', invites: true, guestsPrivate: true, autoEnd: '', autoDelete: '', ruleset: '' });
	/** The settings as last read: a field that differs from them was edited, and is left as typed when the table is read again. @type {Record<string, string|boolean>} */
	let settingsRead = $state.snapshot(settings);
	/** What is wrong, at its field. */
	let settingsErrors = $state({ name: '', ruleset: '', autoEnd: '', autoDelete: '' });
	/** The rule sets this Portal has, one of each name. @type {{ name: string, title: string }[]} */
	let ruleSets = $state([]);

	let seatName = $state('');
	let seatNameError = $state('');
	/** The links just made, shown once: whose they are and what they are sent. @type {{ name: string, said: string, play: string, manage?: string }|null} */
	let links = $state(null);
	/** Whose name is being changed. @type {{ id: string, name: string }|null} */
	let renaming = $state(null);
	/** The dialog that is open, '' for none: what it says stays on it while it fades out. @type {''|'links'|'rename'} */
	let open = $state('');
	let newName = $state('');
	let renameError = $state('');

	const LOG_PAGE = 10;
	/** What was said and rolled at the table, as this caller may see it (`GET …/events`), newest first. @type {any[]} */
	let events = $state([]);
	let eventsShown = $state(LOG_PAGE);
	let logFailed = $state(false);

	/** @type {any} */
	let record = $state(null);
	/** The command under way, '' for none: a second press does nothing. */
	let busy = $state('');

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
		kept = answer.kept;
		record = null;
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
		readSettings(answer);
		await readEvents();
	}

	/** The table's log, read whole: it holds the last hundred lines of the chat and fifty rolls. */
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
		const answer = await send();
		if (answer.ok) await then();
		busy = '';
		tellNews(answer.ok ? done : '');
		if (!answer.ok) error = answer.error;
		if (answer.status === 401) onexpired?.();
		return answer;
	}

	const base = $derived(`/rooms/${encodeURIComponent(room)}`);
	const start = () => act('start', () => call('POST', `${base}/sittings`, { op: opId() }), 'The session has started.');
	/** @param {'paused'|'active'|'ended'} state @param {string} done @param {() => Promise<unknown>} [then] */
	const change = (state, done, then) => act(state, () => write('PATCH', `${base}/sittings/${view.sitting}`, { state }), done, then);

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
		settingsErrors = { name: name.trim() ? '' : 'Enter the table’s name.', ruleset: '', autoEnd: Number.isNaN(autoEndDays) ? wrong : '', autoDelete: Number.isNaN(autoDeleteDays) ? wrong : '' };
		if (Object.values(settingsErrors).some(Boolean)) return toWrong(event.currentTarget);
		// The table is read again as saved: nothing is being edited any more
		const answer = await act('settings', () => call('PUT', base, { name, settings: { ...kept, ruleset: ruleset || null } }), 'The settings are saved.', () => {
			settingsRead = $state.snapshot(settings);
			return load();
		});
		if (answer?.field === 'ruleset') {
			settingsErrors.ruleset = error;
			error = '';
		}
	}

	/** @param {SubmitEvent} event */
	async function addSeat(event) {
		event.preventDefault();
		seatNameError = seatName.trim() ? '' : 'Enter a name.';
		if (seatNameError) return toWrong(event.currentTarget);
		const taken = view.seats.map((/** @type {{ id: string }} */ s) => s.id);
		const seat = { id: freeId(seatName, taken, 'seat'), name: seatName.trim(), host: false };
		const answer = await act('seat', () => write('PUT', `${base}/seats/${encodeURIComponent(seat.id)}`, { name: seat.name }));
		if (!answer?.ok) return;
		seatName = '';
		// A new seat is sent its link: it is shown at once
		await makeLink(seat, `Send this to ${seat.name} now. You can’t see it again.`);
	}

	/** @param {{ id: string, name: string }} seat */
	async function openRename(seat) {
		renaming = seat;
		newName = seat.name;
		renameError = '';
		open = 'rename';
		await tick();
		/** @type {HTMLInputElement | null} */ (document.querySelector('[data-rename]'))?.select();
	}

	async function rename() {
		if (!renaming) return;
		const seat = renaming;
		const name = newName.trim();
		renameError = name ? '' : 'Enter the new name.';
		if (renameError) return toWrong(document.getElementById('rename'));
		const answer = await act('rename', () => write('PUT', `${base}/seats/${encodeURIComponent(seat.id)}`, { name }), `${seat.name} is now called ${name}.`);
		if (answer?.ok) open = '';
		else if (answer) {
			// Said in the dialog, which stands over the page
			renameError = error;
			error = '';
		}
	}

	/** @param {{ id: string, name: string }} seat */
	async function dropSeat(seat) {
		// A site says who returns to its tables. A browser's table may be locked, and its host's Remove keeps that person's account out
		const back = view.managed
			? ' The site that runs this table decides whether they can come back.'
			: !view.kept ? ` They can rejoin with the invite link${operator ? '' : ' as a guest'}, unless the table is locked.` : '';
		const yes = await ask.confirm({
			title: `Remove ${seat.name}?`,
			message: `${seat.name} leaves now and loses their items and characters.${back}`,
			yes: 'Remove'
		});
		if (!yes) return;
		await act('remove', () => write('DELETE', `${base}/seats/${encodeURIComponent(seat.id)}`), `${seat.name} is removed.`);
	}

	/** A new link for a seat, which ends the one it has: asked first. @param {{ id: string, name: string, host: boolean }} seat */
	async function invite(seat) {
		const yes = await ask.confirm({
			title: `New ${seat.host ? 'links' : 'link'} for ${seat.name}?`,
			message: seat.host
				? `${seat.name}’s old links stop working, and the browser they play in now can’t return to the table.`
				: `It takes ${seat.name} back to their seat on any device. Their old link and their current browser can no longer open it.`,
			yes: seat.host ? 'Make new links' : 'Make a new link',
			undoable: true
		});
		if (yes) await makeLink(seat, `Send ${seat.host ? 'these' : 'this'} to ${seat.name} now. You can’t see ${seat.host ? 'them' : 'it'} again.`);
	}

	/** @param {{ id: string, name: string, host: boolean }} seat @param {string} said */
	async function makeLink(seat, said) {
		const answer = await act('invite', () => write('POST', `${base}/seats/${encodeURIComponent(seat.id)}/invite`), '');
		if (!answer?.ok) return;
		links = { name: seat.name, said, play: playLink(room, seat.id, answer.secret), ...(seat.host ? { manage: hostLink(room, seat.id, answer.secret) } : {}) };
		open = 'links';
	}

	/** @param {string} text @param {string} type @param {string} name */
	function saveFile(text, type, name) {
		const url = URL.createObjectURL(new Blob([text], { type }));
		const a = document.createElement('a');
		a.href = url;
		a.download = name;
		a.click();
		URL.revokeObjectURL(url);
	}
	async function exportTable() {
		const answer = await readText(`${base}/export?sitting=${encodeURIComponent(view.sitting)}`);
		if (answer.ok) saveFile(answer.text, 'application/json', `${room}-${view.sitting}.json`);
		else error = 'The table could not be exported. Try again.';
	}

	/**
	 * A line of the log, whatever happened: who, what they said, threw or did, and apart from it what the sentence does not tell.
	 * A line of a sheet starts with whose sheet it is ("Vesper: Used …"), and is signed by who did it. @param {any} event
	 */
	function told({ id, at, type, name, data }) {
		const [, whose = '', change = data.text] = (data.sheet && /^(.*?): (.*)$/s.exec(data.text)) || [];
		return {
			id, at,
			who: data.sheet ? whose : name,
			// Who speaks is told from what they say by a colon where there is no other type
			between: type === 'chat' || whose ? ':' : '',
			what: type === 'roll' ? rollWords(rollParts(data)) : change,
			aside: [data.sheet ? name : '', data.to ? 'Private' : ''].filter(Boolean).join(' · ')
		};
	}
	/** The part of the log that is shown, by the day it happened. @type {{ day: string, lines: ReturnType<typeof told>[] }[]} */
	const days = $derived.by(() => {
		/** @type {{ day: string, lines: ReturnType<typeof told>[] }[]} */
		const all = [];
		for (const event of events.slice(0, eventsShown)) {
			if (all.at(-1)?.day !== day(event.at)) all.push({ day: day(event.at), lines: [] });
			all.at(-1)?.lines.push(told(event));
		}
		return all;
	});
	/** The whole log as a text file, in the order it happened. */
	const saveLog = () =>
		saveFile(
			events
				.toReversed()
				.map(told)
				.map(({ at, who, between, what, aside }) => `${[when(at), aside].filter(Boolean).join(' · ')}\n${who}${between} ${what}\n`)
				.join('\n'),
			'text/plain',
			`${view.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || room}-log.txt`
		);

	const acknowledge = () =>
		act('ack', () => call('POST', `${base}/sittings/${view.sitting}/ack`, { op: opId(), generation: record.generation, finalSeq: record.finalSeq, digest: record.digest }), 'The record is marked as read.');

	const sitting = $derived(view?.state);
	const players = $derived(view?.seats.filter((/** @type {{ host: boolean }} */ s) => !s.host) ?? []);
	const between = $derived(sitting === 'none' || sitting === 'ended');
	// Who plays can be changed at any time; a table a site runs has its players from there, and takes no change while play stands still
	const canSeat = $derived(sitting === 'active' || !view?.managed);
	const canLink = $derived(canSeat || between);
	// On the host's own computer, before their friends can reach it, no link leads here
	const unreached = $derived(!!$sharing?.state && $sharing.state !== 'on');
	/** What a link made at a quick link's address must be sent with. */
	const until = $derived($sharing?.service === 'cloudflare' ? ' It works until the Portal restarts.' : '');

	/** Whether somebody is there, and that they are the host where their name does not say so. @param {{ name: string, host: boolean, connected: boolean }} seat */
	const standing = ({ name, host, connected }) => (host && name !== 'Host' ? `Host, ${connected ? 'at the table' : 'not connected'}` : connected ? 'At the table' : 'Not connected');
	/** What can be done with a seat now. @param {{ id: string, name: string, host: boolean }} seat */
	const actions = (seat) => [
		...(canLink && (operator || !seat.host) ? [{ label: seat.host ? 'New links' : 'New link', onselect: () => invite(seat) }] : []),
		...(canSeat ? [{ label: 'Rename', onselect: () => openRename(seat) }] : []),
		...(canSeat && !seat.host ? [{ label: 'Remove', icon: danger, onselect: () => dropSeat(seat) }] : [])
	];
</script>

<Ask bind:this={ask} />

{#if missing}
	<Notice tone="danger" role="alert">There is no such table here.</Notice>
{:else if !view}
	{#if error}<Notice tone="danger" role="alert">{error}</Notice>{:else}<p class="loading" role="status">Loading…</p>{/if}
{:else}
	<PageTitle title={view.name} named note={stateWords(view)}>
		{#snippet actions()}
			{#if view.kept && (sitting === 'active' || sitting === 'paused')}
				<Button variant="outline" tone="danger" busy={busy === 'ended'} {...click(end)}>End session</Button>
			{/if}
			{#if sitting === 'active'}
				<Button variant="outline" busy={busy === 'paused'} {...click(() => change('paused', 'The table is paused.'))}>Pause table</Button>
			{/if}
			<!-- The host's way back to the table, as Your tables opens it -->
			{#if seated && sitting !== 'closed'}<Button variant={sitting === 'active' || view.managed ? 'primary' : 'outline'} href="/?mode=join&session={encodeURIComponent(room)}">Open table</Button>{/if}
			{#if between && !view.managed}
				<Button busy={busy === 'start'} {...click(start)}>Start a session</Button>
			{:else if sitting === 'paused' && !view.managed}
				<Button busy={busy === 'active'} {...click(() => change('active', 'The table is running again.'))}>Resume</Button>
			{/if}
		{/snippet}
	</PageTitle>
	{#if error}<div class="told"><Notice tone="danger" role="alert">{error}</Notice></div>{/if}
	{#if view.managed && (between || sitting === 'paused')}
		<Notice>The site that runs this table {sitting === 'paused' ? 'resumes it' : 'starts its next session'}.</Notice>
	{:else if !operator && !seated && !view.managed && sitting === 'active'}
		<Notice>To play, open the other link you were given: it takes you to your seat.</Notice>
	{/if}

	{#if sitting === 'closed'}
		<Panel title="Table closed">
			<p data-receipt={room}>Closed on {when(view.receipt?.at)}. Nobody can play here any more.</p>
			{#if operator}<div class="do"><Button variant="outline" tone="danger" aria-label="Delete table {view.name}" {...click(remove)}>Delete table</Button></div>{/if}
		</Panel>
	{:else}
		<div class="manager" class:sided={operator || !view.kept} data-table={room}>
			<div class="column">
				<!-- A table opened over the API is joined by each player's own link (Players): the hub lets nobody in by the table's -->
				{#if !view.managed && (unreached || !view.kept)}
					<Panel title="Invite players">
						{#if unreached}
							<p>Your friends can’t reach this computer yet. <a href="/settings">Set up playing online</a> first, then send them {view.kept ? 'their links' : 'the invite link'}.</p>
						{:else}
							<CopyField label="Invite link" hint={view.locked ? 'The table is locked: nobody new can join until the host unlocks it at the table, under Players.' : `Anyone you send it to can join.${until}`} value={inviteLink(room)} action="Copy link" />
						{/if}
					</Panel>
				{/if}

				<Panel title="Players" flush foot={canSeat ? addPlayer : undefined}>
					<List>
						{#each view.seats as seat (seat.id)}
							<ListRow title={seat.name} line={standing(seat)}>
								{#snippet lead()}<SeatDisc id={seat.id} name={seat.name} among={players} />{/snippet}
								{#snippet trail()}
									{#if operator && seat.host && sitting === 'none'}
										<!-- A table made here waits for its host: their links are what comes next -->
										<Button variant="outline" busy={busy === 'invite'} {...click(() => makeLink(seat, 'Send these to the host now. You can’t see them again.'))}>Get links</Button>
									{:else if actions(seat).length}
										<Menu label={seat.name} items={actions(seat)} />
									{/if}
								{/snippet}
							</ListRow>
						{/each}
					</List>
				</Panel>

				<Panel title="Log" foot={events.length ? logFoot : undefined}>
					{#if logFailed}<Notice tone="danger" role="alert">The log could not be loaded.</Notice>
					{:else if !events.length}<p>Chat and dice rolls from the table are kept here.</p>{/if}
					{#each days as { day, lines } (day)}
						<section class="day">
							<h3>{day}</h3>
							<ol aria-label="{day}, newest first">
								{#each lines as line (line.id)}
									<li>
										<time class="mono" datetime={line.at}>{time(line.at)}</time>
										<div><p><strong>{line.who}{line.between}</strong> {line.what}</p>{#if line.aside}<small>{line.aside}</small>{/if}</div>
									</li>
								{/each}
							</ol>
						</section>
					{/each}
				</Panel>
			</div>

			<div class="column">
				{#if operator || !view.kept}
					<Panel title="Table settings">
						<form class="fields" novalidate onsubmit={saveSettings}>
							<Field label="Table name" hint={nameHint(settings.name)} maxlength={NAME_MAX} autocomplete="off" bind:value={settings.name} error={settingsErrors.name} oninput={() => (settingsErrors.name = '')} required />
							<Field label="Rule set" control="select" hint={view.kept ? 'Applies from the next session.' : 'Sets the dice and the characters.'} bind:value={settings.ruleset} error={settingsErrors.ruleset} onchange={() => (settingsErrors.ruleset = '')}>
								<option value="">No rule set (plain dice)</option>
								{#each ruleSets as set (set.name)}<option value={set.name}>{set.title}</option>{/each}
							</Field>
							{#if operator}
								<!-- A table opened in the browser is closed to new people with its lock, at the table -->
								{#if view.kept}<Switch label="Join by link" hint={view.managed ? 'Off: only the site that runs the table lets players in.' : 'Each player has their own. Off: nobody can join.'} bind:checked={settings.invites} layout="row" />{/if}
								{#if view.managed}
									<Switch label="Private messages for guests" hint="Lets your site send private messages and rolls to guests." bind:checked={settings.guestsPrivate} layout="row" />
								{/if}
								<Field label="End session after" hint="Days without play. Leave empty for never." inputmode="numeric" autocomplete="off" bind:value={settings.autoEnd} error={settingsErrors.autoEnd} oninput={() => (settingsErrors.autoEnd = '')} />
								<Field label="Delete table after" hint="Days without change. Leave empty for never." inputmode="numeric" autocomplete="off" bind:value={settings.autoDelete} error={settingsErrors.autoDelete} oninput={() => (settingsErrors.autoDelete = '')} />
							{/if}
							<div class="do"><Button type="submit" variant="outline" busy={busy === 'settings'}>{busy === 'settings' ? 'Saving…' : 'Save settings'}</Button></div>
						</form>
						{#if operator}<p><small>Table ID: <code>{room}</code></small></p>{/if}
					</Panel>
				{/if}

				{#if operator && view.kept && sitting !== 'none'}
					<Panel title="Session record">
						{#if record}
							<p data-record={record.state}>{record.state === 'paused' ? 'Paused' : 'Ended'} on {when(record.at)}{record.state === 'acknowledged' ? ', marked as read' : ''}.</p>
							<div class="do">
								{#if record.state !== 'acknowledged'}<Button variant="outline" {...click(exportTable)}>Export the table</Button>{/if}
								{#if record.state === 'ended'}<Button variant="outline" busy={busy === 'ack'} {...click(acknowledge)}>Mark as read</Button>{/if}
							</div>
						{:else}
							<p>Pause the table or end its session to export it.</p>
						{/if}
					</Panel>
				{/if}

				{#if !view.kept}
					<Panel title="Delete table">
						<p>{keptWords(view) || 'The table stays until you delete it.'}</p>
						<div class="do"><Button variant="outline" tone="danger" aria-label="Delete table {view.name}" busy={busy === 'ended'} {...click(remove)}>Delete table</Button></div>
					</Panel>
				{:else if operator}
					<Panel title="Close or delete">
						<p>A closed table keeps its name and nothing else. A deleted one is gone.</p>
						<div class="do">
							<Button variant="outline" tone="danger" aria-label="Close table {view.name}" {...click(close)}>Close table</Button>
							<Button variant="outline" tone="danger" aria-label="Delete table {view.name}" {...click(remove)}>Delete table</Button>
						</div>
					</Panel>
				{/if}
			</div>
		</div>
	{/if}
{/if}

{#snippet addPlayer()}
	<form class="fields add" novalidate onsubmit={addSeat}>
		<Field label="Add a player" hint={nameHint(seatName) ?? 'Keeps a seat for them, with a link that is only theirs.'} maxlength={NAME_MAX} autocomplete="off" bind:value={seatName} error={seatNameError} oninput={() => (seatNameError = '')} required>
			{#snippet beside()}<Button type="submit" variant="outline" busy={busy === 'seat'}>Add</Button>{/snippet}
		</Field>
	</form>
{/snippet}
{#snippet logFoot()}
	{#if events.length > eventsShown}<Button variant="outline" {...click(() => (eventsShown += LOG_PAGE))}>Show more</Button>{/if}
	<Button variant="outline" {...click(saveLog)}>Save the log</Button>
{/snippet}

<Dialog open={open === 'links'} size="compact" title={links?.manage ? 'The host’s links' : `Link for ${links?.name ?? ''}`} onclose={() => (open = '')}>
	{#if links}
		<div class="fields">
			<p role="status">{links.said}{until}</p>
			{#if links.manage}<CopyField label="Host link" hint="Opens this page, to start and manage the table." value={links.manage} action="Copy link" />{/if}
			<CopyField label="Link to play" hint={links.manage ? 'Takes the host to their seat at the table.' : 'Takes them to their own seat, on any device.'} value={links.play} action="Copy link" main={!links.manage} />
		</div>
	{/if}
	<!-- The dialog's own would be the brightest button, over the link that is to be copied -->
	{#snippet footer()}<Button variant="outline" {...click(() => (open = ''))}>Done</Button>{/snippet}
</Dialog>
<Dialog open={open === 'rename'} size="compact" title="Rename {renaming?.name ?? ''}" onclose={() => (open = '')}>
	<form
		id="rename"
		class="fields"
		novalidate
		onsubmit={(event) => {
			event.preventDefault();
			rename();
		}}
	>
		<Field label="New name" data-rename="" hint={nameHint(newName)} maxlength={NAME_MAX} autocomplete="off" bind:value={newName} error={renameError} oninput={() => (renameError = '')} required />
		{#if operator}<p><small>Seat ID: <code>{renaming?.id}</code></small></p>{/if}
	</form>
	{#snippet footer()}
		<Button variant="outline" {...click(() => (open = ''))}>Cancel</Button>
		<Button type="submit" form="rename" busy={busy === 'rename'}>Save</Button>
	{/snippet}
</Dialog>

<style>
	/* Who plays and what happened, and beside them what is set once; one under another in a narrow window */
	.manager {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		gap: var(--dc-space-lg);
	}
	@media (min-width: 56rem) {
		.manager.sided {
			grid-template-columns: minmax(0, 1fr) 21rem;
		}
	}
	.column {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-lg);
	}
	/* Why the last press did nothing, in view wherever on the page it was */
	.told {
		position: sticky;
		inset-block-start: var(--dc-space-sm);
		z-index: 1;
	}
	/* What the Portal reads off, not what somebody wrote */
	.mono {
		font: var(--dcg-type-mono-small);
		letter-spacing: var(--dcg-tracking-mono);
		text-transform: uppercase;
		white-space: nowrap;
	}
	.day h3 {
		color: var(--dc-text-muted);
		font: var(--dcg-type-tab);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
	/* The hour before each line, all of them in one column */
	.day ol {
		list-style: none;
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: var(--dc-space-sm) var(--dc-space-md);
		margin-block-start: var(--dc-space-sm);
	}
	.day li {
		display: grid;
		grid-template-columns: subgrid;
		grid-column: 1 / -1;
		align-items: baseline;
		overflow-wrap: anywhere;
	}
	.day strong {
		color: var(--dc-text-strong);
	}
	/* The hour, and what the sentence does not tell: there to look up, not read with every line */
	.day :is(time, small) {
		color: var(--dc-text-muted);
	}
	.day small {
		display: block;
		font: var(--dc-type-small);
	}
	/* It fills its panel's foot */
	.add {
		flex: 1;
	}
</style>
