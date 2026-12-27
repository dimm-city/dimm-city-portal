<script>
	// The operator's page: every table, the sites that may open tables, and the commands that make or remove them.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { Button, ButtonRow, Card, Field } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { attach, click } from '../../lib/components/attach.js';
	import { NAME_MAX, nameHint } from '../../lib/components/names.js';
	import Ask from '../manage/Ask.svelte';
	import CopyField from '../manage/CopyField.svelte';
	import Shell from '../manage/Shell.svelte';
	import SignIn from '../manage/SignIn.svelte';
	import { call } from '../manage/api.js';
	import { STATE_WORDS } from '../manage/words.js';

	/** Who may create a table on the front page (`whoMayOpen`). @type {Record<string, string>} */
	const WHO_MAY = { anyone: 'Anyone can create a table here.', people: 'People who are signed in can create a table here.', sites: 'Only you and your sites can create a table here.' };
	/** What a table's ID may be, as the API takes it. */
	const ID = '[A-Za-z0-9_\\-]{1,64}';
	const PAGE = 20;

	/** `null` while it is not known whether the operator is signed in. @type {boolean|null} */
	let signedIn = $state(null);
	/** @type {{ room: string, name: string, state?: string, owner: string|null }[]} */
	let tables = $state([]);
	/** @type {{ site: string, name: string, revoked: boolean, createdAt: string }[]} */
	let sites = $state([]);
	/** @type {Record<string, any>|null} */
	let portal = $state(null);
	let sought = $state('');
	let shown = $state(PAGE);
	const found = $derived(tables.filter((t) => t.name.toLowerCase().includes(sought.trim().toLowerCase())));
	let error = $state('');
	let notice = $state('');
	/** @type {Ask} */
	let ask;

	let tableId = $state('');
	let tableIdError = $state('');
	let tableName = $state('');
	let importId = $state('');
	/** The import's file field. @type {HTMLInputElement|undefined} */
	let importFile;
	/** Whether the forms used now and then are open. */
	let importing = $state(false);
	let issuing = $state(false);
	let siteName = $state('');
	/** The key just issued: shown once. @type {{ name: string, key: string }|null} */
	let issued = $state(null);
	/** The form being sent, '' for none: a second press does not send it again. */
	let sending = $state('');

	async function load() {
		const [rooms, siteList, about] = await Promise.all([call('GET', '/rooms'), call('GET', '/sites'), call('GET', '/portal')]);
		if (rooms.status === 401) {
			signedIn = false;
			return;
		}
		portal = about;
		sites = siteList.sites ?? [];
		tables = rooms.rooms ?? [];
	}

	onMount(async () => {
		const answer = await call('GET', '/session');
		signedIn = answer.ok && answer.role === 'operator';
		if (signedIn) await load();
	});

	/** @param {{ role: string }} who */
	async function signedInAs(who) {
		signedIn = who.role === 'operator';
		if (signedIn) await load();
	}

	async function signOut() {
		await call('DELETE', '/session');
		signedIn = false;
		tables = [];
		sites = [];
		issued = null;
	}

	/** @param {Record<string, any>} answer @param {string} done */
	async function finish(answer, done) {
		error = answer.ok ? '' : answer.error;
		notice = answer.ok ? done : '';
		if (answer.status === 401) signedIn = false;
		if (answer.ok) await load();
		return answer.ok;
	}

	/** @param {SubmitEvent} event */
	async function openTable(event) {
		event.preventDefault();
		if (sending) return;
		sending = 'table';
		const id = tableId.trim();
		const path = `/rooms/${encodeURIComponent(id)}`;
		// The same command changes a table that is there: an id in use is refused first, as an import refuses it
		const there = await call('GET', path);
		if (there.ok) tableIdError = `“${there.name}” already has this ID. Choose another.`;
		else if (there.status !== 404) await finish(there, '');
		else {
			const answer = await call('PUT', path, { name: tableName.trim() });
			if (answer.ok) return goto(`/admin/tables/${encodeURIComponent(id)}`);
			await finish(answer, '');
		}
		sending = '';
	}

	/** @param {SubmitEvent} event */
	async function importTable(event) {
		event.preventDefault();
		const file = importFile?.files?.[0];
		if (!file || sending) return;
		sending = 'import';
		const id = importId.trim();
		const answer = await call('PUT', `/rooms/${encodeURIComponent(id)}/export`, file);
		if (answer.ok) return goto(`/admin/tables/${encodeURIComponent(id)}`);
		await finish(answer, '');
		sending = '';
	}

	/** @param {SubmitEvent} event */
	async function issueSite(event) {
		event.preventDefault();
		if (sending) return;
		sending = 'site';
		const name = siteName.trim();
		const answer = await call('POST', '/sites', { name });
		if (await finish(answer, '')) {
			issued = { name, key: answer.key };
			siteName = '';
			issuing = false;
		}
		sending = '';
	}

	/** @param {{ site: string, name: string }} site */
	async function revoke(site) {
		const yes = await ask.confirm({
			title: 'Revoke this site?',
			message: `The key of ${site.name} and its players’ links stop working at once. Its tables stay until you delete them.`,
			yes: 'Revoke'
		});
		if (!yes || sending) return;
		sending = 'revoke';
		await finish(await call('DELETE', `/sites/${site.site}`), `${site.name} is revoked.`);
		sending = '';
	}
</script>

<svelte:head>
	<title>Portal admin · Dimm City Portal</title>
</svelte:head>

<Ask bind:this={ask} />
<Shell title="Portal admin" signedIn={signedIn === true} onsignout={signOut}>
	{#if signedIn === null || (signedIn && !portal)}
		<p class="loading" role="status">Loading…</p>
	{:else if !signedIn}
		<SignIn title="Operator sign-in" label="Operator key" hint="The key the Portal made on its first start, kept in its data folder." onsignin={signedInAs} />
	{:else}
		{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
		{#if notice}<Notice tone="success" role="status">{notice}</Notice>{/if}

		<Card title="Tables" headingLevel={2}>
			<p>{WHO_MAY[portal?.whoMayOpen] ?? WHO_MAY.anyone}</p>
			{#if tables.length > PAGE}<Field label="Find a table" type="search" autocomplete="off" bind:value={sought} />{/if}
			<ul class="rows" aria-label="Tables">
				{#each found.slice(0, shown) as table (table.room)}
					<li>
						<a class="what" href="/admin/tables/{encodeURIComponent(table.room)}">
							<strong>{table.name}</strong>
							<small>{STATE_WORDS[table.state ?? ''] ?? ''}{table.owner ? `, from ${sites.find((s) => s.site === table.owner)?.name ?? table.owner}` : ''}</small>
						</a>
					</li>
				{:else}
					<li>{tables.length ? 'No table has that name.' : 'No tables yet.'}</li>
				{/each}
			</ul>
			{#if found.length > shown}<ButtonRow><Button variant="outline" {...click(() => (shown += PAGE))}>Show more</Button></ButtonRow>{/if}
			<form onsubmit={openTable}>
				<Field label="Table name" hint={nameHint(tableName)} maxlength={NAME_MAX} autocomplete="off" bind:value={tableName} required />
				<Field label="Table ID" hint="Letters, digits, - and _, up to 64." pattern={ID} maxlength={64} autocomplete="off" bind:value={tableId} error={tableIdError} oninput={() => (tableIdError = '')} required />
				<Button type="submit" busy={sending === 'table'}>{sending === 'table' ? 'Creating…' : 'Create a table'}</Button>
			</form>
		</Card>

		<Card title="Import a table" headingLevel={2}>
			<ButtonRow><Button variant="outline" aria-expanded={importing} {...click(() => (importing = !importing))}>Import a file</Button></ButtonRow>
			{#if importing}
				<form onsubmit={importTable}>
					<Field label="Exported table file" type="file" accept="application/json,.json" required {...attach((el) => (importFile = el))} />
					<Field label="Table ID" aria-label="Table ID for the import" hint="Letters, digits, - and _, up to 64." pattern={ID} maxlength={64} autocomplete="off" bind:value={importId} required />
					<Button type="submit" variant="secondary" busy={sending === 'import'}>{sending === 'import' ? 'Importing…' : 'Import the table'}</Button>
				</form>
			{/if}
		</Card>

		<Card title="Sites" headingLevel={2}>
			{#if sites.length}
				<ul class="rows" aria-label="Sites">
					{#each sites as site (site.site)}
						<li>
							<div class="what">
								<strong>{site.name}</strong>
								{#if site.revoked}<small>Revoked</small>{/if}
							</div>
							{#if !site.revoked}<div class="do"><Button variant="outline" tone="danger" aria-label="Revoke {site.name}" {...click(() => revoke(site))}>Revoke</Button></div>{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p>No site may run tables here yet.</p>
			{/if}
			{#if issued}
				<div class="issued" data-issued>
					<p role="status">Copy the key for {issued.name} now. You can’t see it again.</p>
					<CopyField label="Site key" name="Key for {issued.name}" value={issued.key} action="Copy key" />
				</div>
			{/if}
			<ButtonRow><Button variant="outline" aria-expanded={issuing} {...click(() => (issuing = !issuing))}>Add a site</Button></ButtonRow>
			{#if issuing}
				<form onsubmit={issueSite}>
					<Field label="Site name" hint={nameHint(siteName)} maxlength={NAME_MAX} autocomplete="off" bind:value={siteName} required />
					<Button type="submit" variant="secondary" busy={sending === 'site'}>{sending === 'site' ? 'Making the key…' : 'Make a site key'}</Button>
				</form>
			{/if}
		</Card>

		<p class="settings"><a href="/settings">Sign-in settings</a></p>
	{/if}
</Shell>

<style>
	form,
	.issued {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	/* Two fields to a line where there is room */
	form {
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
		align-items: start;
		column-gap: var(--dc-space-xl);
	}
	form > :global(button) {
		grid-column: 1 / -1;
	}
	/* The new table's fields apart from the list above them */
	:global(.rows) ~ form {
		margin-block-start: var(--dc-space-lg);
	}
	.settings {
		text-align: center;
	}
</style>
