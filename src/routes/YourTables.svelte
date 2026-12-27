<script>
	// "Your tables" on the front page: the tables this browser holds the host seat of, and a signed-in person's on any device.
	// The browser already keeps each seat it was given (the Portal page keeps them to rejoin); each is asked about with the API's
	// own `GET /rooms/{table}`, as that seat, and ended with the same command a site sends. The Portal decides; this only lists
	// what it answers, and with nothing to list or to say it is not there.
	import { Button, ButtonRow, Card } from '@dimm-city/ui';
	import { Notice, QuietLink } from '@dimm-city/ui/game';
	import { click } from '../lib/components/attach.js';
	import { heldSeats } from '../lib/components/PortalStore.js';
	import Ask from './manage/Ask.svelte';
	import { call, hostLink, hostPage, opId } from './manage/api.js';
	import { me } from './manage/account.js';
	import { endMessage, STATE_WORDS } from './manage/words.js';

	/** `as` is the browser-held seat that proves it (none for a table that is a signed-in person's); `manage` the host's page, for its host alone. @type {{ room: string, name: string, state: string, sitting: string|null, generation: string|null, managed: boolean, kept: boolean, as?: string, manage?: string }[]} */
	let tables = $state([]);
	let error = $state('');
	let notice = $state('');
	/** The command under way and its table, '' for none: a second press does nothing. */
	let busy = $state('');
	const PAGE = 8;
	let shown = $state(PAGE);
	/** @type {Ask} */
	let ask;

	$effect(() => {
		if ($me !== undefined) read();
	});

	/** What the list needs of one table. @param {string} room @param {Record<string, any>} answer */
	const listing = (room, { name, state, sitting, generation, managed, kept }) => ({ room, name, state, sitting, generation, managed, kept });

	async function read() {
		const person = $me;
		const answers = await Promise.all(
			heldSeats().map(async ({ room, playerId, secret }) => {
				const as = `Seat ${room}:${playerId}:${secret}`;
				const answer = await call('GET', `/rooms/${encodeURIComponent(room)}`, undefined, as);
				const host = answer.ok && answer.seats?.some((/** @type {{ id: string, host: boolean }} */ s) => s.id === playerId && s.host);
				return host ? { ...listing(room, answer), as, manage: hostLink(room, playerId, secret) } : null;
			})
		);
		const held = answers.filter((t) => t !== null);
		// A signed-in person's tables, on any device: each read as the person, and none twice.
		const listed = person ? ((await call('GET', '/accounts/rooms')).rooms ?? []) : [];
		const theirs = (
			await Promise.all(
				listed.map(async (/** @type {{ room: string, role: string }} */ r) => {
					const answer = await call('GET', `/rooms/${encodeURIComponent(r.room)}`);
					return answer.ok && !held.some((h) => h.room === r.room) ? { ...listing(r.room, answer), ...(r.role === 'host' ? { manage: hostPage(r.room) } : {}) } : null;
				})
			)
		).filter((t) => t !== null);
		tables = [...held, ...theirs];
	}

	/**
	 * One command for a table, then the list again. @param {string} what @param {(typeof tables)[number]} table
	 * @param {() => Promise<Record<string, any>>} send @param {string} done
	 */
	async function act(what, table, send, done) {
		if (busy) return;
		busy = what + table.room;
		error = notice = '';
		const answer = await send();
		if (answer.ok) {
			await read();
			notice = done;
		} else error = answer.error;
		busy = '';
	}

	/** @param {(typeof tables)[number]} table */
	const start = (table) => act('start', table, () => call('POST', `/rooms/${encodeURIComponent(table.room)}/sittings`, { op: opId() }, table.as), `The session at ${table.name} has started.`);

	/** @param {(typeof tables)[number]} table */
	async function end(table) {
		const yes = await ask.confirm({ title: 'End session?', message: endMessage(table), yes: 'End session' });
		if (!yes) return;
		const { room, sitting, generation } = table;
		await act('end', table, () => call('PATCH', `/rooms/${encodeURIComponent(room)}/sittings/${sitting}`, { op: opId(), sitting, generation, state: 'ended' }, table.as), `The session at ${table.name} has ended.`);
	}
</script>

<Ask bind:this={ask} />
{#if tables.length || notice || error}
	<div class="your-tables">
		<Card title="Your tables" headingLevel={2}>
			{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
			{#if notice}<Notice tone="success" role="status">{notice}</Notice>{/if}
			<ul class="rows" aria-label="Your tables">
				{#each tables.slice(0, shown) as table (table.room)}
					{@const over = table.state === 'none' || table.state === 'ended'}
					<li data-table={table.room}>
						<div class="what">
							<strong>{table.name}</strong>
							<small>{STATE_WORDS[table.state] ?? table.state}{table.manage ? '' : ', you play here'}</small>
						</div>
						<!-- The table's name stands before them; each accessible name repeats it. Open loads the page anew: the Portal reads the
							 table to join when the page loads, and this is that page already. -->
						<div class="do">
							{#if over && table.manage && !table.managed}
								<Button variant="secondary" aria-label="Start a session at {table.name}" busy={busy === `start${table.room}`} {...click(() => start(table))}>Start a session</Button>
							{:else}
								<Button variant={over ? 'outline' : 'secondary'} aria-label="Open {table.name}" href="/?mode=join&session={encodeURIComponent(table.room)}" data-sveltekit-reload="">Open</Button>
							{/if}
						</div>
						{#if table.manage}
							<div class="more">
								<QuietLink href={table.manage} aria-label="Manage {table.name}">Manage</QuietLink>
								{#if !over}<QuietLink type="button" tone="danger" aria-label="End session at {table.name}" {...click(() => end(table))}>End session</QuietLink>{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
			{#if tables.length > shown}<ButtonRow><Button variant="outline" {...click(() => (shown += PAGE))}>Show more</Button></ButtonRow>{/if}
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
	/* Under the table's name: what is done less often */
	.more {
		display: flex;
		flex-wrap: wrap;
		flex-basis: 100%;
		gap: 0 var(--dc-space-lg);
	}
</style>
