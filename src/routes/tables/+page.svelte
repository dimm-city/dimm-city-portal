<script>
	// "Your tables": the tables this browser holds the host seat of. The browser already keeps each seat it was given (the
	// Portal page keeps them to rejoin); each is asked about with the API's own `GET /rooms/{table}`, as that seat, and
	// ended with the same command a site sends. The Portal decides; this page only lists what it answers.
	import { onMount } from 'svelte';
	import { Button, ButtonRow, Card } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';
	import { heldSeats } from '../../lib/components/PortalStore.js';
	import Ask from '../manage/Ask.svelte';
	import Shell from '../manage/Shell.svelte';
	import SignInLinks from '../manage/SignInLinks.svelte';
	import { call, hostLink, opId } from '../manage/api.js';
	import { providersOn, signOut, whoAmI } from '../manage/account.js';

	/** `as` is the browser-held seat that proves it (none for a table that is a signed-in person's); `manage` its host panel. @type {{ room: string, name: string, state: string, sitting: string|null, generation: string|null, as?: string, role?: string, manage?: string }[]|null} */
	let tables = $state(null);
	let mayOpen = $state(false);
	/** The ways to sign in that are on, and who is signed in. @type {string[]} */
	let providers = $state([]);
	/** @type {{ name: string }|null} */
	let me = $state(null);
	let error = $state('');
	let notice = $state('');
	/** @type {Ask} */
	let ask;

	onMount(async () => {
		providers = await providersOn();
		me = providers.length > 0 ? await whoAmI() : null;
		const [about, ...answers] = await Promise.all([
			call('GET', '/portal'),
			...heldSeats().map(async ({ room, playerId, secret }) => {
				const as = `Seat ${room}:${playerId}:${secret}`;
				const answer = await call('GET', `/rooms/${encodeURIComponent(room)}`, undefined, as);
				const host = answer.ok && answer.seats?.some((/** @type {{ id: string, host: boolean }} */ s) => s.id === playerId && s.host);
				return host ? { room, name: answer.name, state: answer.state, sitting: answer.sitting, generation: answer.generation, as, manage: hostLink(room, playerId, secret) } : null;
			})
		]);
		mayOpen = about.whoMayOpen === 'anyone' || (about.whoMayOpen === 'people' && !!me);
		const held = answers.filter((t) => t !== null);
		// A signed-in person's tables, on any device: each read as the person, and none twice.
		const listed = me ? ((await call('GET', '/accounts/rooms')).rooms ?? []) : [];
		const theirs = (
			await Promise.all(
				listed.map(async (/** @type {{ room: string, role: string }} */ r) => {
					const answer = await call('GET', `/rooms/${encodeURIComponent(r.room)}`);
					return answer.ok && !held.some((h) => h.room === r.room) ? { room: r.room, name: answer.name, state: answer.state, sitting: answer.sitting, generation: answer.generation, role: r.role, ...(r.role === 'host' ? { manage: `/tables/${encodeURIComponent(r.room)}` } : {}) } : null;
				})
			)
		).filter((t) => t !== null);
		tables = [...held, ...theirs];
	});

	async function leave() {
		await signOut();
		me = null;
		tables = (tables ?? []).filter((t) => t.as);
	}

	/** @param {NonNullable<typeof tables>[number]} table */
	async function end(table) {
		const yes = await ask.confirm({
			title: `End ${table.name}`,
			message: `Play at “${table.name}” stops for everyone at the table. A table created on the Portal’s front page is removed with its session: its board, chat and rolls.`,
			yes: `End ${table.name}`
		});
		if (!yes) return;
		error = '';
		const answer = await call('PATCH', `/rooms/${encodeURIComponent(table.room)}/sittings/${table.sitting}`, { op: opId(), sitting: table.sitting, generation: table.generation, state: 'ended' }, table.as);
		if (!answer.ok) {
			error = answer.error;
			return;
		}
		notice = `${table.name} has ended.`;
		const again = await call('GET', `/rooms/${encodeURIComponent(table.room)}`, undefined, table.as);
		tables = (tables ?? []).flatMap((t) => (t.room !== table.room ? [t] : again.ok ? [{ ...t, state: again.state }] : []));
	}
</script>

<svelte:head>
	<title>Your tables · Dimm City Portal</title>
</svelte:head>

<Ask bind:this={ask} />
<Shell title="Your tables" signedIn={!!me} onsignout={leave}>
	{#if error}<p class="refusal" role="alert">{error}</p>{/if}
	{#if notice}<p role="status">{notice}</p>{/if}
	{#if tables === null}
		<p role="status">Loading…</p>
	{:else}
		{#if !me && providers.length > 0}
			<Card title="Sign in" headingLevel={2}>
				<p>Sign in to find your tables on any device. Your tables here stay yours.</p>
				<SignInLinks {providers} next="/tables" />
			</Card>
		{/if}
		<Card title={me ? `Tables of ${me.name}` : 'Tables you host in this browser'} headingLevel={2}>
			<ul class="rows" aria-label="Your tables">
				{#each tables as table (table.room)}
					<li data-table={table.room}>
						<strong>{table.name}</strong>
						<small>{table.state === 'active' ? 'running' : table.state}{table.role === 'player' ? ' · you play here' : ''}</small>
						<!-- The table's name stands above; each button's accessible name repeats it -->
						<ButtonRow>
							<Button variant="primary" aria-label="Open {table.name}" href="/?mode=join&session={encodeURIComponent(table.room)}">Open</Button>
							{#if table.manage}<Button variant="outline" aria-label="Manage {table.name}" href={table.manage}>Manage</Button>{/if}
							{#if table.role !== 'player' && (table.state === 'active' || table.state === 'paused')}
								<Button variant="outline" aria-label="End {table.name}" {...click(() => end(table))}>End</Button>
							{/if}
						</ButtonRow>
					</li>
				{:else}
					<li>No tables in this browser yet. A table you create here is listed until it ends.</li>
				{/each}
			</ul>
			{#if mayOpen}<p><Button variant="secondary" href="/">Create a table</Button></p>{/if}
			{#if !mayOpen && !me && providers.length > 0}<p><small>Tables here are created by people who are signed in.</small></p>{/if}
			{#if me}<p><Button variant="outline" href="/account">Your account</Button></p>{/if}
		</Card>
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
	.refusal {
		color: var(--dc-danger, var(--dc-accent));
	}
</style>
