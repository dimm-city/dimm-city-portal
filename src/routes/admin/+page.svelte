<script>
	// The operator's page: every table, the sites that may open tables, and the commands that make or remove them.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { Button, Card, Field } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';
	import Ask from '../manage/Ask.svelte';
	import CopyField from '../manage/CopyField.svelte';
	import Shell from '../manage/Shell.svelte';
	import SignIn from '../manage/SignIn.svelte';
	import { call } from '../manage/api.js';

	/** `null` while it is not known whether the operator is signed in. @type {boolean|null} */
	let signedIn = $state(null);
	/** @type {{ room: string, name: string, state?: string, owner: string|null }[]} */
	let tables = $state([]);
	/** @type {{ site: string, name: string, revoked: boolean, createdAt: string }[]} */
	let sites = $state([]);
	/** @type {Record<string, any>|null} */
	let portal = $state(null);
	let error = $state('');
	let notice = $state('');
	/** @type {Ask} */
	let ask;

	let tableId = $state('');
	let tableIdError = $state('');
	let tableName = $state('');
	let importId = $state('');
	/** @type {FileList|null} */
	let importFiles = $state(null);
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
		if (there.ok) tableIdError = `“${there.name}” already has this id. Choose another.`;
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
		const file = importFiles?.[0];
		if (!file) return;
		const id = importId.trim();
		const answer = await call('PUT', `/rooms/${encodeURIComponent(id)}/export`, file);
		if (answer.ok) return goto(`/admin/tables/${encodeURIComponent(id)}`);
		await finish(answer, '');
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
		}
		sending = '';
	}

	/** @param {{ site: string, name: string }} site */
	async function revoke(site) {
		const yes = await ask.confirm({
			title: `Revoke ${site.name}`,
			message: `Revoking ${site.name} stops its key and its seat tickets at once. Its tables stay until you delete them.`,
			yes: `Revoke ${site.name}`
		});
		if (yes) await finish(await call('DELETE', `/sites/${site.site}`), `${site.name} is revoked.`);
	}
</script>

<svelte:head>
	<title>Portal admin · Dimm City Portal</title>
</svelte:head>

<Ask bind:this={ask} />
<Shell title="Portal admin" signedIn={signedIn === true} onsignout={signOut}>
	{#if signedIn === null}
		<p role="status">Loading…</p>
	{:else if !signedIn}
		<SignIn title="Operator sign-in" label="Operator key" hint="The key the Portal made on its first start, kept in its data folder." onsignin={signedInAs} />
	{:else}
		{#if error}<p class="refusal" role="alert">{error}</p>{/if}
		{#if notice}<p class="notice" role="status">{notice}</p>{/if}

		<Card title="Tables" headingLevel={2}>
			{#if portal}<p><small>Who may create a table here: {portal.whoMayOpen === 'sites' ? 'sites and the operator' : 'anyone'}.</small></p>{/if}
			<ul class="rows" aria-label="Tables">
				{#each tables as table (table.room)}
					<li>
						<a href="/admin/tables/{encodeURIComponent(table.room)}"><strong>{table.name}</strong></a>
						<small>{table.room} · {table.state ?? ''}{table.owner ? ` · site ${sites.find((s) => s.site === table.owner)?.name ?? table.owner}` : ''}</small>
					</li>
				{:else}
					<li>No tables yet.</li>
				{/each}
			</ul>
			<form onsubmit={openTable}>
				<Field label="Table id" hint="Letters, digits, - and _, up to 64." pattern={'[A-Za-z0-9_\\-]{1,64}'} maxlength={64} autocomplete="off" bind:value={tableId} error={tableIdError} oninput={() => (tableIdError = '')} required />
				<Field label="Table name" maxlength={60} autocomplete="off" bind:value={tableName} required />
				<Button type="submit" busy={sending === 'table'}>Create a table</Button>
			</form>
		</Card>

		<Card title="Import a table" headingLevel={2}>
			<form onsubmit={importTable}>
				<Field label="Id for the imported table" hint="The table is created from the export under this id." pattern={'[A-Za-z0-9_\\-]{1,64}'} maxlength={64} autocomplete="off" bind:value={importId} required />
				<label class="file">
					Table export (a JSON file)
					<input type="file" accept="application/json,.json" bind:files={importFiles} required />
				</label>
				<Button type="submit">Import the table</Button>
			</form>
		</Card>

		<Card title="Sites" headingLevel={2}>
			<ul class="rows" aria-label="Sites">
				{#each sites as site (site.site)}
					<li>
						<strong>{site.name}</strong>
						<small>{site.site} · {site.revoked ? 'revoked' : 'active'}</small>
						{#if !site.revoked}<Button variant="outline" {...click(() => revoke(site))}>Revoke {site.name}</Button>{/if}
					</li>
				{:else}
					<li>No sites yet.</li>
				{/each}
			</ul>
			{#if issued}
				<div class="issued" data-issued>
					<p role="status">The key for {issued.name} is shown once. Copy it now.</p>
					<CopyField label="Key for {issued.name}" value={issued.key} action="Copy key" />
					<Button variant="outline" {...click(() => (issued = null))}>I have copied it</Button>
				</div>
			{/if}
			<form onsubmit={issueSite}>
				<Field label="Site name" maxlength={60} autocomplete="off" bind:value={siteName} required />
				<Button type="submit" busy={sending === 'site'}>Issue a site key</Button>
			</form>
		</Card>

		<p><a href="/settings">Settings</a>: the ways to sign in.</p>
	{/if}
</Shell>

<style>
	.rows {
		list-style: none;
		display: grid;
		gap: var(--dc-space-md);
	}
	.rows li {
		display: grid;
		gap: var(--dc-space-xs);
		overflow-wrap: anywhere;
	}
	form,
	.issued {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
		margin-top: var(--dc-space-md);
	}
	.file {
		display: grid;
		gap: var(--dc-space-xs);
	}
	.refusal {
		color: var(--dc-danger, var(--dc-accent));
	}
	.notice {
		color: var(--dc-accent);
	}
</style>
