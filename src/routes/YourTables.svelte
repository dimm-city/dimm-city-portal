<script>
	// "Your tables" on the front page: the tables this browser holds the host seat of, and a signed-in person's on any device.
	// The browser already keeps each seat it was given (the Portal page keeps them to rejoin); each is asked about with the API's
	// own `GET /rooms/{table}`, as that seat, and ended with the same command a site sends. The Portal decides; this only lists
	// what it answers, and with nothing to list or to say it is not there.
	import { Button, Card } from '@dimm-city/ui';
	import { click } from '../lib/components/attach.js';
	import { heldSeats } from '../lib/components/PortalStore.js';
	import Ask from './manage/Ask.svelte';
	import { call, hostLink, opId } from './manage/api.js';
	import { me } from './manage/account.js';

	/** `as` is the browser-held seat that proves it (none for a table that is a signed-in person's); `manage` its host panel. @type {{ room: string, name: string, state: string, sitting: string|null, generation: string|null, as?: string, role?: string, manage?: string }[]} */
	let tables = $state([]);
	let error = $state('');
	let notice = $state('');
	/** @type {Ask} */
	let ask;

	$effect(() => {
		if ($me !== undefined) read();
	});

	async function read() {
		const person = $me;
		const answers = await Promise.all(
			heldSeats().map(async ({ room, playerId, secret }) => {
				const as = `Seat ${room}:${playerId}:${secret}`;
				const answer = await call('GET', `/rooms/${encodeURIComponent(room)}`, undefined, as);
				const host = answer.ok && answer.seats?.some((/** @type {{ id: string, host: boolean }} */ s) => s.id === playerId && s.host);
				return host ? { room, name: answer.name, state: answer.state, sitting: answer.sitting, generation: answer.generation, as, manage: hostLink(room, playerId, secret) } : null;
			})
		);
		const held = answers.filter((t) => t !== null);
		// A signed-in person's tables, on any device: each read as the person, and none twice.
		const listed = person ? ((await call('GET', '/accounts/rooms')).rooms ?? []) : [];
		const theirs = (
			await Promise.all(
				listed.map(async (/** @type {{ room: string, role: string }} */ r) => {
					const answer = await call('GET', `/rooms/${encodeURIComponent(r.room)}`);
					return answer.ok && !held.some((h) => h.room === r.room) ? { room: r.room, name: answer.name, state: answer.state, sitting: answer.sitting, generation: answer.generation, role: r.role, ...(r.role === 'host' ? { manage: `/tables/${encodeURIComponent(r.room)}` } : {}) } : null;
				})
			)
		).filter((t) => t !== null);
		tables = [...held, ...theirs];
	}

	/** @param {(typeof tables)[number]} table */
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
		await read();
	}
</script>

<Ask bind:this={ask} />
{#if tables.length || notice || error}
	<div class="your-tables">
		<Card title="Your tables" headingLevel={2}>
			{#if error}<p class="refusal" role="alert">{error}</p>{/if}
			{#if notice}<p role="status">{notice}</p>{/if}
			<ul aria-label="Your tables">
				{#each tables as table (table.room)}
					<li data-table={table.room}>
						<div class="table">
							<strong>{table.name}</strong>
							<small>{table.state === 'active' ? 'running' : table.state}{table.role === 'player' ? ' · you play here' : ''}</small>
						</div>
						<!-- The table's name stands above; each button's accessible name repeats it. Open loads the page anew: the Portal reads the
							 table to join when the page loads, and this is that page already. -->
						<div class="actions">
							<Button variant="outline" aria-label="Open {table.name}" href="/?mode=join&session={encodeURIComponent(table.room)}" data-sveltekit-reload="">Open</Button>
							{#if table.manage}<Button variant="outline" aria-label="Manage {table.name}" href={table.manage}>Manage</Button>{/if}
							{#if table.role !== 'player' && (table.state === 'active' || table.state === 'paused')}
								<Button variant="outline" aria-label="End {table.name}" {...click(() => end(table))}>End</Button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		</Card>
	</div>
{/if}

<style>
	/* As wide as the form beside it, or above it in a narrower window */
	.your-tables {
		inline-size: min(100% - 2 * var(--dc-space-md), 34rem);
		margin-inline: auto;
	}
	@media (max-width: 19.5em) {
		.your-tables {
			inline-size: min(100% - 2 * var(--dc-space-xs), 34rem);
		}
	}
	ul {
		list-style: none;
		display: grid;
		gap: var(--dc-space-md);
	}
	li {
		display: grid;
		gap: var(--dc-space-xs);
		overflow-wrap: anywhere;
	}
	li + li {
		padding-block-start: var(--dc-space-md);
		border-block-start: 1px solid var(--dc-border);
	}
	.table {
		display: grid;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-space-xs) var(--dc-space-sm);
	}
	.refusal {
		color: var(--dc-danger, var(--dc-accent));
	}
</style>
