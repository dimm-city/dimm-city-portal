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
	import { call, opId } from '../manage/api.js';

	/** @type {{ room: string, name: string, state: string, sitting: string|null, generation: string|null, as: string }[]|null} */
	let tables = $state(null);
	let mayOpen = $state(false);
	let error = $state('');
	let notice = $state('');
	/** @type {Ask} */
	let ask;

	onMount(async () => {
		const [about, ...answers] = await Promise.all([
			call('GET', '/portal'),
			...heldSeats().map(async ({ room, playerId, secret }) => {
				const as = `Seat ${room}:${playerId}:${secret}`;
				const answer = await call('GET', `/rooms/${encodeURIComponent(room)}`, undefined, as);
				const host = answer.ok && answer.seats?.some((/** @type {{ id: string, host: boolean }} */ s) => s.id === playerId && s.host);
				return host ? { room, name: answer.name, state: answer.state, sitting: answer.sitting, generation: answer.generation, as } : null;
			})
		]);
		mayOpen = about.whoMayOpen !== 'sites';
		tables = answers.filter((t) => t !== null);
	});

	/** @param {NonNullable<typeof tables>[number]} table */
	async function end(table) {
		const yes = await ask.confirm({
			title: `End ${table.name}`,
			message: `Play at “${table.name}” stops for everyone at the table. A table opened on the Portal’s front page is removed with its sitting: its board, chat and rolls.`,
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
<Shell title="Your tables" signedIn={false} onsignout={() => {}}>
	{#if error}<p class="refusal" role="alert">{error}</p>{/if}
	{#if notice}<p role="status">{notice}</p>{/if}
	{#if tables === null}
		<p role="status">Loading…</p>
	{:else}
		<Card title="Tables you host in this browser" headingLevel={2}>
			<ul class="rows" aria-label="Your tables">
				{#each tables as table (table.room)}
					<li data-table={table.room}>
						<strong>{table.name}</strong>
						<small>{table.state === 'active' ? 'under way' : table.state}</small>
						<ButtonRow>
							<Button variant="primary" href="/?mode=join&session={encodeURIComponent(table.room)}">Come back to {table.name}</Button>
							{#if table.state === 'active' || table.state === 'paused'}
								<Button variant="outline" {...click(() => end(table))}>End {table.name}</Button>
							{/if}
						</ButtonRow>
					</li>
				{:else}
					<li>No tables in this browser yet. A table you open here is listed until it ends.</li>
				{/each}
			</ul>
			{#if mayOpen}<p><Button variant="secondary" href="/">Open a table</Button></p>{/if}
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
