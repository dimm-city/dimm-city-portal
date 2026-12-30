<script>
	// Every table of the Portal, for its operator, and the two ways to put one there.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { Button, Field } from '@dimm-city/ui';
	import { Dialog, Notice, Panel, Table } from '@dimm-city/ui/game';
	import { attach, click } from '../../lib/components/attach.js';
	import { NAME_MAX, nameHint } from '../../lib/components/names.js';
	import OperatorOnly from '../manage/OperatorOnly.svelte';
	import Shell from '../manage/Shell.svelte';
	import { call, freeId, reach, toWrong } from '../manage/api.js';
	import { lastUsed, names, NOBODY, STATE_WORDS } from '../manage/words.js';

	/** Who may create a table on the front page (`whoMayOpen`). @type {Record<string, string>} */
	const WHO_MAY = { anyone: 'Anyone can create a table on the front page.', people: 'People who are signed in can create a table on the front page.', sites: 'Only you and your sites can create tables.' };
	const PAGE = 20;

	/** `null` while it is not known. @type {boolean|null} */
	let operator = $state(null);
	/** The last used first; one that could not be read has its name alone. @type {{ room: string, name: string, state?: string, seats?: { name: string, host: boolean, connected: boolean }[], active?: string, owner: string|null }[]} */
	let tables = $state([]);
	/** @type {{ site: string, name: string }[]} */
	let sites = $state([]);
	/** @type {Record<string, any>|null} */
	let portal = $state(null);
	let sought = $state('');
	let shown = $state(PAGE);
	const found = $derived.by(() => {
		const words = sought.trim().toLowerCase();
		return tables.filter((t) => [t.name, ...(t.seats ?? []).map((s) => s.name)].some((name) => name.toLowerCase().includes(words)));
	});

	/** The dialog that is open, '' for none. @type {''|'new'|'import'} */
	let adding = $state('');
	let error = $state('');
	/** What is wrong with what was typed or picked, at its field. */
	let wrong = $state('');
	let tableName = $state('');
	/** The import's file field. @type {HTMLInputElement|undefined} */
	let importFile;
	/** A second press does not send it again. */
	let sending = $state(false);

	onMount(async () => {
		operator = (await reach('/session')).role === 'operator';
		if (!operator) return;
		const [rooms, siteList, about] = await Promise.all([call('GET', '/rooms'), call('GET', '/sites'), call('GET', '/portal')]);
		sites = siteList.sites ?? [];
		tables = (rooms.rooms ?? []).toSorted((/** @type {any} */ a, /** @type {any} */ b) => (b.active ?? '').localeCompare(a.active ?? ''));
		portal = about;
	});

	const columns = $derived([
		{ key: 'name', label: 'Table' },
		{ key: 'players', label: 'Players' },
		{ key: 'now', label: 'Now' },
		{ key: 'used', label: 'Last used' },
		// Said only where a site has tables here
		...(tables.some((t) => t.owner) ? [{ key: 'site', label: 'Site' }] : [])
	]);
	/** @param {(typeof tables)[number]} table */
	const row = ({ room, name, state, seats = [], active, owner }) => {
		const here = seats.filter((s) => s.connected).length;
		return {
			name,
			value: room,
			href: `/admin/tables/${encodeURIComponent(room)}`,
			cells: {
				players: names(seats),
				now: here ? `${here} at the table` : state === 'active' ? NOBODY : (STATE_WORDS[state ?? ''] ?? ''),
				used: active ? lastUsed(active) : '',
				...(owner ? { site: sites.find((s) => s.site === owner)?.name ?? owner } : {})
			}
		};
	};

	/** @param {''|'new'|'import'} which */
	function open(which) {
		error = wrong = '';
		adding = which;
	}

	/** Put a table there, and go to it. @param {SubmitEvent} event @param {string} name - what its id is made of @param {(path: string) => Promise<Record<string, any>>} send */
	async function put(event, name, send) {
		event.preventDefault();
		if (sending) return;
		sending = true;
		const path = `/rooms/${freeId(name, tables.map((t) => t.room), 'table')}`;
		const answer = await send(path);
		sending = false;
		if (answer.ok) goto(`/admin/tables/${path.slice('/rooms/'.length)}`);
		else error = answer.error;
	}
	/** @param {SubmitEvent} event */
	function create(event) {
		event.preventDefault();
		wrong = tableName.trim() ? '' : 'Enter the table’s name.';
		if (wrong) return toWrong(event.currentTarget);
		return put(event, tableName, (path) => call('PUT', path, { name: tableName.trim() }));
	}
	/** @param {SubmitEvent} event */
	async function bring(event) {
		event.preventDefault();
		const file = importFile?.files?.[0];
		wrong = file ? '' : 'Choose the file.';
		if (!file) return toWrong(event.currentTarget);
		try {
			JSON.parse(await file.text());
		} catch {
			return void (wrong = 'This is not an exported table.');
		}
		// Its file is named by the table and the session it was exported from
		return put(event, file.name.replace(/(-[^-]*)?\.json$/i, ''), (path) => call('PUT', `${path}/export`, file));
	}
</script>

<svelte:head>
	<title>All tables · Dimm City Portal</title>
</svelte:head>

<Shell title="Settings" operator={!!operator} settings narrow={operator === false}>
	{#if operator === null || (operator && !portal)}
		<p class="loading" role="status">Loading…</p>
	{:else if !operator}
		<OperatorOnly />
	{:else}
		<Panel title="All tables" flush foot={found.length > shown ? more : undefined}>
			<div class="top">
				<p>{WHO_MAY[portal?.whoMayOpen] ?? WHO_MAY.anyone}</p>
				<div class="do">
					<Button variant="outline" {...click(() => open('import'))}>Import a table</Button>
					<Button {...click(() => open('new'))}>New table</Button>
				</div>
				{#if tables.length > PAGE}<div class="find"><Field label="Find a table or a player" type="search" autocomplete="off" bind:value={sought} /></div>{/if}
			</div>
			{#if found.length}
				<div class="rows"><Table plain aria-label="Tables" {columns} rows={found.slice(0, shown).map(row)} /></div>
			{:else}
				<p class="none">{tables.length ? 'No table or player has that name.' : 'No tables yet.'}</p>
			{/if}
		</Panel>
	{/if}
</Shell>
{#snippet more()}<Button variant="outline" {...click(() => (shown += PAGE))}>Show more</Button>{/snippet}

<Dialog open={adding === 'new'} size="compact" title="New table" onclose={() => (adding = '')}>
	<form id="new-table" class="fields" novalidate onsubmit={create}>
		{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
		<Field label="Table name" hint={nameHint(tableName) ?? 'The links for its host are on its page.'} maxlength={NAME_MAX} autocomplete="off" bind:value={tableName} error={wrong} oninput={() => (wrong = '')} required />
	</form>
	{#snippet footer()}
		<Button variant="outline" {...click(() => (adding = ''))}>Cancel</Button>
		<Button type="submit" form="new-table" busy={sending}>Create table</Button>
	{/snippet}
</Dialog>
<Dialog open={adding === 'import'} size="compact" title="Import a table" onclose={() => (adding = '')}>
	<form id="import-table" class="fields" novalidate onsubmit={bring}>
		{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
		<Field label="Exported table" hint="The file that Export the table saved, here or on another Portal." type="file" accept="application/json,.json" error={wrong} onchange={() => (wrong = '')} required {...attach((el) => (importFile = el))} />
	</form>
	{#snippet footer()}
		<Button variant="outline" {...click(() => (adding = ''))}>Cancel</Button>
		<Button type="submit" form="import-table" busy={sending}>Import table</Button>
	{/snippet}
</Dialog>

<style>
	/* Over the rows: who puts tables there, how, and what is sought among them */
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--dc-space-md);
		padding: var(--dcg-panel-padding);
		border-block-end: var(--dc-hairline-width) solid var(--dcg-line);
	}
	.find {
		inline-size: min(100%, 32rem);
	}
	@media (max-width: 30rem) {
		.do {
			flex: 1;
		}
	}
	/* Where a table stands and when it was used are one line each; names have the room */
	.rows :global(:is(th, td):is(:nth-child(3), :nth-child(4))) {
		white-space: nowrap;
	}
	.none {
		padding: var(--dcg-panel-padding);
	}
</style>
