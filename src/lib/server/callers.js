/**
 * Access policy for the Portal. Identity is established by the caller; permissions depend on
 * the operation and the caller's relationship to its table or resource.
 */

/** @typedef {{ kind: 'none' } | { kind: 'operator' } | { kind: 'site', site: string } | { kind: 'seat', room: string, seat: string, incarnation: number, host: boolean, person: string|null } | { kind: 'person', person: string }} Caller */

export const NO_CALLER = /** @type {Caller} */ ({ kind: 'none' });
/** What a room, a seat and an id of one's own may look like: they are in addresses, file names and tickets. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** @typedef {'public'|'signed-in'|'invite'|'disabled'} TableCreation */

/**
 * The browser's effective permission to create a table. Both the front page and the socket ask here.
 * A site's API permissions are scoped by table ownership in authorize().
 * @param {TableCreation} policy
 * @param {{ operator?: boolean, person?: boolean, creator?: boolean, siteUser?: { canCreate: boolean }|null, guestAllowed?: boolean }} access
 */
export function tableCreationRefusal(policy, { operator, person, creator, siteUser, guestAllowed = true }) {
	if (operator) return null;
	if (policy === 'disabled') return 'You can’t create a table here.';
	if (policy === 'invite') return creator ? null : 'Ask the Portal administrator for an invitation to host.';
	if (policy === 'signed-in' && !person && !siteUser) return 'Sign in to create a table.';
	if (siteUser ? !siteUser.canCreate : !person && !guestAllowed) return 'You are not allowed to create a table.';
	return null;
}

/** Which roles may run each command. A seat is `host` or `player`. `values.correct` is decided by ownership, below. */
const COMMAND_ROLES = /** @type {Record<string, string[]>} */ ({
	'rooms.list': ['operator', 'site', 'person'],
	// A host changes the name and the rule set of a table opened in the browser (`updateRoom`).
	'rooms.put': ['operator', 'site', 'host'],
	'rooms.get': ['operator', 'site', 'host', 'player'],
	'events.read': ['operator', 'site', 'host', 'player'],
	'rooms.delete': ['operator', 'site'],
	'rooms.close': ['operator', 'site'],
	'rooms.export': ['operator', 'site'],
	'rooms.import': ['operator', 'site'],
	'records.header': ['operator', 'site'],
	'records.operations': ['operator', 'site'],
	'sittings.ack': ['operator', 'site'],
	// A player puts the picture of their own token: a token is a file like any picture (docs/spec.md, "Pictures").
	'files.put': ['operator', 'site', 'host', 'player'],
	'files.delete': ['operator', 'site', 'host'],
	'files.get': ['operator', 'site', 'host', 'player'],
	'sittings.start': ['operator', 'site', 'host'],
	'sittings.change': ['operator', 'site', 'host'],
	'seats.put': ['operator', 'site', 'host'],
	'seats.delete': ['operator', 'site', 'host'],
	'seats.invite': ['operator', 'site', 'host'],
	// A browser's table: its host locks it, and lets back in a person they removed (`decideDoor`).
	'seats.readmit': ['host'],
	'rooms.lock': ['host'],
	'board.fog': ['host'],
	'board.load-scene': ['host'],
	'board.snapshot': ['host'],
	'scenes.manage': ['host'],
	'turns.set': ['host'],
	'items.put': ['operator', 'site', 'host'],
	'items.audience': ['operator', 'site', 'host'],
	'items.update': ['operator', 'site', 'host'],
	'items.delete': ['operator', 'site', 'host'],
	'gifts.put': ['operator', 'site'],
	'gifts.give': ['operator', 'site', 'host'],
	// The people of a table opened in the browser write its characters: a player their own, the host anyone's (`decideTargets`).
	'targets.put': ['operator', 'site', 'host', 'player'],
	'targets.delete': ['operator', 'site', 'host', 'player'],
	'targets.audience': ['operator', 'site'],
	'sites.create': ['operator'],
	'sites.list': ['operator'],
	'sites.revoke': ['operator'],
	// A signed-in person (accounts on a standalone Portal, docs/accounts.md) acts for themselves; the providers are the operator's.
	'account.get': ['person'],
	'account.rename': ['person'],
	'account.signout': ['person'],
	'account.claim': ['person'],
	'creators.list': ['operator'],
	'creators.create': ['operator'],
	'creators.revoke': ['operator'],
	'sharing.manage': ['operator'],
	'providers.list': ['operator'],
	'providers.put': ['operator'],
	'providers.delete': ['operator']
});

/** Every command the gate knows. */
export const COMMANDS = Object.keys(COMMAND_ROLES).concat(['values.correct', 'actions.use', 'chat.delete']);

/** What a refusal says when a host or the operator tries to start a sitting at a table a site runs. */
export const SITE_STARTS = 'This table\u2019s sittings are started by the site that runs it.';

/** What a refusal says when a host or the operator tries to resume a sitting at a table a site runs. */
export const SITE_RESUMES = 'This table\u2019s sittings are resumed by the site that runs it.';

/** What a refusal says where the browser's screens show it. */
const WHY = /** @type {Record<string, string>} */ ({
	items: 'Only the host can change items.',
	sittings: 'Only the host can pause or resume the table.',
	'board.fog': 'Only the host can change the fog.',
	'board.load-scene': 'Only the host loads a scene.',
	'board.snapshot': 'Only the host can send a snapshot.',
	'scenes.manage': 'Only the host can change the scenes.',
	'turns.set': 'Only the host can change the turn order.'
});

/**
 * @param {Caller} caller
 * @param {string} command
 * @param {{ room?: { id: string, owner: string|null, host?: string|null, bound?: string[] }|null, target?: { owner: boolean, canSee: boolean, mayCorrect?: boolean }|null, message?: Pick<import('./types.js').ChatMessage, 'note'|'playerId'>, who?: string[], state?: unknown }} [about]
 *   `room`: for a command about one room, the room (null: there is none; `host` the person the host seat is bound to and `bound` the people the other seats are bound to, on a table no site runs). `target`: for `values.correct` and `actions.use`, the
 *   participation (null: there is none), whether the caller owns it and whether it may see it, and `mayCorrect`, whether it may set its values. `who`: for `actions.use`, the
 *   roles the rule set gives the action (`owner`, `host`); undefined when it names none, which the command refuses itself. `state`: for
 *   `sittings.change`, the state asked for.
 * @returns {{ status: number, error: string }|null} null when allowed, else the refusal: 401 no credential,
 *   403 not allowed, 404 unknown or not visible (the same answer for both)
 */
export function authorize(caller, command, about = {}) {
	if (caller.kind === 'none') return { status: 401, error: 'A credential is required.' };
	const { room, target, who } = about;
	// A person is the host of the table whose host seat is bound to them, the player of one with a seat bound to them, and nothing at any other.
	// A table a site runs is never theirs. With no table in question they are just a person.
	const personRole = caller.kind === 'person' && room ? (room.owner !== null ? null : room.host === caller.person ? 'host' : room.bound?.includes(caller.person) ? 'player' : null) : null;
	const role = caller.kind === 'seat' ? (caller.host ? 'host' : 'player') : caller.kind === 'person' && room ? (personRole ?? 'none') : caller.kind;
	if (room !== undefined) {
		const visible = room !== null && (caller.kind === 'operator' || (caller.kind === 'site' && room.owner === caller.site) || (caller.kind === 'seat' && caller.room === room.id) || personRole !== null);
		if (!visible) return { status: 404, error: 'No such table.' };
	}
	if (command === 'values.correct') {
		if (caller.kind !== 'seat') return { status: 403, error: 'Only the participation\u2019s owner at the table may correct its values.' };
		if (!target || !target.canSee) return { status: 404, error: 'No such participation.' };
		return target.mayCorrect ? null : { status: 403, error: 'Only the participation\u2019s owner may correct its values.' };
	}
	if (command === 'actions.use') {
		if (caller.kind !== 'seat') return { status: 403, error: 'Only a seat at the table acts for a participation.' };
		if (!target || !target.canSee) return { status: 404, error: 'No such participation.' };
		return who === undefined || (who.includes('owner') && target.owner) || (who.includes('host') && caller.host) ? null : { status: 403, error: 'The rule set does not let this seat take that action.' };
	}
	if (command === 'chat.delete') {
		const message = about.message;
		return caller.kind === 'seat' && message && !message.note && (caller.host || message.playerId === caller.seat)
			? null : { status: 403, error: 'Only the host or its writer may delete a message.' };
	}
	// A site that manages a table stores the ended sitting's export and commits its digest before the next Start, so on a table a
	// site opened the site starts the sittings, and nobody else (docs/contract-design.md, section 5a).
	if (command === 'sittings.start' && room && room.owner !== null && caller.kind !== 'site') return { status: 403, error: SITE_STARTS };
	// And the site resumes them, nobody else (the same section): Pause and End stay with the host and the operator.
	if (command === 'sittings.change' && about.state === 'active' && room && room.owner !== null && caller.kind !== 'site') return { status: 403, error: SITE_RESUMES };
	return COMMAND_ROLES[command]?.includes(role) ? null : { status: 403, error: WHY[command] ?? WHY[command.split('.')[0]] ?? 'That is not allowed for this caller.' };
}

/**
 * Whether a caller holds a participation: its seat and that seat's incarnation, and where the site named a person,
 * that person (the ticket must name them).
 * @param {Caller} caller
 * @param {{ seat: string, incarnation: number, person: string|null }} target
 */
export const owns = (caller, target) =>
	caller.kind === 'seat' && caller.seat === target.seat && caller.incarnation === target.incarnation && (target.person === null || caller.person === target.person);
