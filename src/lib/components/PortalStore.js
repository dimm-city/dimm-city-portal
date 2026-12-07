import { roller, processDiceResult, selectedDiceTheme, showDiceResultToast, rolling } from './DiceStore';
import { toast } from '@zerodevx/svelte-toast';
import { io } from 'socket.io-client';
import { derived, get, writable } from 'svelte/store';

const DEFAULT_HUB_PATH = '/portal-hub';
const DEFAULT_DICE_OPTIONS = [{ label: '1d20', value: '1d20' }];
const CREDENTIALS_PREFIX = 'dc-portal:';
/** How long a stored-credentials rejoin may take before the form is shown instead. */
const REJOIN_TIMEOUT_MS = 8000;
const MAX_DICE_ROLLS = 50;
/** A roll is shown when its dice settle, or after this long if they do not. */
const ROLL_REVEAL_MS = 6000;

export let backgroundUrl = '/assets/dc-banner-yellow.png';

/**
 * The live connection to the hub. `null` until `connectPortal` has run.
 * @type {import('socket.io-client').Socket | null}
 */
export let socket = null;

/** @type {Partial<import('../types.js').PortalConfig>} */
let portalConfig = {};

/**
 * @type {import('svelte/store').Writable<null|string>}
 */
export let sessionName = writable(null);
/**
 * @type {import('svelte/store').Writable<null|string>}
 */
export let sessionId = writable(null);

export const showSessionDetails = writable(false);

/**
 * @type {import('svelte/store').Writable<null|string>}
 */
export let sessionMode = writable('create');

/** The session id from the invite link, used to prefill the form. Emptied once it is useless. */
export const invitedPortalId = writable('');

/** A message for the form: why the user is back at it. */
export const notice = writable('');

/** True while stored credentials are being tried after a page load. */
export const rejoining = writable(false);

/**
 * @type {import('svelte/store').Writable<'connected'|'offline'>}
 */
export const connectionStatus = writable('connected');

/**
 * Dice choices offered by the toolbar.
 * @type {import('svelte/store').Writable<{ label: string, value: string }[]>}
 */
export const diceOptions = writable(DEFAULT_DICE_OPTIONS);

/**
 * Recent rolls, newest first.
 * @type {import('svelte/store').Writable<any[]>}
 */
export const diceRolls = writable([]);

/**
 * @type {import('svelte/store').Writable<DC.PortalPlayer[]|any[]>}
 */
export let players = writable([]);

/**
 * @type {import('svelte/store').Writable<DC.PortalPlayer|any>}
 */
export let player = writable({ name: '', host: false });
/**
 * @type {import('svelte/store').Writable<DC.PortalPlayer|any>}
 */
export const host = writable(null);

/**
 * Players who left with a token the host has not been asked about yet: `{ name, tokenComponentId }`.
 * Only filled for the host. The editor asks, once its canvas is `canvasCurrent`, and empties it.
 * @type {import('svelte/store').Writable<{ name: string, tokenComponentId: string }[]>}
 */
export const departures = writable([]);

/** True while the editor's canvas is up to date with the hub's log; false during a catch-up. */
export const canvasCurrent = writable(false);

/**
 * The players of the current roster that `next` no longer has, and that had a token.
 * @param {any[]} next
 */
function departed(next) {
	return get(players)
		.filter((p) => p.tokenComponentId && !next.some((n) => n.id === p.id))
		.map((p) => ({ name: p.name, tokenComponentId: p.tokenComponentId }));
}

export let showPlayerList = writable(false);
export let showPlayerSettings = writable(false);
export let showSceneSettings = writable(false);

export let inSession = derived([sessionId], ($sessionId) => {
	return $sessionId != null && $sessionId.toString() > '';
});

export const isHost = derived([sessionId, player, host], ([$sessionId, $player, $host]) => {
	return $sessionId && $player?.id === $host?.id;
});

/** What the hub says the local player's next roll will be (for example "Lucid"), '' when nothing. */
export const diceNext = writable('');

/** True while one of the local player's own rolls is in progress; the dice buttons wait for it. */
export const rollBusy = writable(false);

export let diceRoller = get(roller);
/**
 * @type {import('svelte/store').Writable<import('js-draw').Editor|null>}
 */
export let editor = writable(null);

export function getPlayerToken() {
	const p = get(player);
	return {
		id: p.id,
		src: p.token?.src ?? '/assets/missing-image.png'
	};
}


// ---------------------------------------------------------------------------
// Credentials. The seat of the active session lives in memory, so a blip, a second tab or blocked
// storage cannot take it away; storage only lets a reloaded page find its seat again.

/** @type {{ sessionId: string, playerId: string, secret: string } | null} */
let seat = null;
/** The user left while disconnected; the seat is kept for the handshake until the hub is told. */
let leaving = false;
/** A create or join asked for while a leave is still waiting for the connection. */
let afterLeave = /** @type {(() => void) | null} */ (null);
/** Whose stored seat the handshake may try while no session is active. */
let wantedId = '';

/** @param {string} id */
function loadCredentials(id) {
	try {
		const value = JSON.parse(localStorage.getItem(CREDENTIALS_PREFIX + id) ?? 'null');
		if (typeof value?.playerId === 'string' && typeof value?.secret === 'string') {
			return { playerId: value.playerId, secret: value.secret };
		}
	} catch {
		// Storage unavailable or corrupt: behave as if nothing is stored.
	}
	return null;
}

/** @param {string} id @param {{ playerId: string, secret: string }} credentials */
function saveCredentials(id, credentials) {
	try {
		localStorage.setItem(CREDENTIALS_PREFIX + id, JSON.stringify(credentials));
	} catch (e) {
		console.warn('Could not store session credentials', e);
	}
}

/** @param {string | null | undefined} id */
function clearCredentials(id) {
	try {
		if (id) localStorage.removeItem(CREDENTIALS_PREFIX + id);
	} catch {
		// nothing to clear
	}
}

/** What the socket sends in its handshake. */
function currentAuth() {
	if (seat) return { ...seat };
	const stored = wantedId && !get(sessionId) ? loadCredentials(wantedId) : null;
	return stored ? { sessionId: wantedId, ...stored } : {};
}

// ---------------------------------------------------------------------------
// Connection

let rejoinTimer = /** @type {any} */ (null);
/** True when the connection dropped while in a session and has not come back yet. */
let dropped = false;

/** Show "Rejoining" instead of the form while a stored seat is being tried. */
function waitForRejoin() {
	rejoining.set(true);
	clearTimeout(rejoinTimer);
	rejoinTimer = setTimeout(() => rejoining.set(false), REJOIN_TIMEOUT_MS);
}

/**
 * Open the connection to the hub. Called by `Portal.svelte` when it mounts.
 * @param {Partial<import('../types.js').PortalConfig>} [config]
 */
export function connectPortal(config = {}) {
	if (typeof window === 'undefined') return;
	if (socket) disconnectPortal();
	portalConfig = config ?? {};
	wantedId = portalConfig.portalId ?? '';

	invitedPortalId.set(wantedId);
	if (wantedId) sessionMode.set('join');
	const options = (portalConfig.diceOptions ?? []).filter(
		(o) => o && typeof o.value === 'string' && o.value
	);
	diceOptions.set(options.length ? options : DEFAULT_DICE_OPTIONS);
	if (wantedId && loadCredentials(wantedId)) waitForRejoin();

	const socketOptions = {
		path: portalConfig.hubPath || DEFAULT_HUB_PATH,
		auth: (/** @type {(data: object) => void} */ cb) => cb(currentAuth())
	};
	const s = portalConfig.hubUrl ? io(portalConfig.hubUrl, socketOptions) : io(socketOptions);
	socket = s;

	s.on('connect', onConnect);
	s.on('connect_error', onConnectError);
	s.on('disconnect', onDisconnect);
	s.on('diceRollResult', onDiceRollResult);
	s.on('newCommand', onNewCommand);
	s.on('sessionCreated', onSessionStarted);
	s.on('sessionJoined', onSessionStarted);
	s.on('rejoinFailed', onRejoinFailed);
	s.on('playersUpdated', onPlayersUpdated);
	s.on('sessionEnded', onSessionEnded);
	s.on('error', onPortalError);
}

/** Close the connection. Called by `Portal.svelte` when it is destroyed. */
export function disconnectPortal() {
	const s = socket;
	socket = null;
	if (s) {
		s.removeAllListeners();
		s.disconnect();
	}
	clearTimeout(rejoinTimer);
	rejoining.set(false);
	connectionStatus.set('connected');
	dropped = false;
	seat = null;
	leaving = false;
	stopSync();
	resetSession();
}

function onConnect() {
	connectionStatus.set('connected');
	// In a session but nothing to rejoin with: the seat is lost.
	const id = get(sessionId);
	if (id && !seat) onRejoinFailed({ sessionId: id });
}

function onConnectError() {
	rejoining.set(false);
	connectionStatus.set('offline');
}

/** @param {string} reason */
function onDisconnect(reason) {
	console.warn('Disconnected from the hub', reason);
	if (get(sessionId)) {
		dropped = true;
		toast.push('Connection lost. Reconnecting...', { classes: ['warning'] });
	}
	// The server closed the socket on purpose: socket.io will not retry by itself.
	if (reason === 'io server disconnect') socket?.connect();
}

/** @param {{ message: string; } | undefined} [error] */
function onPortalError(error) {
	console.error('Error:', error?.message ?? 'unknown error');
	toast.push(error?.message ?? 'unknown error', { classes: ['error'] });
	// The hub answers a refused request with this: it releases that one request, nothing else.
	if (inFlight.length) releaseRequest(inFlight[0]);
}

// ---------------------------------------------------------------------------
// Session state

/** Forget everything about the current session. Local profile fields stay. */
function resetSession() {
	sessionId.set(null);
	sessionName.set(null);
	players.set([]);
	departures.set([]);
	host.set(null);
	diceRolls.set([]);
	diceNext.set('');
	clearBusy();
	showPlayerList.set(false);
	showSessionDetails.set(false);
	maxCommandBytes = Infinity;
	player.update((p) => {
		// eslint-disable-next-line no-unused-vars
		const { id, tokenComponentId, ...profile } = p ?? {};
		return { ...profile, host: false };
	});
}

/**
 * Back to the form.
 * @param {string | null | undefined} id
 * @param {string} message
 * @param {boolean} [keepInvite] - Stay in join mode with this id filled in.
 */
function returnToForm(id, message, keepInvite = false) {
	clearCredentials(id);
	seat = null;
	leaving = false;
	stopSync();
	dropped = false;
	resetSession();
	invitedPortalId.set(keepInvite && id ? id : '');
	sessionMode.set(keepInvite ? 'join' : 'create');
	notice.set(message);
}

/** @param {DC.PortalState & Record<string, any>} data */
function onSessionStarted(data) {
	if (!data || typeof data.sessionId !== 'string') return;
	clearTimeout(rejoinTimer);
	rejoining.set(false);

	if (leaving && data.rejoined) {
		// The user left while offline: the rejoin only exists so the hub can be told.
		socket?.emit('leaveSession');
		seat = null;
		leaving = false;
		const next = afterLeave;
		afterLeave = null;
		next?.();
		return;
	}
	notice.set('');
	if (data.secret && data.player?.id) {
		seat = { sessionId: data.sessionId, playerId: data.player.id, secret: data.secret };
		saveCredentials(data.sessionId, { playerId: seat.playerId, secret: seat.secret });
	}
	maxCommandBytes = Number.isFinite(data.limits?.maxCommandBytes)
		? data.limits.maxCommandBytes
		: Infinity;

	// A rejoin of the session this page is in: whoever left while the host was away is news too.
	const left = data.rejoined && data.sessionId === get(sessionId) && get(isHost) ? departed(data.players ?? []) : [];
	sessionId.set(data.sessionId);
	sessionName.set(data.name);
	host.set({ ...data.host });
	players.set([...(data.players ?? [])]);
	// Server fields are merged in; the local profile (token, characters, dice themes) survives.
	player.update((p) => ({ ...p, ...data.player }));
	const seeded = [...(data.diceRolls ?? [])]
		.slice(-MAX_DICE_ROLLS)
		.map((roll) => describeRoll(roll));
	diceRolls.set(seeded.reverse());
	diceNext.set(data.player?.diceNext ?? '');
	diceNextSeq = rollSeq;
	connectionStatus.set('connected');

	if (data.rejoined) {
		if (dropped) toast.push('You are back in the session.', {});
		dropped = false;
		// A fresh editor fetches everything itself (beginCommandSync); a live one catches up, or is
		// rebuilt from the log when a command was lost on the way.
		if (clientId && get(editor)) {
			if (resyncNeeded) {
				resyncNeeded = false;
				toast.push(
					'The connection dropped while a change was being sent, so the canvas was reloaded from the session.',
					{ classes: ['warning'] }
				);
				resyncRequests.update((n) => n + 1);
			} else catchUp(lastCommandId);
		}
	}
	// After the catch-up has begun, so the host is asked only once the canvas has caught up.
	if (left.length) departures.update((d) => [...d, ...left]);
}

/** @param {{ sessionId: string }} data */
function onRejoinFailed(data) {
	clearTimeout(rejoinTimer);
	rejoining.set(false);
	const id = data?.sessionId;
	// A saved seat that no longer works says nothing about the session itself.
	const invited = !get(sessionId) && id === wantedId;
	const next = afterLeave;
	afterLeave = null;
	if (next) {
		// The user had left and already asked for something else: the dead seat does not matter.
		returnToForm(id, '');
		next();
	} else if (invited) {
		returnToForm(id, 'Your saved seat in this portal is no longer valid. You can join again.', true);
	} else {
		returnToForm(id, 'You are no longer in that session; it may have ended. Create a new portal or join another one.');
	}
}

/** @param {DC.PlayersUpdatedData} data */
function onPlayersUpdated(data) {
	if (!data || data.sessionId !== get(sessionId)) return;
	if (data.host) host.set({ ...data.host });
	const next = [...(data.players ?? [])];
	const left = get(isHost) ? departed(next) : [];
	players.set(next);
	if (left.length) departures.update((d) => [...d, ...left]);
}

/** @param {DC.PortalSessionEndedData} data */
function onSessionEnded(data) {
	const current = get(sessionId);
	clearCredentials(data?.sessionId);
	if (!current || (data?.sessionId && data.sessionId !== current)) {
		if (leaving) {
			seat = null;
			leaving = false;
			const next = afterLeave;
			afterLeave = null;
			next?.();
		}
		return;
	}
	const message = get(isHost) ? 'The session has ended.' : 'The Dream Master ended the session.';
	returnToForm(current, message);
	toast.push(message, {});
}

/** @param {{ name: string, player: { name: string } }} sessionData */
export function handleCreateSession(sessionData) {
	notice.set('');
	if (leaving) afterLeave = () => socket?.emit('createSession', sessionData);
	else socket?.emit('createSession', sessionData);
}

/** @param {{ sessionId: string, player: { name: string } }} sessionData */
export function handleJoinSession(sessionData) {
	notice.set('');
	if (leaving) {
		afterLeave = () => handleJoinSession(sessionData);
		return;
	}
	if (loadCredentials(sessionData.sessionId)) {
		// This browser already has a seat there: take it back instead of becoming a second player.
		wantedId = sessionData.sessionId;
		waitForRejoin();
		socket?.disconnect().connect();
		return;
	}
	socket?.emit('joinSession', sessionData);
}

export function leaveSession() {
	clearCredentials(get(sessionId));
	if (socket?.connected) {
		// The hub sends nothing back to a player who leaves, so the reset is local.
		socket.emit('leaveSession');
		seat = null;
	} else if (seat) {
		leaving = true; // told to the hub as soon as the connection is back
	}
	stopSync();
	dropped = false;
	resetSession();
	invitedPortalId.set('');
	sessionMode.set('create');
}

/** Host only: end the session for everyone. The hub answers with `sessionEnded`. */
export function endSession() {
	socket?.emit('endSession');
}

/** @param {string | null} [id] */
export function getInviteUrl(id = get(sessionId)) {
	if (typeof window === 'undefined' || !id) return '';
	return `${window.location.origin}${window.location.pathname}?mode=join&session=${id}`;
}

export function copySessionUrl() {
	const sessionUrl = getInviteUrl();
	navigator.clipboard.writeText(sessionUrl).then(
		() => {
			toast.push(`Send this URL to the player(s) you would like to invite: ${sessionUrl}`, {});
		},
		() => {
			toast.push(`Failed to copy the invite link. Share it by hand: ${sessionUrl}`, {
				classes: ['error']
			});
		}
	);
}

// ---------------------------------------------------------------------------
// Command sync

/** Identifies commands this editor instance already applied locally. Empty when not syncing. */
let clientId = '';
/** Every command with an id at or below this is already reflected in the editor. */
let lastCommandId = 0;
let maxCommandBytes = Infinity;
/** True while a catch-up is under way; live commands wait in the queue. */
let fetching = false;
/** @type {DC.PortalEditorCommand[]} */
let queued = [];
/** Identifies the catch-up whose answers are still wanted. */
let run = 0;
/** @type {typeof import('js-draw').SerializableCommand | null} */
let SerializableCommand = null;

/**
 * Set when a command was sent and the connection dropped before its ack: the hub may or may not
 * have it. The next rejoin then rebuilds the canvas from the hub's log instead of guessing.
 */
let resyncNeeded = false;

/** Counts requests for the editor to rebuild itself from the hub log; `Editor.svelte` watches it. */
export const resyncRequests = writable(0);

/** Start syncing a fresh editor instance. Call right after the editor exists. */
export function beginCommandSync() {
	stopSync();
	clientId = crypto.randomUUID();
	lastCommandId = 0;
	resyncNeeded = false;
	catchUp(0);
}

function stopSync() {
	clientId = '';
	run++;
	fetching = false;
	canvasCurrent.set(false);
	queued = [];
	resyncNeeded = false;
}

/**
 * Fetch every command after `since`, page by page, and apply them.
 * @param {number} since
 */
async function catchUp(since) {
	const mine = ++run;
	fetching = true;
	canvasCurrent.set(false);
	try {
		SerializableCommand ??= (await import('js-draw')).SerializableCommand;
		for (;;) {
			// @ts-ignore emitWithAck is typed loosely
			const response = await socket.emitWithAck('commandsSince', since);
			if (mine !== run) return;
			const page = Array.isArray(response?.commands) ? response.commands : [];
			for (const command of page) {
				if (!Number.isInteger(command?.id)) continue;
				if (command.id > lastCommandId) {
					if (command.clientId !== clientId) applyCommand(command);
					lastCommandId = command.id;
				}
				since = Math.max(since, command.id);
			}
			if (!response?.hasMore || !page.length) break;
		}
	} catch {
		// The connection dropped. The rejoin starts another catch-up; the queue is kept for it.
		return;
	}
	fetching = false;
	const waiting = queued;
	queued = [];
	waiting.forEach(onNewCommand);
	canvasCurrent.set(true);
}

/** @param {DC.PortalEditorCommand} command */
function applyCommand(command) {
	const _editor = get(editor);
	if (!_editor || !SerializableCommand) return;
	try {
		SerializableCommand.deserialize(command.data, _editor).apply(_editor);
	} catch (e) {
		console.warn('Error applying command', command.id, e);
	}
}

/** A command pushed by the hub (never one of this socket's own). @param {DC.PortalEditorCommand} command */
function onNewCommand(command) {
	if (!clientId || !Number.isInteger(command?.id)) return;
	if (fetching) {
		queued.push(command);
		return;
	}
	if (command.id <= lastCommandId) return;
	if (command.clientId !== clientId) applyCommand(command);
	lastCommandId = command.id;
}

/**
 * @param {Record<string | symbol, any>} data
 * @returns {Promise<{ ok: boolean, id?: number, error?: string, lost?: boolean, tokenComponentId?: string | null }>}
 */
async function send(data) {
	const s = socket;
	if (!s) return { ok: false, error: 'Not connected to the hub.' };
	try {
		const response = await s.emitWithAck('postCommand', { data, clientId });
		// The hub's answer is passed on as it came, whatever fields it carries.
		return response && typeof response.ok === 'boolean'
			? response
			: { ok: false, error: 'The hub sent an unexpected reply.' };
	} catch {
		// socket.io fails the ack when the connection drops after the command was sent: the hub may
		// or may not have it. It is not sent again; the rejoin rebuilds the canvas from the log.
		if (clientId) resyncNeeded = true;
		return { ok: false, lost: true, error: 'The connection dropped while this change was being sent.' };
	}
}

/**
 * Send a serialized command to the hub. Always resolves, never rejects.
 * @param {Record<string | symbol, any>} data
 * @returns {Promise<{ ok: boolean, id?: number, error?: string, lost?: boolean, tokenComponentId?: string | null }>}
 */
export async function postSerializedCommand(data) {
	try {
		if (!clientId) return { ok: false, error: 'Not connected to a session.' };
		const json = JSON.stringify(data);
		if (json.length > maxCommandBytes) {
			return {
				ok: false,
				error: `That change is too large to share (${Math.ceil(json.length / 1024)} KB; the limit is ${Math.floor(maxCommandBytes / 1024)} KB).`
			};
		}
		return await send(data);
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.message : 'Could not send the change.' };
	}
}

// ---------------------------------------------------------------------------
// Dice. The hub applies any game rules; the client asks for what the player picked and renders
// what the hub reports.

/** A roll of mine can be in progress for this long at most, so the buttons can never stick. */
const ROLL_BUSY_MAX_MS = 10000;
/** My rolls requested here that the hub has not answered yet, oldest first. @type {{ timer: any }[]} */
const inFlight = [];
/** My rolls that came back from the hub and are not yet revealed, by hub-order sequence. @type {Map<number, any>} */
const showing = new Map();

function updateBusy() {
	rollBusy.set(inFlight.length + showing.size > 0);
}

/** @param {{ timer: any }} request */
function releaseRequest(request) {
	const i = inFlight.indexOf(request);
	if (i < 0) return;
	clearTimeout(request.timer);
	inFlight.splice(i, 1);
	updateBusy();
}

/** @param {number} seq */
function releaseShowing(seq) {
	if (!showing.has(seq)) return;
	clearTimeout(showing.get(seq));
	showing.delete(seq);
	updateBusy();
}

/** The session ended or changed: nothing of the old one is in progress here any more. */
function clearBusy() {
	for (const request of inFlight) clearTimeout(request.timer);
	for (const timer of showing.values()) clearTimeout(timer);
	inFlight.length = 0;
	showing.clear();
	updateBusy();
}

/**
 * Ask the hub for a roll. Nothing is queued while offline: the roll is not sent and the user is told.
 * While one of the player's own rolls is in progress nothing is sent either.
 * @param {string} expression
 * @returns {boolean} true when the request was sent, false when it was not.
 */
export function requestDiceRoll(expression = '1d20') {
	if (!get(player) || !socket) return false;
	if (!socket.connected) {
		toast.push('You are offline, so that roll was not sent.', { classes: ['warning'] });
		return false;
	}
	if (get(rollBusy)) return false;
	/** @type {{ timer: any }} */
	const request = { timer: null };
	request.timer = setTimeout(() => releaseRequest(request), ROLL_BUSY_MAX_MS);
	inFlight.push(request);
	updateBusy();
	socket.emit('requestDiceRoll', { expression, diceTheme: get(selectedDiceTheme) });
	return true;
}

let rollSeq = 0;
/** Hub order of the newest own roll that set `diceNext`. */
let diceNextSeq = 0;
let rollsShowing = 0;
/**
 * Rolls in the order the hub rolled them, each waiting for its dice: `undefined` while rolling, the
 * entry once settled, `false` when dropped. Toasts are shown from the front so they follow hub order.
 * @type {Map<number, any>}
 */
const reveals = new Map();

/**
 * Shape a hub roll for the toast and the list. A hub without a ruleset sends only the expression
 * and the result, so the dice and their total are read from the result string.
 * @param {any} roll
 */
function describeRoll(roll) {
	const [expression = '', values = ''] = String(roll?.result ?? '').split('@');
	const dice = Array.isArray(roll?.dice)
		? roll.dice
		: values.split(',').map(Number).filter((v) => Number.isFinite(v));
	return {
		key: `${roll?.playerId}:${roll?.at}:${roll?.result}`,
		seq: ++rollSeq,
		playerId: roll?.playerId,
		playerName: roll?.playerName ?? 'Someone',
		name: roll?.name ?? (roll?.expression ?? expression).replace(/\{[^}]*\}/g, ''),
		note: roll?.note ?? '',
		dice,
		kept: Number.isFinite(roll?.kept) ? roll.kept : dice.reduce((sum, v) => sum + v, 0),
		picked: roll?.picked === true,
		outcome: roll?.outcome ?? '',
		description: roll?.description ?? '',
		next: roll?.next ?? '',
		at: roll?.at
	};
}

/**
 * The line shown for a roll, for example `Ari rolled Lucid (Lucid carried over): Success (15), kept 15 of 15, 6. You do it.`
 * What the next roll will be is told only on a roll that has an outcome.
 * @param {ReturnType<typeof describeRoll>} r
 */
function rollText(r) {
	let text = `${r.playerName} rolled ${r.name}${r.note ? ` (${r.note})` : ''}: `;
	text += [r.outcome, `(${r.kept})`].filter(Boolean).join(' ');
	if (r.dice.length > 1) text += r.picked ? `, kept ${r.kept} of ${r.dice.join(', ')}` : `, from ${r.dice.join(', ')}`;
	if (r.description) text += `. ${r.description}.`;
	if (r.next && r.outcome) text += `${r.description ? ' ' : '. '}Next roll is ${r.next}.`;
	return text;
}

/** Show every settled roll at the front of the queue, so toasts follow the order the hub rolled them. */
function flushReveals() {
	for (const [seq, entry] of reveals) {
		if (entry === undefined) return;
		reveals.delete(seq);
		releaseShowing(seq);
		if (!entry) continue;
		if (get(showDiceResultToast)) toast.push(rollText(entry), {});
		if (entry.playerId === get(player)?.id && entry.seq > diceNextSeq) {
			diceNextSeq = entry.seq;
			diceNext.set(entry.next);
		}
		diceRolls.update((list) => {
			if (list.some((r) => r.key === entry.key)) return list;
			return [entry, ...list].sort((a, b) => b.seq - a.seq).slice(0, MAX_DICE_ROLLS);
		});
	}
}

/**
 * Every roll starts its dice at once and is shown when they settle, or after a few seconds if they
 * do not (or cannot), but never before the rolls the hub made earlier. A roll from a session that
 * has ended in the meantime is dropped.
 * @param {any} roll
 */
async function onDiceRollResult(roll) {
	const entry = describeRoll(roll);
	const inSessionId = get(sessionId);
	reveals.set(entry.seq, undefined);
	if (entry.playerId === get(player)?.id) {
		// One of mine (this tab's request, or another tab's): in progress until it is revealed.
		if (inFlight.length) releaseRequest(inFlight[0]);
		showing.set(entry.seq, setTimeout(() => releaseShowing(entry.seq), ROLL_BUSY_MAX_MS));
		updateBusy();
	}
	rollsShowing++;
	try {
		const animation = processDiceResult(roll.result, roll.diceTheme ? { ...roll.diceTheme } : undefined).catch((e) =>
			console.warn('3D roller failed; showing the result without it', e)
		);
		await Promise.race([animation, new Promise((resolve) => setTimeout(resolve, ROLL_REVEAL_MS))]);
	} finally {
		if (--rollsShowing === 0) rolling.set(false);
	}
	reveals.set(entry.seq, get(sessionId) === inSessionId ? entry : false);
	flushReveals();
}
