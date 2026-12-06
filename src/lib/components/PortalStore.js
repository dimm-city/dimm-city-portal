import {
	roller,
	processDiceResult,
	selectedDiceTheme,
	showDiceResultToast,
	summarizeRoll
} from './DiceStore';
import { toast } from '@zerodevx/svelte-toast';
import { io } from 'socket.io-client';
import { derived, get, writable } from 'svelte/store';

const DEFAULT_HUB_PATH = '/portal-hub';
const DEFAULT_DICE_OPTIONS = [{ label: '1d20', value: '1d20' }];
const CREDENTIALS_PREFIX = 'dc-portal:';
/** How long to wait for the hub to answer a command or a fetch before treating the outcome as unknown. */
const ACK_TIMEOUT_MS = 15000;
/** How long a stored-credentials rejoin may take before the form is shown instead. */
const REJOIN_TIMEOUT_MS = 8000;
const MAX_DICE_ROLLS = 50;
/** How many times an unconfirmed command is re-posted before the caller is told it failed. */
const MAX_COMMAND_ATTEMPTS = 3;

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
 * @type {import('svelte/store').Writable<'idle'|'connecting'|'connected'|'reconnecting'|'offline'>}
 */
export const connectionStatus = writable('idle');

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

export let showPlayerList = writable(false);
export let showPlayerSettings = writable(false);
export let showSceneSettings = writable(false);

export let inSession = derived([sessionId], ($sessionId) => {
	return $sessionId != null && $sessionId.toString() > '';
});

export const isHost = derived([sessionId, player, host], ([$sessionId, $player, $host]) => {
	return $sessionId && $player?.id === $host?.id;
});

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
// Credentials

/** @param {string} id */
function loadCredentials(id) {
	try {
		const raw = localStorage.getItem(CREDENTIALS_PREFIX + id);
		const value = raw ? JSON.parse(raw) : null;
		if (value && typeof value.playerId === 'string' && typeof value.secret === 'string') {
			return { playerId: value.playerId, secret: value.secret };
		}
	} catch {
		// Storage unavailable or corrupt: behave as if nothing is stored.
	}
	return null;
}

/**
 * @param {string} id
 * @param {{ playerId: string, secret: string }} credentials
 */
function saveCredentials(id, credentials) {
	try {
		localStorage.setItem(CREDENTIALS_PREFIX + id, JSON.stringify(credentials));
	} catch (e) {
		console.warn('Could not store session credentials', e);
	}
}

/** @param {string | null | undefined} id */
function clearCredentials(id) {
	if (!id) return;
	try {
		localStorage.removeItem(CREDENTIALS_PREFIX + id);
	} catch {
		// nothing to clear
	}
}

/** What the socket sends in its handshake: the active session's credentials, else the invited one's. */
function currentAuth() {
	const id = get(sessionId) ?? portalConfig.portalId;
	const credentials = id ? loadCredentials(id) : null;
	return credentials && id ? { sessionId: id, ...credentials } : {};
}

// ---------------------------------------------------------------------------
// Connection

let rejoinTimer = /** @type {any} */ (null);
/** True when the connection dropped while in a session and has not come back yet. */
let dropped = false;

/**
 * Open the connection to the hub. Called by `Portal.svelte` when it mounts.
 * @param {Partial<import('../types.js').PortalConfig>} [config]
 */
export function connectPortal(config = {}) {
	if (typeof window === 'undefined') return;
	if (socket) disconnectPortal();
	portalConfig = config ?? {};

	invitedPortalId.set(portalConfig.portalId ?? '');
	if (portalConfig.portalId) sessionMode.set('join');
	const options = (portalConfig.diceOptions ?? []).filter(
		(o) => o && typeof o.value === 'string' && o.value
	);
	diceOptions.set(options.length ? options : DEFAULT_DICE_OPTIONS);

	const hasStoredSeat = !!portalConfig.portalId && !!loadCredentials(portalConfig.portalId);
	rejoining.set(hasStoredSeat);
	if (hasStoredSeat) {
		rejoinTimer = setTimeout(() => rejoining.set(false), REJOIN_TIMEOUT_MS);
	}
	connectionStatus.set('connecting');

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
	s.on('newCommand', handleLiveCommand);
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
	connectionStatus.set('idle');
	dropped = false;
	stopCommandSync('The connection was closed.');
	resetSession();
}

function onConnect() {
	if (!get(sessionId)) connectionStatus.set('connected');
}

function onConnectError() {
	rejoining.set(false);
	if (get(sessionId)) connectionStatus.set('reconnecting');
	else connectionStatus.set('offline');
}

/**
 * @param {string} reason
 */
function onDisconnect(reason) {
	console.warn('Disconnected from the hub', reason);
	// Nothing in flight will be answered any more. A rejoin starts a fresh fetch.
	activeFetch = 0;
	fetching = false;
	queuedCommands = [];
	if (get(sessionId)) {
		dropped = true;
		connectionStatus.set('reconnecting');
		toast.push('Connection lost. Reconnecting...', { classes: ['warning'] });
	} else {
		connectionStatus.set('connecting');
	}
	// The server closed the socket on purpose: socket.io will not retry by itself.
	if (reason === 'io server disconnect') socket?.connect();
}

/**
 * @param {{ message: string; } | undefined} [error]
 */
function onPortalError(error) {
	console.error('Error:', error?.message ?? 'unknown error');
	toast.push(error?.message ?? 'unknown error', {
		classes: ['error']
	});
}

// ---------------------------------------------------------------------------
// Session state

/** Forget everything about the current session. Local profile fields stay. */
function resetSession() {
	sessionId.set(null);
	sessionName.set(null);
	players.set([]);
	host.set(null);
	diceRolls.set([]);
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
 */
function returnToForm(id, message) {
	clearCredentials(id);
	stopCommandSync('The session is over.');
	dropped = false;
	resetSession();
	invitedPortalId.set('');
	sessionMode.set('create');
	connectionStatus.set(socket?.connected ? 'connected' : 'connecting');
	notice.set(message);
}

/**
 * @param {DC.PortalState & Record<string, any>} data
 */
function onSessionStarted(data) {
	if (!data || typeof data.sessionId !== 'string') return;
	clearTimeout(rejoinTimer);
	rejoining.set(false);
	notice.set('');

	if (data.secret && data.player?.id) {
		saveCredentials(data.sessionId, { playerId: data.player.id, secret: data.secret });
	}
	maxCommandBytes = Number.isFinite(data.limits?.maxCommandBytes)
		? data.limits.maxCommandBytes
		: Infinity;

	sessionId.set(data.sessionId);
	sessionName.set(data.name);
	host.set({ ...data.host });
	players.set([...(data.players ?? [])]);
	// Server fields are merged in; the local profile (token, characters, dice themes) survives.
	player.update((p) => ({ ...p, ...data.player }));
	diceRolls.set(
		[...(data.diceRolls ?? [])]
			.reverse()
			.slice(0, MAX_DICE_ROLLS)
			.map((roll) => describeRoll(roll))
	);
	connectionStatus.set('connected');

	if (data.rejoined) {
		if (dropped) toast.push('You are back in the session.', {});
		dropped = false;
		// A fresh editor fetches everything itself (beginCommandSync); a live one catches up.
		if (syncActive && get(editor)) fetchCommands(lastCommandId);
	}
}

/**
 * @param {{ sessionId: string }} data
 */
function onRejoinFailed(data) {
	clearTimeout(rejoinTimer);
	rejoining.set(false);
	returnToForm(data?.sessionId, 'That session is gone. Create a new portal or join another one.');
}

/**
 * @param {DC.PlayersUpdatedData} data
 */
function onPlayersUpdated(data) {
	if (!data || data.sessionId !== get(sessionId)) return;
	if (data.host) host.set({ ...data.host });
	players.set([...(data.players ?? [])]);
}

/**
 * @param {DC.PortalSessionEndedData} data
 */
function onSessionEnded(data) {
	const current = get(sessionId);
	clearCredentials(data?.sessionId);
	if (!current || (data?.sessionId && data.sessionId !== current)) return;
	const wasHost = get(isHost);
	returnToForm(
		current,
		wasHost ? 'The session has ended.' : 'The Dream Master ended the session.'
	);
	toast.push(get(notice), {});
}

/**
 * @param {{ name: string, player: { name: string } }} sessionData
 */
export function handleCreateSession(sessionData) {
	notice.set('');
	socket?.emit('createSession', sessionData);
}

/**
 * @param {{ sessionId: string, player: { name: string } }} sessionData
 */
export function handleJoinSession(sessionData) {
	notice.set('');
	socket?.emit('joinSession', sessionData);
}

export function leaveSession() {
	console.log('Leaving session');
	const id = get(sessionId);
	// The hub sends nothing back to a player who leaves, so the reset is local.
	socket?.emit('leaveSession');
	clearCredentials(id);
	stopCommandSync('You left the session.');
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

/** True between `beginCommandSync` and the end of the session. */
let syncActive = false;
/** Identifies commands this editor instance already applied locally. */
let clientId = '';
/** Every command with an id at or below this is already reflected in the editor. */
let lastCommandId = 0;
let maxCommandBytes = Infinity;

/** True while a `commandsSince` fetch is in flight; live commands wait in the queue. */
let fetching = false;
/** @type {DC.PortalEditorCommand[]} */
let queuedCommands = [];
/** Identifies the fetch whose answer is still wanted; older answers are ignored. */
let activeFetch = 0;
let fetchCounter = 0;
let startTimer = /** @type {any} */ (null);
/** @type {typeof import('js-draw').SerializableCommand | null} */
let SerializableCommand = null;

/**
 * @typedef {Object} PendingCommand
 * @property {Record<string | symbol, any>} data
 * @property {string} json
 * @property {string} clientId
 * @property {number} attempts
 * @property {number} unknownSince - Fetch counter value when the outcome became unknown; 0 when known.
 * @property {boolean} settled
 * @property {(result: { ok: boolean, id?: number, error?: string }) => void} resolve
 */

/** Commands posted but not answered yet. @type {Set<PendingCommand>} */
const pendingCommands = new Set();
/** Ids the hub acknowledged for this clientId. @type {Set<number>} */
let ackedIds = new Set();

function randomClientId() {
	if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
	return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Start syncing a fresh editor instance. Call once, right after the editor exists.
 */
export function beginCommandSync() {
	stopCommandSync('The editor was reset.');
	syncActive = true;
	clientId = randomClientId();
	lastCommandId = 0;
	ackedIds = new Set();
	// Anything the hub sends while we wait for the editor is covered by the fetch below.
	fetching = true;
	queuedCommands = [];

	const myClientId = clientId;
	let unsubscribe = () => {};
	let started = false;
	const start = (/** @type {any} */ e) => {
		if (started || !e || clientId !== myClientId || !syncActive) return;
		started = true;
		queueMicrotask(() => unsubscribe());
		// js-draw needs a browser, so it is loaded here rather than when this module is imported.
		import('js-draw').then((m) => {
			if (clientId !== myClientId || !syncActive) return;
			SerializableCommand = m.SerializableCommand;
			fetchCommands(0);
		});
	};
	unsubscribe = editor.subscribe(start);
}

/**
 * @param {string} reason - Given to callers still waiting on a posted command.
 */
function stopCommandSync(reason) {
	syncActive = false;
	fetching = false;
	activeFetch = 0;
	queuedCommands = [];
	clearTimeout(startTimer);
	for (const entry of [...pendingCommands]) settle(entry, { ok: false, error: reason });
}

/**
 * @param {PendingCommand} entry
 * @param {{ ok: boolean, id?: number, error?: string }} result
 */
function settle(entry, result) {
	if (entry.settled) return;
	entry.settled = true;
	pendingCommands.delete(entry);
	if (result.ok && Number.isInteger(result.id) && entry.clientId === clientId) {
		ackedIds.add(/** @type {number} */ (result.id));
	}
	entry.resolve(result);
}

/**
 * Send a serialized command to the hub. Always resolves, never rejects.
 * @param {Record<string | symbol, any>} data
 * @returns {Promise<{ ok: boolean, id?: number, error?: string }>}
 */
export function postSerializedCommand(data) {
	return new Promise((resolve) => {
		try {
			if (!socket || !syncActive || !clientId) {
				return resolve({ ok: false, error: 'Not connected to a session.' });
			}
			const json = JSON.stringify(data);
			if (json.length > maxCommandBytes) {
				return resolve({
					ok: false,
					error: `That change is too large to share (${Math.ceil(json.length / 1024)} KB; the limit is ${Math.floor(maxCommandBytes / 1024)} KB).`
				});
			}
			/** @type {PendingCommand} */
			const entry = {
				data,
				json,
				clientId,
				attempts: 0,
				unknownSince: 0,
				settled: false,
				resolve
			};
			pendingCommands.add(entry);
			sendCommand(entry);
		} catch (e) {
			resolve({ ok: false, error: e instanceof Error ? e.message : 'Could not send the change.' });
		}
	});
}

/** @param {PendingCommand} entry */
function sendCommand(entry) {
	const s = socket;
	if (!s) return settle(entry, { ok: false, error: 'Not connected to the hub.' });
	entry.attempts++;
	entry.unknownSince = 0;
	s.timeout(ACK_TIMEOUT_MS).emit(
		'postCommand',
		{ data: entry.data, clientId: entry.clientId },
		(/** @type {Error | null} */ err, /** @type {any} */ response) => {
			if (entry.settled) return;
			if (err) {
				// The hub may or may not have the command. Find out from the log, never guess.
				entry.unknownSince = fetchCounter + 1;
				if (s.connected && syncActive) fetchCommands(lastCommandId);
				return;
			}
			if (response && typeof response.ok === 'boolean') settle(entry, response);
			else settle(entry, { ok: false, error: 'The hub sent an unexpected reply.' });
		}
	);
}

/**
 * Ask the hub for commands after `since`, then apply them.
 * @param {number} since
 */
function fetchCommands(since) {
	const s = socket;
	if (!s || !syncActive) return;
	const mine = ++fetchCounter;
	activeFetch = mine;
	fetching = true;
	s.timeout(ACK_TIMEOUT_MS).emit(
		'commandsSince',
		since,
		(/** @type {Error | null} */ err, /** @type {any} */ response) => {
			if (activeFetch !== mine) return; // superseded, or the connection dropped meanwhile
			if (err || !response || !Array.isArray(response.commands)) {
				fetching = false;
				queuedCommands = [];
				// A drop is handled by the rejoin; a slow hub gets another try.
				if (s.connected) startTimer = setTimeout(() => fetchCommands(lastCommandId), 2000);
				return;
			}
			processBatch(response.commands, mine);
		}
	);
}

/**
 * One rule for every fetched batch: in order, skip our own, apply the rest, advance the watermark.
 * @param {DC.PortalEditorCommand[]} commands
 * @param {number} fetchNumber
 */
function processBatch(commands, fetchNumber) {
	for (const command of commands) {
		if (!command || !Number.isInteger(command.id) || command.id <= lastCommandId) continue;
		if (command.clientId !== clientId) applyCommand(command);
		lastCommandId = command.id;
	}
	fetching = false;

	reconcilePending(commands, fetchNumber);

	const queued = queuedCommands;
	queuedCommands = [];
	queued.forEach(handleLiveCommand);
}

/**
 * Commands whose ack never arrived: they are either in the log (done) or lost (post again).
 * Only a fetch issued after the outcome became unknown can tell.
 * @param {DC.PortalEditorCommand[]} commands
 * @param {number} fetchNumber
 */
function reconcilePending(commands, fetchNumber) {
	const claimed = new Set();
	const resend = [];
	let stillUnknown = false;
	for (const entry of pendingCommands) {
		if (!entry.unknownSince) continue;
		if (entry.unknownSince > fetchNumber) {
			stillUnknown = true;
			continue;
		}
		const match = commands.find(
			(c) =>
				c.clientId === entry.clientId &&
				!claimed.has(c.id) &&
				!ackedIds.has(c.id) &&
				JSON.stringify(c.data) === entry.json
		);
		if (match) {
			claimed.add(match.id);
			settle(entry, { ok: true, id: match.id });
		} else if (entry.attempts >= MAX_COMMAND_ATTEMPTS) {
			settle(entry, { ok: false, error: 'The hub did not confirm this change.' });
		} else {
			resend.push(entry);
		}
	}
	resend.forEach(sendCommand);
	if (stillUnknown && socket?.connected) fetchCommands(lastCommandId);
}

/**
 * @param {DC.PortalEditorCommand} command
 */
function applyCommand(command) {
	const _editor = get(editor);
	if (!_editor || !SerializableCommand) {
		console.error('No editor found');
		return;
	}
	try {
		SerializableCommand.deserialize(command.data, _editor).apply(_editor);
	} catch (e) {
		console.warn('Error applying command', command.id, e);
	}
}

/**
 * A command pushed by the hub (never one of this socket's own).
 * @param {DC.PortalEditorCommand} command
 */
function handleLiveCommand(command) {
	if (!syncActive || !command || !Number.isInteger(command.id)) return;
	if (fetching) {
		queuedCommands.push(command);
		return;
	}
	if (command.id <= lastCommandId) return;
	if (command.clientId !== clientId) applyCommand(command);
	lastCommandId = command.id;
}

// ---------------------------------------------------------------------------
// Dice

/**
 * @param {string} expression
 */
export function requestDiceRoll(expression = '1d20') {
	const _player = get(player);
	if (!_player || !socket) return;
	socket.emit('requestDiceRoll', {
		expression,
		diceTheme: get(selectedDiceTheme)
	});
}

/**
 * Shape a hub roll for the list under the dice control.
 * @param {any} roll
 * @param {{ number?: number, outcome?: string }} [known] - Values worked out by the 3D roller.
 */
function describeRoll(roll, known) {
	const summary = summarizeRoll(roll?.result);
	return {
		key: `${roll?.playerId}:${roll?.at}:${roll?.result}`,
		playerId: roll?.playerId,
		playerName: roll?.playerName ?? 'Someone',
		expression: roll?.expression ?? summary.expression,
		values: summary.values,
		number: known?.number ?? summary.number,
		outcome: known?.outcome ?? summary.outcome,
		at: roll?.at
	};
}

let rollQueue = Promise.resolve();

/**
 * Rolls are shown one after another so the 3D dice never overlap.
 * @param {any} roll
 */
function onDiceRollResult(roll) {
	rollQueue = rollQueue.then(() => showRoll(roll)).catch((e) => console.error('Roll failed', e));
}

/**
 * @param {any} roll
 */
async function showRoll(roll) {
	/** @type {{ number?: number, outcome?: string }} */
	let known = {};
	try {
		const theme = roll.diceTheme ? { ...roll.diceTheme } : undefined;
		const animated = await Promise.race([
			processDiceResult(roll.result, theme),
			new Promise((_, reject) => setTimeout(() => reject(new Error('Dice roller timed out')), 15000))
		]);
		if (animated) known = { number: animated.resultNumber, outcome: animated.outcome };
	} catch (e) {
		// No 3D dice (not mounted, or it failed): the toast and the list still matter.
		console.warn('3D roller failed; showing the result without it', e);
	}

	const entry = describeRoll(roll, known);
	if (get(showDiceResultToast)) {
		const text = [entry.outcome, `(${entry.number})`].filter(Boolean).join(' ');
		toast.push(`${entry.playerName} rolled ${entry.expression}: ${text}`, {});
	}
	diceRolls.update((list) => {
		if (list.some((r) => r.key === entry.key)) return list;
		return [entry, ...list].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, MAX_DICE_ROLLS);
	});
}
