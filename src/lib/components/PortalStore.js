import { processDiceResult, selectedDiceTheme, rolling } from './DiceStore';
import { tellJoined, tellNews, toast, toasts } from './toast.js';
import { randomId } from '../id.js';
import { setAssetsBase } from './assets.js';
import { io } from 'socket.io-client';
import { itemParts, nameOf } from './participationView.js';
import { createOutbox } from './commandOutbox.js';
import { inWords } from './refusals.js';
import { rollParts } from './rolls.js';
import { MAX_PICTURE_BYTES, canvasEncoder, fitPicture } from './pictureFit.js';
import { fileDigest } from '../fileLimits.js';
import { derived, get, writable } from 'svelte/store';

const DEFAULT_HUB_PATH = '/portal-hub';
/** A table with no rule set and no configured dice: the common dice, one of each (the dice menu sets how many). */
export const PLAIN_DICE = [4, 6, 8, 10, 12, 20, 100].map((sides) => ({ label: `1d${sides}`, value: `1d${sides}` }));
const DEFAULT_DICE_OPTIONS = PLAIN_DICE;
const CREDENTIALS_PREFIX = 'dc-portal:';
const SCENE_PREFIX = 'dc-portal-scene:';
/** How long a stored-credentials rejoin may take before the form is shown instead. */
const REJOIN_TIMEOUT_MS = 8000;
/** How long a request to the hub waits for its answer before it is told the hub did not answer. */
const ANSWER_MS = 30000;
/** What a person is told of a change the hub did not answer, and of one it refused without a word. */
const NO_ANSWER = 'No answer from the Portal. Check whether your change is there before you try again.';
const NOT_DONE = 'That didn’t work. Try again.';
const MAX_DICE_ROLLS = 50;
const MAX_CHAT_MESSAGES = 100;
/** A roll is shown when its dice settle, or after this long if they do not. */
const ROLL_REVEAL_MS = 6000;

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


/**
 * @type {import('svelte/store').Writable<null|string>}
 */
export let sessionMode = writable('create');

/** The session id from the invite link, used to prefill the form. Emptied once it is useless. */
export const invitedPortalId = writable('');

/** The origin invite links carry where it is not this page's own (a host at home plays on localhost, their friends do not); '' for this page's. Set by the page. */
export const inviteOrigin = writable('');

/** What to do in place of copying an invite link while no link would reach anyone; null when links work. Set by the page. @type {import('svelte/store').Writable<(() => void)|null>} */
export const inviteBlocked = writable(/** @type {(() => void)|null} */ (null));

/** The name of the table an invite link names, as the hub told it before joining (`tableName`): the id it is for, and the name. */
export const invitedTable = writable({ id: '', name: '', paused: false, locked: false });

/** A message for whoever is back at the form: why they are; `bad`, where something failed or was taken away from them. */
export const notice = writable({ text: '', bad: false });
/** Clears it, or says one. @param {string} [text] @param {boolean} [bad] */
const tellForm = (text = '', bad = false) => notice.set({ text, bad });

/** Whether the page round the form says what there is to say (FormNotice.svelte) at its own top. Set by the page. */
export const noticeOnPage = writable(false);
/** Whether the page round the form lists tables to go back to: opening the last one is then its one filled button, and the form's own an outline. Set by the page. */
export const tablesOnPage = writable(false);

/** The hub's last error while the form is in join mode, shown at the Table ID field, or above an invited person's form; '' when there is none. Cleared by a new join, an edit of the id and a switch of mode. */
export const joinRefusal = writable('');

/** The hub's refusal of the name typed in the form ('' when there is none), shown at the name field. Cleared by a new join and an edit of the name. */
export const nameRefusal = writable('');

/** True while stored credentials are being tried after a page load. */
export const rejoining = writable(false);

/** True from a Create or a Join until the hub answers it, or the connection goes: the form sends no second one meanwhile. */
export const entering = writable(false);

/**
 * `offline`: the hub cannot be reached and the connection is retried. `refused`: the hub answered
 * and said no (an origin or a sign-in it does not accept); it is not retried.
 * @type {import('svelte/store').Writable<'connected'|'offline'|'refused'>}
 */
export const connectionStatus = writable('connected');

/** The hub's short message when it refused the connection (see `connectionStatus`). */
export const refusal = writable('');

/** True when the embedding site signs users in (`config.auth`): the form does not ask for a name. */
export const signedIn = writable(false);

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
 * The session's chat, oldest first. The join payload fills it and `chatMessage` appends to it.
 * @type {import('svelte/store').Writable<{ id: number, playerId: string, playerName: string, text: string, at: number }[]>}
 */
export const chatMessages = writable([]);

/**
 * The items this seat may see, as the hub sends them: the join payload fills it, `itemChanged` and `itemRemoved` change it.
 * @type {import('svelte/store').Writable<{ id: string, type: string, data: any, version?: number, audience?: any, audiences?: string[] }[]>}
 */
export const items = writable([]);

/**
 * The participations this seat may see, as the hub sends them: the join payload fills it, `targetChanged` and `targetRemoved`
 * change it. A seat outside a participation's audience has its id and basics only; its owner's has `mine`.
 * @type {import('svelte/store').Writable<{ id: string, basics: Record<string, any>, state?: string, values?: Record<string, number>, rev?: number, sheet?: any, mine?: boolean, shown?: boolean }[]>}
 */
export const targets = writable([]);

/**
 * The sitting's prepared gifts, for the host alone: the join payload fills it, `giftsChanged` sets it.
 * @type {import('svelte/store').Writable<{ id: string, name: string, data: any }[]>}
 */
export const gifts = writable([]);

/** The turn order the host keeps; null for none. @type {import('svelte/store').Writable<import('./turns.js').Turns | null>} */
export const turns = writable(null);

/**
 * The table's rule set as the hub sends it (null: the table has none): its name and version, the `views` the panels draw
 * and `who` may take each action.
 * @type {import('svelte/store').Writable<{ name: string, version: string, views: Record<string, any>, who: Record<string, string[]> }|null>}
 */
export const ruleSet = writable(null);

/** The panel open beside the board, one at a time; '' when none is. @type {import('svelte/store').Writable<'' | 'items' | 'characters' | 'chat' | 'players'>} */
export const panel = writable('');
/** The dice are out: a small tray on the board, whatever panel is open beside it. */
export const diceOpen = writable(false);
/** How high the dice tray stands on the board, in pixels; 0 while it is put away. */
export const diceTray = writable(0);

/** The scene this page shows: the one on the table, or for the host one they prepare. */
export const sceneId = writable('');
/** The scene on the table. */
export const tableScene = writable('');
/** Host only: the players' tokens on a scene that is not on the table, by element id. @type {import('svelte/store').Writable<string[]>} */
export const asideTokens = writable([]);
/** Host only: this page shows a scene that is not on the table, and that no player sees. */
export const preparing = derived([sceneId, tableScene], ([shown, table]) => shown !== table);
/**
 * The table's scenes in the order they were made, for the host alone.
 * @type {import('svelte/store').Writable<{ id: string, name: string }[]>}
 */
export const scenes = writable([]);
/** Whether the table's sitting is paused, as the hub last said: every seat's table shows it. */
export const sittingPaused = writable(false);
/** Whether the table's sitting has ended, as the hub last said: every seat's table shows it until a new sitting starts. */
export const sittingEnded = writable(false);
/** Whether play stands still (the sitting is paused or has ended): the hub takes no drawing, message, roll or change until it goes on. */
export const playStopped = derived([sittingPaused, sittingEnded], ([paused, ended]) => paused || ended);
/** Whether this table was opened over the API (by a site or the operator: the session state's `apiTable`): its End keeps the table, where a table opened in the browser is deleted. */
export const apiTable = writable(false);

/** Whether a site runs this table (the session state's `managed`): the site starts its sessions, its host does not. */
export const managed = writable(false);

/** Whether the host has locked this table (a browser's): nobody new joins by its link. Every seat is told. */
export const tableLocked = writable(false);
/**
 * The people the host removed from this table (a browser's), each by the seat they held: only the host is sent them.
 * @type {import('svelte/store').Writable<{ seat: string, name: string }[]>}
 */
export const removedPeople = writable([]);

/** How many messages, rolls and changes of a sheet others made while the chat was closed. */
export const chatUnread = writable(0);
/** A player's handouts that are new to them, by id, until they have looked at them. @type {import('svelte/store').Writable<string[]>} */
export const itemsNew = writable([]);

/** What a screen reader is told when a message from another player came in while the panel is closed. */
export const chatAnnouncement = writable('');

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
 * The one place that says "this board has no table": a board edited on its own (`startBoard`) has no hub and no seats, and holds its pictures
 * here until the scene is saved. Everything that would talk to the hub asks `own()` and does without it: `putPicture`, `readPicture`,
 * `beginCommandSync`, `postSerializedCommand` and `changeFog`. A later feature that talks to the hub from the board must do the same.
 * @type {import('svelte/store').Writable<{ files: Map<string, Blob>, board: Record<string, any> | null } | null>}
 */
const aloneBoard = writable(null);
const own = () => get(aloneBoard);
/** Whether the page holds a board on its own. */
export const alone = derived(aloneBoard, (held) => held !== null);
const ALONE = 'board';
/** This store is the page's one: a table or a board on its own, never both. */
export const ONE_AT_A_TIME = 'A page holds one table or one board editor, and one is already open on this page.';
/**
 * Open the editor for one board on its own. The caller ends it with `endBoard`. Throws when this page already holds a table or a board.
 * @param {Record<string, any> | null} board - a scene entry's `board` as a room export holds it
 * @param {{ id: string, type: string, data: string }[]} files - the room export's `files` entries (base64 `data`): the pictures the board names
 */
export function startBoard(board = null, files = []) {
	if (socket || own()) throw new Error(ONE_AT_A_TIME);
	aloneBoard.set({ board, files: new Map(files.map((f) => [f.id, new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], { type: f.type })])) });
	player.set({ id: ALONE, name: '', host: true });
	host.set({ id: ALONE });
	sceneId.set('1');
	tableScene.set('1');
	scenes.set([{ id: '1', name: '', notes: '' }]);
	fog.set([]);
	sessionId.set(ALONE);
}
/** Let the board go: its pictures' addresses, and every store it set. */
export function endBoard() {
	forgetPictures();
	aloneBoard.set(null);
	sessionId.set('');
	player.set({ name: '', host: false });
	host.set(null);
	sceneId.set('');
	tableScene.set('');
	scenes.set([]);
	fog.set([]);
}

/** What the editor does before somebody else's command changes its canvas. @type {((data: Record<string, any>) => void) | null} */
let beforeOthers = null;
/** @param {(data: Record<string, any>) => void} handler @returns {() => void} Takes it back. */
export function setBeforeOthers(handler) {
	beforeOthers = handler;
	return () => {
		if (beforeOthers === handler) beforeOthers = null;
	};
}

/**
 * True while the editor's canvas is up to date with the hub's log; false during a catch-up, and
 * while a snapshot is loading and the catch-up after it.
 */
export const canvasCurrent = writable(false);

/** Goes up with each change somebody else made to the board, once it is on this canvas: js-draw tells only of this page's own. */
export const othersChanges = writable(0);

/** Host only: the hub wants a snapshot of the canvas, to drop the commands it covers. */
export const snapshotWanted = writable(false);
/** The hub asks this player seat to place its token on the scene the host loaded (M16): the editor places it and lets this go. */
export const tokenWanted = writable(false);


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

/**
 * @type {import('svelte/store').Writable<import('js-draw').Editor|null>}
 */
export let editor = writable(null);


// ---------------------------------------------------------------------------
// Credentials. The seat of the active session lives in memory, so a blip, a second tab or blocked
// storage cannot take it away; storage only lets a reloaded page find its seat again.

/** @type {{ sessionId: string, playerId: string, secret: string } | null} */
let seat = null;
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
	keepScene(id ?? '', '');
}

/** Keep which scene the host is preparing at a table, so that a page opened again goes on with it; '' for none. @param {string} id @param {string} scene */
function keepScene(id, scene) {
	try {
		if (scene) localStorage.setItem(SCENE_PREFIX + id, scene);
		else localStorage.removeItem(SCENE_PREFIX + id);
	} catch {
		// Storage unavailable: the page opens at the table's scene.
	}
}
/** @param {string} id */
function keptScene(id) {
	try {
		return localStorage.getItem(SCENE_PREFIX + id);
	} catch {
		return null;
	}
}

/**
 * Keep the seat an invite link names (`#seat=<id>&secret=<secret>` after the table's address) where a rejoin finds it, so the
 * link takes its holder to their seat.
 * @param {string} id - the table
 * @param {string} fragment - the address's fragment, without the `#`
 */
export function acceptInvite(id, fragment) {
	const named = new URLSearchParams(fragment);
	const playerId = named.get('seat');
	const secret = named.get('secret');
	if (id && playerId && secret) saveCredentials(id, { playerId, secret });
}

/**
 * The host's own page for this table, signed in by the host's seat (`<page>#<seat>:<secret>`), where the page's site serves it:
 * `hostPage` in the config gives the page's address for a table (the standalone app passes one). Null for anyone else, and on a
 * site that does not.
 * @returns {string | null}
 */
export function hostPageLink() {
	if (typeof portalConfig.hostPage !== 'function' || !seat || !get(isHost)) return null;
	return `${portalConfig.hostPage(seat.sessionId)}#${encodeURIComponent(seat.playerId)}:${encodeURIComponent(seat.secret)}`;
}

/**
 * The seats this browser keeps, by table: `[{ room, playerId, secret }]`. "Your tables" asks the API about each.
 * @returns {{ room: string, playerId: string, secret: string }[]}
 */
export function heldSeats() {
	const held = [];
	try {
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);
			if (!key?.startsWith(CREDENTIALS_PREFIX)) continue;
			const room = key.slice(CREDENTIALS_PREFIX.length);
			const credentials = loadCredentials(room);
			if (credentials) held.push({ room, ...credentials });
		}
	} catch {
		// Storage unavailable: nothing is kept.
	}
	return held;
}

/** What the socket sends in its handshake for the hub's own purposes. */
function currentAuth() {
	if (seat) return { ...seat };
	const stored = wantedId && !get(sessionId) ? loadCredentials(wantedId) : null;
	return stored ? { sessionId: wantedId, ...stored } : {};
}

/**
 * The handshake `auth`: the site's fields (`config.auth`) under the hub's own, which win a clash.
 * When `config.auth` fails, no handshake is sent: the transport is closed (not the engine, which would wait for
 * an upgrade under way) and the manager retries on its own schedule, calling `config.auth` again.
 * @param {(data: object) => void} cb
 * @param {import('socket.io-client').Socket} s - the socket this handshake is for
 */
function handshakeAuth(cb, s) {
	const site = portalConfig.auth;
	if (!site) return cb(currentAuth());
	Promise.resolve()
		.then(() => (typeof site === 'function' ? site() : site))
		.then(
			(given) => {
				// The hub's own names are the hub's, even when the hub has nothing to put under them.
				const fields = given && typeof given === 'object' ? { ...given } : {};
				for (const name of ['sessionId', 'playerId', 'secret']) delete fields[name];
				cb({ ...fields, ...currentAuth() });
			},
			() => {
				console.warn('config.auth failed');
				if (socket !== s) return;
				s.io.engine?.transport?.close();
				onConnectError();
			}
		);
}

// ---------------------------------------------------------------------------
// Connection

let rejoinTimer = /** @type {any} */ (null);
/** The one pending try again after the hub could not load the session. */
let retryTimer = /** @type {any} */ (null);
/** End session pressed while not back in: sent once the hub has answered the rejoin. */
let endWhenBack = false;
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
	if (own()) throw new Error(ONE_AT_A_TIME);
	if (socket) disconnectPortal();
	portalConfig = config ?? {};
	setAssetsBase(portalConfig.assetsBase);
	wantedId = portalConfig.portalId ?? '';
	signedIn.set(!!portalConfig.auth);

	invitedPortalId.set(wantedId);
	sessionMode.set(wantedId || portalConfig.mode === 'join' ? 'join' : 'create');
	diceOptions.set(diceOptionsFor(null));
	if (wantedId && loadCredentials(wantedId)) waitForRejoin();

	const socketOptions = {
		path: portalConfig.hubPath || DEFAULT_HUB_PATH,
		auth: (/** @type {(data: object) => void} */ cb) => handshakeAuth(cb, s)
	};
	const s = portalConfig.hubUrl ? io(portalConfig.hubUrl, socketOptions) : io(socketOptions);
	socket = s;
	// The other tabs of this browser: a page that takes a seat says so, and a page already in that seat is told.
	tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('dc-portal-seats') : null;
	if (tabs) tabs.onmessage = onSeatTakenInTab;

	s.on('connect', onConnect);
	s.on('connect_error', onConnectError);
	s.on('disconnect', onDisconnect);
	s.on('diceRollResult', onDiceRollResult);
	s.on('chatMessage', onChatMessage);
	s.on('chatDeleted', onChatDeleted);
	s.on('itemChanged', onItemChanged);
	s.on('itemRemoved', onItemRemoved);
	s.on('targetChanged', onTargetChanged);
	s.on('targetRemoved', onTargetRemoved);
	s.on('targetShown', onTargetShown);
	// The owner hid a sheet they showed: this seat's copy goes, back to what it may see of the character.
	s.on('targetHidden', (/** @type {{ id?: string }} */ data) =>
		targets.update((all) => all.map((t) => (t.id !== data?.id || !t.shown ? t : { id: t.id, basics: t.basics }))));
	s.on('targetNotice', onTargetNotice);
	s.on('giftsChanged', (/** @type {{ gifts?: any[] }} */ data) => gifts.set(Array.isArray(data?.gifts) ? [...data.gifts] : []));
	s.on('turnsChanged', (/** @type {{ sessionId?: string, turns?: any }} */ data) => {
		if (data?.sessionId === get(sessionId)) turns.set(data.turns ?? null);
	});
	s.on('newCommand', onNewCommand);
	s.on('sessionCreated', onSessionStarted);
	s.on('sessionJoined', onSessionStarted);
	s.on('rejoinFailed', onRejoinFailed);
	s.on('rejoinUnavailable', onRejoinUnavailable);
	s.on('playersUpdated', onPlayersUpdated);
	s.on('removedUpdated', (/** @type {{ sessionId?: string, removed?: any[] }} */ data) => {
		if (data?.sessionId === get(sessionId)) removedPeople.set(Array.isArray(data.removed) ? [...data.removed] : []);
	});
	s.on('snapshotWanted', onSnapshotWanted);
	s.on('tokenWanted', () => tokenWanted.set(true));
	s.on('fogChanged', onFogChanged);
	s.on('pointed', (/** @type {{ playerName: string, from: number[], to: number[] }} */ data) => reopening || pointed.set(data));
	s.on('scenesUpdated', (/** @type {{ sessionId?: string, scenes?: any[], onTable?: string }} */ data) => {
		if (data?.sessionId !== get(sessionId) || !Array.isArray(data.scenes)) return;
		scenes.set([...data.scenes]);
		tableScene.set(data.onTable ?? '');
	});
	s.on('sceneChanged', onSceneChanged);
	s.on('sessionEnded', onSessionEnded);
	s.on('sittingStarted', onSittingStarted);
	// The host changed the table's name or its rule set
	s.on('tableChanged', (/** @type {{ sessionId?: string, name?: string, ruleset?: any }} */ data) => {
		if (data?.sessionId !== get(sessionId)) return;
		sessionName.set(data.name ?? '');
		ruleSet.set(data.ruleset ?? null);
		diceOptions.set(diceOptionsFor(data.ruleset));
		diceNext.set('');
	});
	s.on('sittingChanged', (/** @type {{ sitting?: string, generation?: string, paused?: boolean, ended?: boolean }} */ data) => {
		fence = { ...fence, sitting: data?.sitting ?? '', generation: data?.generation ?? '' };
		tellSitting(data);
	});
	s.on('error', onPortalError);
	// The hub says why this page's seat has ended, just before it lets the connection go: said on the form the page goes back to.
	for (const event of ['seatRemoved', 'ticketEnded', 'signedOut']) {
		s.on(event, (/** @type {{ sessionId?: string, reason?: string }} */ data) => {
			if (typeof data?.reason === 'string') endReason = data.reason;
		});
	}
}

/** Why the hub ended this page's seat, in words, until the page is back at the form (or back in its seat): '' when it did not say. */
let endReason = '';

/** Close the connection. Called by `Portal.svelte` when it is destroyed. */
export function disconnectPortal() {
	const s = socket;
	socket = null;
	tabs?.close();
	tabs = null;
	if (s) {
		s.removeAllListeners();
		s.disconnect();
	}
	clearTimeout(rejoinTimer);
	clearTimeout(retryTimer);
	endWhenBack = false;
	rejoining.set(false);
	connectionStatus.set('connected');
	refusal.set('');
	dropped = false;
	seat = null;
	pending = null;
	leftId = '';
	stopSync();
	resetSession();
}

/** @type {BroadcastChannel | null} */
let tabs = null;

/** Another tab of this browser took a seat: this page is told when it is the seat it is in. @param {MessageEvent} event */
function onSeatTakenInTab(event) {
	const { sessionId: id, playerId } = event.data ?? {};
	if (get(inSession) && id === get(sessionId) && playerId === get(player)?.id) {
		toast.push('This seat is open in another tab too.', {});
	}
}

/** The session this page left, until the hub acknowledges the Leave: a rejoin answer for it is not wanted. */
let leftId = '';

/** Tell the hub this page leaves `id`; until it acknowledges, a rejoin answer for `id` is not taken. @param {string} id */
function tellLeave(id) {
	leftId = id;
	socket?.emit('leaveSession', () => {
		if (leftId === id) leftId = '';
	});
}

function onConnect() {
	// In a session but not yet answered by the hub: the page is not back in, so it does not look connected.
	connectionStatus.set(dropped && get(sessionId) ? 'offline' : 'connected');
	refusal.set('');
	// Left while the connection was out: a site's sign-in may have put this page back in its seat
	if (leftId) tellLeave(leftId);
	// A seat the handshake takes back wins over a request made while there was no connection: the
	// request stays until the hub says whether the seat is still there (onSessionStarted, onRejoinFailed).
	if (pending && !seat && !(wantedId && loadCredentials(wantedId))) {
		const request = pending;
		pending = null;
		request();
	}
	// The form of an invite link names its table.
	const invite = get(invitedPortalId);
	if (invite && !get(sessionId) && !loadCredentials(invite)) askTableName(invite);
	// In a session but nothing to rejoin with: the seat is lost.
	const id = get(sessionId);
	if (id && !seat) onRejoinFailed({ sessionId: id });
}

/** Ask the hub the name of the table an invite link names; when it has ended, or there is none, the link is told not to work. @param {string} id */
function askTableName(id) {
	socket
		?.timeout(ANSWER_MS)
		.emitWithAck('tableName', { sessionId: id })
		.then(
			(/** @type {{ ok?: boolean, name?: string, paused?: boolean, locked?: boolean, seated?: boolean, error?: string, retryAfterMs?: number }} */ answer) => {
				if (get(invitedPortalId) !== id || get(sessionId)) return;
				// Whoever has a seat there goes straight to it, on any device
				if (answer?.ok && answer.seated) handleJoinSession({ sessionId: id, player: { name: '' } });
				if (answer?.ok && typeof answer.name === 'string') invitedTable.set({ id, name: answer.name, paused: answer.paused === true, locked: answer.locked === true });
				else if (answer?.error && answer.retryAfterMs === undefined) {
					// Nothing is behind the link: the person came by it and knows of no ID, so it is the link that is told
					invitedPortalId.set('');
					tellForm('This invite link no longer works. Ask the host for a new one.', true);
				}
			},
			() => {}
		);
}

/**
 * A create or join asked for while there is no connection. Socket.IO would buffer an emit and send
 * it whenever the connection comes back, however many times the user had clicked; this keeps only
 * the latest and drops it when the connection is refused.
 * @type {(() => void) | null}
 */
let pending = null;

/** @param {() => void} send */
function sendWhenConnected(send) {
	if (!socket) return;
	if (socket.connected) return send();
	pending = send;
	connectAgain();
}

/** A refused connection is not retried by itself; the user's next request tries it again. */
function connectAgain() {
	if (socket && !socket.active) socket.connect();
}

/** @param {Error} [error] */
function onConnectError(error) {
	rejoining.set(false);
	// The hub's middleware refused: socket.io does not retry, so do not say it does.
	if (socket && !socket.active) {
		pending = null;
		refusal.set(error?.message ?? '');
		connectionStatus.set('refused');
		const id = get(sessionId);
		if (id) {
			// Refused in the middle of a session: back to the form, which says so. The seat's stored
			// details stay, so the next successful connection takes it back by the handshake.
			stopSync();
			dropped = false;
			resetSession();
			invitedPortalId.set(id);
			sessionMode.set('join');
			// The hub said why the seat ended before it let the connection go
			if (endReason) tellForm(endReason, true);
			endReason = '';
		}
	} else connectionStatus.set('offline');
}

/** @param {string} reason */
function onDisconnect(reason) {
	console.warn('Disconnected from the hub', reason);
	leftId = ''; // an acknowledgement lost with the connection
	entering.set(false); // and so is the answer to a Create or a Join
	if (get(sessionId)) {
		dropped = true;
		clearTimeout(retryTimer); // the reconnect that follows is answered, and that answer sets the next one
		connectionStatus.set('offline'); // the chat box waits for the connection
	}
	// The server closed the socket on purpose: socket.io will not retry by itself.
	if (reason === 'io server disconnect') socket?.connect();
}

/**
 * A fresh Start at the table this page stayed at: the new sitting's fence and the table as it now stands for this seat (no
 * participations yet), and its files read again (`newSittingPictures`).
 * @param {{ sessionId?: string, sitting?: string, generation?: string, items?: any[], targets?: any[], ruleset?: any } | undefined} data
 */
function onSittingStarted(data) {
	if (!data || data.sessionId !== get(sessionId)) return;
	fence = { ...fence, sitting: data.sitting ?? '', generation: data.generation ?? '' };
	tellSitting(data);
	newSittingPictures();
	items.set(Array.isArray(data.items) ? [...data.items] : []);
	targets.set(Array.isArray(data.targets) ? [...data.targets] : []);
	gifts.set(Array.isArray(data.gifts) ? [...data.gifts] : []);
	turns.set(data.turns ?? null);
	ruleSet.set(data.ruleset ?? null);
	diceOptions.set(diceOptionsFor(data.ruleset));
}

/** @param {{ message: string, field?: string, action?: string } | undefined} [error] */
function onPortalError(error) {
	if (error?.action === 'sendChat') return; // the answer to the message says it, in the chat (sendChat)
	console.error('Error:', error?.message ?? 'unknown error');
	entering.set(false);
	// A refusal of the name typed is told at the name field.
	if (!get(inSession) && error?.field === 'name' && error.message) {
		nameRefusal.set(error.message);
		if (inFlight.length) releaseRequest(inFlight[0]);
		return;
	}
	// Every hub error in join mode, outside a session, is told in the form; any other error is a toast.
	if (!get(inSession) && get(sessionMode) === 'join' && error?.message) {
		joinRefusal.set(error.message);
		// The table may have ended since the link was opened
		if (get(invitedPortalId)) askTableName(get(invitedPortalId));
	} else toast.push(error?.message ? inWords(error.message) : 'Something went wrong. Try again.', { classes: ['error'] });
	// The hub answers a refused request with this: it releases that one request, nothing else.
	if (inFlight.length) releaseRequest(inFlight[0]);
}

// ---------------------------------------------------------------------------
// Session state

/** Forget everything about the current session. Local profile fields stay. */
function resetSession() {
	epoch = '';
	forgetPictures();
	sessionId.set(null);
	sessionName.set(null);
	players.set([]);
	fog.set([]);
	host.set(null);
	diceRolls.set([]);
	rollsSaid.set([]);
	chatMessages.set([]);
	items.set([]);
	targets.set([]);
	gifts.set([]);
	turns.set(null);
	ruleSet.set(null);
	diceOptions.set(diceOptionsFor(null));
	panel.set('');
	scenes.set([]);
	sceneId.set('');
	tableScene.set('');
	asideTokens.set([]);
	reopening = null;
	chatUnread.set(0);
	itemsNew.set([]);
	chatAnnouncement.set('');
	sittingPaused.set(false);
	sittingEnded.set(false);
	apiTable.set(false);
	managed.set(false);
	tableLocked.set(false);
	removedPeople.set([]);
	diceNext.set('');
	snapshotWanted.set(false);
	clearBusy();
	diceOpen.set(false);
	maxCommandBytes = Infinity;
	player.update((p) => {
		const { id, tokenComponentId, ...profile } = p ?? {};
		return { ...profile, host: false };
	});
}

/**
 * Back to the form.
 * @param {string | null | undefined} id
 * @param {string} message
 * @param {boolean} [keepInvite] - Stay in join mode with this id filled in.
 * @param {boolean} [bad] - The seat was taken away: whoever had it is a player with another table to join.
 */
function returnToForm(id, message, keepInvite = false, bad = message !== '') {
	clearCredentials(id);
	clearTimeout(retryTimer);
	endWhenBack = false;
	seat = null;
	stopSync();
	dropped = false;
	if (socket?.connected && get(connectionStatus) === 'offline') connectionStatus.set('connected');
	resetSession();
	invitedPortalId.set(keepInvite && id ? id : '');
	sessionMode.set(keepInvite || bad ? 'join' : 'create');
	// One reason: the hub's, when it said why the seat ended
	tellForm(message && endReason ? endReason : message, bad);
	endReason = '';
	// The form says which table it is for
	if (keepInvite && id) askTableName(id);
}

/** @param {DC.PortalState & Record<string, any>} data */
function onSessionStarted(data) {
	if (!data || typeof data.sessionId !== 'string') return;
	clearTimeout(rejoinTimer);
	clearTimeout(retryTimer);
	rejoining.set(false);
	entering.set(false);

	if (data.rejoined && leftId && data.sessionId === leftId) return; // the rejoin that raced the Leave, until the hub acknowledges it
	if (data.rejoined && pending) {
		pending = null;
		toast.push('You still have a seat at this table. Leave it to create or join another.', {});
	}
	tellForm();
	endReason = ''; // the seat is held again (a Resume's fresh ticket)
	if (Number.isSafeInteger(data.zSlot) && Number.isSafeInteger(data.zSlots) && data.zSlots > 0) ({ zSlot, zSlots } = data);
	ownZ();
	// The hub gives the secret only when it makes the seat. A rejoin goes on with the one it came with
	// (this page's, or the stored one); with the site's user hook there is none to keep.
	const secret = data.secret ?? (data.rejoined ? (currentAuth().secret ?? '') : '');
	if (data.player?.id) tabs?.postMessage({ sessionId: data.sessionId, playerId: data.player.id });
	if (data.player?.id && (secret || data.rejoined)) {
		seat = { sessionId: data.sessionId, playerId: data.player.id, secret };
		saveCredentials(data.sessionId, { playerId: seat.playerId, secret });
	}
	// The hub has restarted (or unloaded the session) since this editor was built from it.
	const restarted =
		data.rejoined && data.sessionId === get(sessionId) && epoch !== '' && data.epoch !== epoch;
	epoch = typeof data.epoch === 'string' ? data.epoch : '';
	// Back in the same session after a fresh Start there (the page was away for it): its files are read again.
	if (data.sessionId === get(sessionId) && fence.sitting && data.sitting !== fence.sitting) newSittingPictures();
	// The scene the host was preparing here is still the one this page shows
	const prepared = data.rejoined && data.sessionId === get(sessionId) && get(preparing) && data.scenes?.some((/** @type {{ id: string }} */ s) => s.id === get(sceneId)) ? get(sceneId) : '';
	// And the one they were preparing when they left the table or reloaded the page
	const left = data.sessionId === get(sessionId) ? '' : data.scenes?.find((/** @type {{ id: string }} */ s) => s.id !== data.sceneId && s.id === keptScene(data.sessionId))?.id;
	fence = {
		sitting: typeof data.sitting === 'string' ? data.sitting : '',
		generation: typeof data.generation === 'string' ? data.generation : '',
		sceneId: prepared || (typeof data.sceneId === 'string' ? data.sceneId : '')
	};
	// The host went to another scene while this page was away: its board is built again (Editor.svelte), and nothing more is for this one
	if (data.sessionId === get(sessionId) && fence.sceneId !== get(sceneId)) stopSync();
	tellSitting(data);
	apiTable.set(data.apiTable === true);
	managed.set(data.managed === true);
	maxCommandBytes = Number.isFinite(data.limits?.maxCommandBytes)
		? data.limits.maxCommandBytes
		: Infinity;

	// Messages that came while the connection was down are unread; the history of a join is not.
	const chat = Array.isArray(data.chat) ? data.chat.slice(-MAX_CHAT_MESSAGES) : [];
	if (data.sessionId === get(sessionId) && get(panel) !== 'chat') {
		// By place, not by id: a private message's id is an opaque string, so ids do not compare.
		const last = get(chatMessages).at(-1)?.id;
		const at = last === undefined ? -1 : chat.findIndex((m) => m.id === last);
		chatUnread.update((n) => n + chat.slice(at + 1).filter(isNews).length);
	}
	chatMessages.set(chat);
	const shown = Array.isArray(data.items) ? [...data.items] : [];
	if (data.sessionId === get(sessionId) && !get(isHost)) itemsNew.update((ids) => [...ids, ...shown.map((i) => i.id).filter((id) => !get(items).some((i) => i.id === id))]);
	items.set(shown);
	targets.set(Array.isArray(data.targets) ? [...data.targets] : []);
	gifts.set(Array.isArray(data.gifts) ? [...data.gifts] : []);
	turns.set(data.turns ?? null);
	tableLocked.set(data.locked === true);
	removedPeople.set(Array.isArray(data.removed) ? [...data.removed] : []);
	ruleSet.set(data.ruleset ?? null);
	diceOptions.set(diceOptionsFor(data.ruleset));
	accessChanged();
	sessionId.set(data.sessionId);
	sessionName.set(data.name);
	host.set({ ...data.host });
	players.set([...(data.players ?? [])]);
	if (!prepared) fog.set(Array.isArray(data.fog) ? [...data.fog] : []);
	scenes.set(Array.isArray(data.scenes) ? [...data.scenes] : []);
	tableScene.set(data.sceneId ?? '');
	sceneId.set(fence.sceneId);
	// Server fields are merged in; the page's own (its token) survive.
	player.update((p) => ({ ...p, ...data.player }));
	const seeded = [...(data.diceRolls ?? [])]
		.slice(-MAX_DICE_ROLLS)
		.map((roll) => describeRoll(roll));
	// A roll this page already knows and has not listed yet (it came live, or as a held copy in an earlier join) is the
	// same roll as its copy here: one number for both, so that the hub's order decides which roll's `next` the control shows.
	for (const r of seeded) {
		for (const [seq, key] of unlisted) if (key === r.key) r.seq = seq;
	}
	// A roll the others' dice are still settling for is listed when they have had the full reveal time,
	// unless this page already lists it.
	const listed = new Set(get(diceRolls).map((r) => r.key));
	const wait = (/** @type {any} */ r) =>
		listed.has(r.key) || !Number.isFinite(data.now) || !Number.isFinite(r.at) ? 0 : ROLL_REVEAL_MS - (data.now - r.at);
	// While one of my own rolls is held back, what it made next is held back with it.
	const myHeld = seeded.filter((r) => wait(r) > 0 && r.playerId === get(player)?.id);
	for (const r of seeded.filter((r) => wait(r) > 0)) {
		unlisted.set(r.seq, r.key);
		setTimeout(() => {
			unlisted.delete(r.seq);
			if (get(sessionId) !== data.sessionId) return;
			if (r.playerId === get(player)?.id && r.seq > diceNextSeq) {
				diceNextSeq = r.seq;
				diceNext.set(r.next);
			}
			diceRolls.update((list) =>
				list.some((x) => x.key === r.key) ? list : [r, ...list].sort(newestFirst).slice(0, MAX_DICE_ROLLS)
			);
		}, wait(r));
	}
	diceRolls.set(seeded.filter((r) => !(wait(r) > 0)).reverse());
	// The first of them to be listed, by its reveal here or by its held copy, sets it, then each later one.
	if (myHeld.length) diceNextSeq = Math.min(...myHeld.map((r) => r.seq)) - 1;
	else {
		diceNext.set(data.player?.diceNext ?? '');
		diceNextSeq = rollSeq;
	}
	snapshotWanted.set(data.snapshotWanted === true && !prepared);
	tokenWanted.set(data.tokenWanted === true);
	connectionStatus.set('connected');

	if (data.rejoined) {
		if (dropped) toast.push('You are back at the table.', {});
		dropped = false;
		// A fresh editor fetches everything itself (beginCommandSync); a live one catches up and then
		// sends again what was not answered.
		const goOn = () => {
			if (clientId && get(editor)) {
				if (restarted && rebuildEditor) rebuildEditor(RESTARTED);
				else catchUp(lastCommandId);
			}
			outbox.resume();
		};
		reopening = null;
		if (prepared) {
			// The hub has this page at the table until it is told, and what it says of the table is not for this canvas
			reopening = goOn;
			changeItem('sceneOpen', { id: prepared }).then(({ ok }) => !ok && reopening === goOn && openScene(get(tableScene)));
		} else goOn();
		if (endWhenBack) {
			endWhenBack = false;
			sendEnd();
		}
	}
	if (left) openScene(left);
}

/** @param {any} message */
function onChatMessage(message) {
	if (!message || typeof message.text !== 'string' || !get(sessionId)) return;
	chatMessages.update((all) => [...all, message].slice(-MAX_CHAT_MESSAGES));
	if (get(panel) === 'chat' || !isNews(message)) return;
	chatUnread.update((n) => n + 1);
	chatAnnouncement.set(message.note ? `${message.playerName} ${message.text}` : `New chat message from ${message.playerName}. ${get(chatUnread)} unread.`);
}

/** Whether a line of the chat is news to this seat: what someone else said or did to a sheet. What happened at the table is told in a toast. @param {any} line */
const isNews = (line) => line.playerId !== get(player)?.id && line.note !== 'table';

/** @param {{ id: number|string }} gone */
function onChatDeleted(gone) {
	chatMessages.update((all) => all.filter((m) => m.id !== gone?.id));
}

/** What was last said of a handout, by its id: it goes when that is no longer so. @type {Map<string, number>} */
const itemToasts = new Map();

/** @param {{ id: string }} item */
function onItemChanged(item) {
	if (!get(sessionId) || typeof item?.id !== 'string') return;
	accessChanged();
	const known = get(items).some((i) => i.id === item.id);
	items.update((all) => (known ? all.map((i) => (i.id === item.id ? item : i)) : [...all, item]));
	if (known || get(isHost)) return;
	// What the host shows a player is news: its panel opens, unless they are in another one
	itemsNew.update((ids) => [...ids, item.id]);
	const said = `${itemTitle(item)} was shown to you`;
	const at = get(panel);
	toasts.dismiss(itemToasts.get(item.id) ?? 0);
	if (!at) {
		panel.set('items');
		chatAnnouncement.set(`${said}.`);
	} else if (at === 'items') toast.push(`${said}.`);
	else itemToasts.set(item.id, toast.push(`${said}: it is under Handouts.`, { action: { label: 'Open', onaction: () => panel.set('items') } }));
}
// In the panel it is seen how things are
panel.subscribe((name) => {
	if (name === 'items') for (const id of itemToasts.values()) toasts.dismiss(id);
});

/** @param {any} item */
const itemTitle = (item) => itemParts(get(ruleSet)?.views?.items?.[item.type], item).title;

/** @param {{ id: string }} gone */
function onItemRemoved(gone) {
	const item = get(items).find((i) => i.id === gone?.id);
	toasts.dismiss(itemToasts.get(gone?.id) ?? 0);
	itemToasts.delete(gone?.id);
	if (item && !get(isHost)) itemToasts.set(gone.id, toast.push(`${itemTitle(item)} is no longer shown to you.`, {}));
	items.update((all) => all.filter((i) => i.id !== gone?.id));
	itemsNew.update((ids) => ids.filter((id) => id !== gone?.id));
}

/** @param {{ id: string }} target */
function onTargetChanged(target) {
	if (!get(sessionId) || typeof target?.id !== 'string') return;
	accessChanged();
	targets.update((all) => (all.some((t) => t.id === target.id) ? all.map((t) => (t.id === target.id ? target : t)) : [...all, target]));
}

/** @param {{ id: string }} gone */
function onTargetRemoved(gone) {
	targets.update((all) => all.filter((t) => t.id !== gone?.id));
}

/**
 * A player showed their own sheet to the seats here now: it is drawn as it was then, until the page joins again.
 * @param {{ id: string, basics?: Record<string, any>, values?: Record<string, number>, rev?: number, sheet?: any, by?: string, at?: number }} shown
 */
function onTargetShown(shown) {
	if (!get(sessionId) || typeof shown?.id !== 'string') return;
	const { id, values, rev, sheet, by, at } = shown;
	targets.update((all) => all.map((t) => (t.id !== id || (t.values && !t.shown) ? t : { ...t, values, rev, sheet, shown: { by, at } })));
	const own = get(targets).find((t) => t.id === id);
	if (own?.mine) return; // the owner's panel already says it was shown
	const name = nameOf(get(ruleSet)?.views?.participation, shown.basics ?? own?.basics);
	toast.push(name ? `${name}\u2019s sheet was shown: it is under Characters.` : 'A player showed their sheet: it is under Characters.', {});
}

/**
 * Someone else changed this seat's own character: the hub says what in words (the rule set's for its actions, its own for a gift
 * or a direct edit), said once under the character's name. @param {{ target?: string, text?: string }} notice
 */
function onTargetNotice(notice) {
	if (!get(sessionId) || typeof notice?.text !== 'string') return;
	const own = get(targets).find((t) => t.id === notice.target);
	const name = nameOf(get(ruleSet)?.views?.participation, own?.basics);
	toast.push(name ? `${name}: ${notice.text}` : notice.text, {});
}

/** Give one of the sitting's prepared gifts to a present participation, in the host's own name. Never rejects. @param {string} gift @param {string} target */
export const giveGift = (gift, target) => changeItem('giftGive', { gift, target });

/** The host takes a player's seat away. @param {string} seat - the seat's id */
export const removeSeat = (seat) => changeItem('seatDelete', { seat });

/**
 * The host makes a new link to a player's seat, which ends the one they came by, and copies it. Never rejects.
 * @param {string} id - the seat @param {string} name - whose it is
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function copySeatLink(id, name) {
	const blocked = get(inviteBlocked);
	if (blocked) return blocked(), { ok: true };
	const made = await changeItem('seatInvite', { seat: id });
	if (made.ok) copyLink(`${getInviteUrl()}#seat=${encodeURIComponent(id)}&secret=${encodeURIComponent(made.secret)}`, `The new link for ${name} is copied.`);
	return made;
}

/** The host lets a person they removed back in: they may join again. @param {string} seat - the seat they held */
export const letBackIn = (seat) => changeItem('seatReadmit', { seat });

/** @type {Promise<{ ok: boolean, error?: string }>} */
let turning = Promise.resolve({ ok: true });
/**
 * The host changes the turn order; null when it is over. One change after another, each to what the one before it left: a roll that is
 * typed is there when "First turn" is pressed right after. Never rejects.
 * @param {(turns: import('./turns.js').Turns | null) => import('./turns.js').Turns | null} change
 */
export const setTurns = (change) => (turning = turning.then(() => changeItem('turnsSet', { turns: change(get(turns)) })));

/** The host locks or unlocks the table. @param {boolean} locked */
export async function lockTable(locked) {
	const done = await changeItem('tableLock', { locked });
	if (done.ok) tableLocked.set(locked);
	return done;
}

/**
 * Show this seat's own participation's sheet, once, to the seats here now. Never rejects.
 * @param {string} target
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function showSheet(target) {
	if (!socket?.connected || dropped) return { ok: false, error: 'You are offline, so nothing was shown.' };
	try {
		const result = await socket.timeout(10000).emitWithAck('targetShow', { target });
		if (result?.ok) markShown(target, result.at);
		return result?.ok ? result : { ok: false, error: result?.error ?? 'Your sheet could not be shown.' };
	} catch {
		return { ok: false, error: NO_ANSWER };
	}
}

/** Since when this seat's own sheet stands shown to the table (`shownToTable`, which the join payload carries too), if it does. @param {string} id @param {number|undefined} at */
const markShown = (id, at) => targets.update((all) => all.map((t) => (t.id === id ? { ...t, shownToTable: at } : t)));

/**
 * Hide this seat's own sheet it showed: the other seats drop their copy at once. Never rejects.
 * @param {string} target
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function hideSheet(target) {
	if (!socket?.connected || dropped) return { ok: false, error: 'You are offline, so nothing was hidden.' };
	try {
		const result = await socket.timeout(10000).emitWithAck('targetHide', { target });
		if (result?.ok) markShown(target, undefined);
		return result?.ok ? result : { ok: false, error: result?.error ?? 'Your sheet could not be hidden.' };
	} catch {
		return { ok: false, error: NO_ANSWER };
	}
}

/**
 * Send a change the hub decides: an item or a gift (the host), an action or a correction (a seat's). Each call is one operation with an
 * id of its own, naming the sitting and generation the page was told. The answer is the hub's; by the time it resolves the
 * store has the change. Never rejects.
 * @param {'sceneAdd'|'sceneOpen'|'sceneShow'|'sceneRename'|'sceneNotes'|'sceneDelete'|'itemPut'|'itemAudience'|'itemUpdate'|'itemDelete'|'giftGive'|'actionUse'|'valuesCorrect'|'targetPut'|'targetDelete'|'chatDelete'|'seatDelete'|'seatReadmit'|'tableLock'|'turnsSet'} event
 * @param {Record<string, any>} fields
 * @returns {Promise<{ ok: boolean, error?: string, field?: string, rev?: number, values?: Record<string, number> }>}
 */
async function changeItem(event, fields) {
	if (!socket?.connected || dropped) return { ok: false, error: 'You are offline, so nothing was changed.' };
	try {
		const result = await socket.timeout(ANSWER_MS).emitWithAck(event, { op: randomId(), ...fence, ...fields });
		if (result?.ok) return result;
		// A rule set's refusal may name the input it is about: the form says it there.
		return { ok: false, error: result?.error ? inWords(result.error) : NOT_DONE, ...(typeof result?.field === 'string' ? { field: result.field } : {}) };
	} catch {
		return { ok: false, error: NO_ANSWER };
	}
}

/**
 * Put a picture at the table as a file (`files.put`, the one way a picture gets there) and say its id. The board, an item or a
 * participation then names the file by that id. A picture larger than a file may be, or than the connection carries, is made
 * smaller first (`fitPicture`); one that cannot be is refused with the limit. Never rejects.
 * @param {Blob} blob - a picture
 * @param {boolean} [board] - for the board: one that this seat put before is that file again
 * @returns {Promise<{ ok: true, file: string } | { ok: false, error: string }>}
 */
export async function putPicture(blob, board = false) {
	const alone = own();
	if (alone) {
		const fitted = await fitPicture(blob, MAX_PICTURE_BYTES, canvasEncoder(blob));
		if (!fitted.ok) return fitted;
		const file = randomId();
		alone.files.set(file, fitted.blob);
		return { ok: true, file };
	}
	if (!socket?.connected || dropped) return { ok: false, error: 'You are offline, so the picture was not sent.' };
	const fitted = await fitPicture(blob, Math.min(MAX_PICTURE_BYTES, maxCommandBytes), canvasEncoder(blob));
	if (!fitted.ok) return fitted;
	const file = randomId();
	try {
		// Read first: `timeout` holds for whatever the socket sends next, so nothing may come between it and this
		const bytes = await fitted.blob.arrayBuffer();
		const result = await socket.timeout(ANSWER_MS).emitWithAck('filePut', { op: randomId(), file, type: fitted.blob.type, bytes, board });
		return result?.ok ? { ok: true, file: result.file } : { ok: false, error: result?.error ? inWords(result.error) : 'That picture could not be used.' };
	} catch {
		return { ok: false, error: 'The picture may not have been sent. Look at the board before you try again.' };
	}
}

/** The address a file's picture is shown from, by file id: made once for each file and kept until the session is left or a new sitting starts. @type {Map<string, Promise<string>>} */
const pictureUrls = new Map();

/**
 * Changes when what this seat may read may have changed: it joined or came back, or an item or a participation changed. A picture
 * that could not be read is asked for again then, and at no other time.
 */
export const pictureAccess = writable(0);
/** @type {ReturnType<typeof setTimeout> | undefined} */
let accessTimer;
function accessChanged() {
	accessTimer ??= setTimeout(() => {
		accessTimer = undefined;
		pictureAccess.update((n) => n + 1);
	}, 100);
}

/**
 * Read a file the hub lets this seat read (`files.get`, asked again for each file) and give its address for an `<img>`. Rejects
 * when the seat may not read it or the hub is out of reach; the next call asks again.
 * @param {string} file
 * @returns {Promise<string>}
 */
export function pictureUrl(file) {
	let found = pictureUrls.get(file);
	if (!found) {
		found = readPicture(file);
		pictureUrls.set(file, found);
		found.catch(() => pictureUrls.delete(file));
	}
	return found;
}

/** @param {string} file @param {number} [tries] - asked again after the wait the hub names, while it is over the seat's read rate */
async function readPicture(file, tries = 5) {
	const alone = own();
	if (alone) {
		const blob = alone.files.get(file);
		if (!blob) throw new Error('No such file.');
		return URL.createObjectURL(blob);
	}
	if (!socket?.connected) throw new Error('Offline');
	const answer = await socket.timeout(ANSWER_MS).emitWithAck('fileGet', { file });
	if (!answer?.ok && tries > 1 && typeof answer?.retryAfterMs === 'number') {
		await new Promise((resolve) => setTimeout(resolve, answer.retryAfterMs));
		return readPicture(file, tries - 1);
	}
	if (!answer?.ok || !answer.raw) throw new Error(answer?.error ?? 'No such file.');
	return URL.createObjectURL(new Blob([answer.raw.body], { type: answer.raw.type }));
}

/** Addresses made in an earlier sitting of the session this page is in: no longer handed out, let go of with the session. @type {Promise<string>[]} */
let earlierPictures = [];

/** Let go of the pictures of the session just left. */
function forgetPictures() {
	for (const url of [...pictureUrls.values(), ...earlierPictures]) url.then((u) => URL.revokeObjectURL(u), () => {});
	pictureUrls.clear();
	earlierPictures = [];
}

/**
 * A new sitting: a fresh Start retires the files only the ended sitting's participations named, and the site may put another
 * picture under such an id, so every file is read again. What is drawn already keeps its address until the session is left.
 */
function newSittingPictures() {
	earlierPictures.push(...pictureUrls.values());
	pictureUrls.clear();
	accessChanged();
}

/** @param {string} id */
const versionOf = (id) => get(items).find((i) => i.id === id)?.version;

/**
 * Host only. An item's audience is `'everyone'`, `'host'` or seat ids; the hub does not read `data`.
 * @param {{ id: string, type: string, audience?: 'everyone'|'host'|string[], audiences?: string[], data?: any }} item
 */
export const putItem = (item) => changeItem('itemPut', { item: { audience: 'host', ...item } });
/** @param {string} id @param {'everyone'|string[]} audience */
export const showItem = (id, audience) => changeItem('itemAudience', { id, audience, version: versionOf(id) });
/** @param {string} id */
export const hideItem = (id) => changeItem('itemAudience', { id, audience: 'host' });
/** Host only: what an item holds, and the files it names. @param {string} id @param {Record<string, any>} data @param {string[]} files */
export const updateItem = (id, data, files) => changeItem('itemUpdate', { id, version: versionOf(id), data, files });
/** @param {string} id */
export const deleteItem = (id) => changeItem('itemDelete', { id });

/**
 * Take an action of the table's rule set on a participation. The hub checks who may, computes the result and answers it.
 * @param {string} target @param {string} action @param {{ ref?: { abilityId: string, revision: number|string, actionId: string }, input?: Record<string, any> }} [fields]
 */
export const takeAction = (target, action, fields = {}) => changeItem('actionUse', { target, action, ...fields });

/**
 * A table opened in the browser: a player writes a character of their own, the host one for a player (`seat`), with its name and values;
 * for one that is there, its name alone. @param {string} target @param {{ seat?: string, basics: Record<string, string>, values?: Record<string, number> }} written
 */
export const putCharacter = (target, written) => changeItem('targetPut', { target, ...written });
/** Take a character, and its sheet, away from such a table. @param {string} target */
export const removeCharacter = (target) => changeItem('targetDelete', { target });

/** The owner sets tracked values by hand, naming the revision they are looking at. @param {string} target @param {number} expect @param {Record<string, number>} set */
export const correctValues = (target, expect, set) => changeItem('valuesCorrect', { target, expect, set });

/** A message goes for everyone who was sent it: its writer's own, or for the host any. Never rejects. @param {number|string} id */
export const deleteMessage = (id) => changeItem('chatDelete', { id });

/**
 * Send a chat message. When the hub refused it (too fast, the sitting paused) or gave no answer, `error` says so and the caller keeps
 * the text to send again. Never rejects.
 * @param {string} text
 * @param {string} [to] the one seat it is for besides the sender; for everyone without it
 * @returns {Promise<{ ok: boolean, error?: string, retryAfterMs?: number }>} `retryAfterMs`: from when it may be sent
 */
export async function sendChat(text, to = '') {
	if (!socket) return { ok: false, error: NOT_DONE };
	// The same text sent again, after no answer, is the same message: the hub answers it once.
	if (text !== chatPending.text || to !== chatPending.to) chatPending = { text, to, op: randomId() };
	const answer = await socket.timeout(10000).emitWithAck('sendChat', { text, op: chatPending.op, ...(to ? { to: [to] } : {}) }).catch(() => null);
	if (answer?.ok !== true) return { ok: false, error: answer?.error ?? 'No answer from the Portal. Send it again.', retryAfterMs: answer?.retryAfterMs };
	chatPending = { text: null, to: '', op: '' };
	return { ok: true };
}
/** The message last sent and not answered yet, with its operation id. @type {{ text: string|null, to: string, op: string }} */
let chatPending = { text: null, to: '', op: '' };

/** How long after the hub could not load the session the page tries to rejoin again. */
const REJOIN_RETRY_MS = 2000;

/**
 * The hub could not load the session from its storage. The seat is not lost: say so, do not look connected,
 * and rejoin again until the hub can.
 * @param {{ sessionId: string, message?: string }} data
 */
function onRejoinUnavailable(data) {
	clearTimeout(rejoinTimer);
	clearTimeout(retryTimer);
	rejoining.set(false);
	const s = socket;
	const id = data?.sessionId;
	const inIt = !!id && get(sessionId) === id;
	if (data?.message && !(inIt && dropped)) toast.push(data.message, { classes: ['warning'] });
	// Only a page that is in the session tries again; one that is reloading to its stored seat shows
	// the form (when its wait ends), keeps the credentials, and tries again when it is reloaded.
	if (!s || !inIt) return;
	dropped = true;
	connectionStatus.set('offline');
	retryTimer = setTimeout(() => {
		if (socket === s && dropped) s.disconnect().connect();
	}, REJOIN_RETRY_MS);
}

/** @param {{ sessionId: string, gone?: boolean }} data */
function onRejoinFailed(data) {
	clearTimeout(rejoinTimer);
	rejoining.set(false);
	const id = data?.sessionId;
	// A saved seat that no longer works says nothing about the session itself.
	// The hub says `gone` when there is no such session: the invitation leads nowhere either.
	const invited = !get(sessionId) && id === wantedId && data?.gone !== true;
	const next = pending;
	pending = null;
	if (next) {
		// Asked for something while the seat was kept: the dead seat does not matter.
		returnToForm(id, '');
		next();
	} else if (invited) {
		returnToForm(id, 'Your saved seat at this table is no longer valid. You can join again.', true);
	} else {
		returnToForm(id, 'You are no longer at that table; it may have ended. Create a new table or join another one.');
	}
}

/** How many `snapshotWanted` events have arrived: an answer must not undo one that came after it. */
let wantedEvents = 0;

/** @param {{ sessionId?: string }} data */
function onSnapshotWanted(data) {
	if (data?.sessionId !== get(sessionId)) return;
	wantedEvents++;
	snapshotWanted.set(true);
}

/** @param {DC.PlayersUpdatedData} data */
function onPlayersUpdated(data) {
	if (!data || data.sessionId !== get(sessionId)) return;
	if (data.host) host.set({ ...data.host });
	tableLocked.set(data.locked === true);
	const next = [...(data.players ?? [])];
	// A seat new to the list has joined: everyone else at the table is told
	const known = new Set(get(players).map((p) => p.id));
	const me = get(player)?.id;
	for (const p of next) if (!known.has(p.id) && p.id !== me) tellJoined(p.name);
	players.set(next);
}

/** @param {DC.PortalSessionEndedData} data */
function onSessionEnded(data) {
	const current = get(sessionId);
	clearCredentials(data?.sessionId);
	if (!current || (data?.sessionId && data.sessionId !== current)) return;
	const own = get(isHost);
	// Said once, on the form the person is back on
	returnToForm(current, own ? 'The table is deleted.' : 'The host deleted the table.', false, !own);
}

/** @param {{ name: string, player: { name: string }, ruleset?: string }} sessionData */
export function handleCreateSession(sessionData) {
	tellForm();
	// The table plays by the rule set the person picked, else the one the embedding page names (`config.ruleSet`), if the hub has it.
	const asked = portalConfig.ruleSet ? { ruleset: portalConfig.ruleSet, ...sessionData } : sessionData;
	sendWhenConnected(() => enter('createSession', asked));
}

/** @param {{ sessionId: string, player: { name: string } }} sessionData */
export function handleJoinSession(sessionData) {
	tellForm();
	joinRefusal.set('');
	nameRefusal.set('');
	if (loadCredentials(sessionData.sessionId)) {
		// This browser already has a seat there: take it back instead of becoming a second player.
		wantedId = sessionData.sessionId;
		leftId = '';
		waitForRejoin();
		socket?.disconnect().connect();
		return;
	}
	sendWhenConnected(() => enter('joinSession', sessionData));
}

/** Ask the hub for a seat; `entering` until it answers. @param {'createSession'|'joinSession'} event @param {Record<string, any>} asked */
function enter(event, asked) {
	entering.set(true);
	socket?.emit(event, asked);
}

/** Back to the front page. The seat stays this browser's: the invite link, and "Your tables", lead back to it. */
export function leaveSession() {
	const left = get(sessionName);
	clearTimeout(retryTimer);
	endWhenBack = false;
	seat = null;
	wantedId = '';
	if (socket?.connected) {
		connectionStatus.set('connected');
		// The reset is local: it does not wait for the hub's acknowledgement.
		tellLeave(get(sessionId) ?? '');
	} else leftId = get(sessionId) ?? '';
	stopSync();
	dropped = false;
	resetSession();
	invitedPortalId.set('');
	sessionMode.set('create');
	tellForm(left ? `You left ${left}.` : '');
}

/**
 * Host only: end the session for everyone, which deletes a table opened in the browser. The hub tells everyone with `sessionEnded`; a
 * refusal is shown to the host.
 */
export function endSession() {
	// Not back in: the hub would drop it, so it goes once the rejoin is answered.
	if (dropped) endWhenBack = true;
	else sendEnd();
}

const sendEnd = () =>
	get(apiTable)
		? changeSitting('endSession', 'The session could not be ended.', 'No answer. The session may still be running.')
		: changeSitting('endSession', 'The table could not be deleted.', 'No answer. The table may still be there.');

/** Host only: play stands still for everyone until it is resumed. */
export const pauseSession = () => changeSitting('pauseSitting', 'The table could not be paused.', 'No answer. The table may still be running.');

/** Host only: play goes on after a pause. */
export const resumeSession = () => changeSitting('resumeSitting', 'The table could not be resumed.', 'No answer. The table may still be paused.');

/**
 * Send a change of the sitting and show what refused it: the hub answers only through the acknowledgement.
 * @param {'endSession' | 'pauseSitting' | 'resumeSitting'} event
 * @param {string} refused - what is said when the hub gives no reason
 * @param {string} silent - what is said when it does not answer
 */
async function changeSitting(event, refused, silent) {
	const s = socket;
	if (!s) return;
	const answer = await s.timeout(ANSWER_MS).emitWithAck(event).catch(() => ({ ok: false, error: silent }));
	if (answer?.ok === false) toast.push(answer.error ?? refused, { classes: ['error'] });
}

/** @param {string | null} [id] */
export function getInviteUrl(id = get(sessionId)) {
	if (typeof window === 'undefined' || !id) return '';
	return `${get(inviteOrigin) || window.location.origin}${window.location.pathname}?mode=join&session=${id}`;
}

export function copySessionUrl() {
	const blocked = get(inviteBlocked);
	if (blocked) return blocked();
	copyLink(getInviteUrl(), get(tableLocked) ? 'Invite link copied. The table is locked: nobody new can join until you unlock it.' : 'Invite link copied.');
}

/** @param {string} link @param {string} done - what is said once it is copied */
function copyLink(link, done) {
	// Without a secure context (plain http) there is no clipboard: the same toast shows the link to share by hand.
	(navigator.clipboard?.writeText(link) ?? Promise.reject(new Error('no clipboard'))).then(
		() => toast.push(done, {}),
		() => toast.push(`Failed to copy the link. Share it by hand: ${link}`, { classes: ['error'] })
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
/** @type {typeof import('js-draw').AbstractComponent | null} */
let AbstractComponent = null;
/** This page's z-index class, as the hub gave it in the join payload (`zSlot` of `zSlots`). */
let zSlot = 0;
let zSlots = 1;

/**
 * js-draw gives a new element the z its counter holds, one above the highest it has read, so two pages with the same board would
 * give the elements they add at the same moment the same z, and each page would stack such a tie in its own order. The counter is
 * moved instead to the next whole number of this page's class (z = zSlot mod zSlots), which no other connected page has: two
 * pages' new elements never share a z, and the order is in the data, the same on every page. Called after every command this
 * page reads or makes (each moves the counter only up), so the next element this page adds is in its class.
 */
export function ownZ() {
	if (!AbstractComponent) return;
	const counter = /** @type {any} */ (AbstractComponent);
	const next = Math.ceil(counter.zIndexCounter);
	counter.zIndexCounter = next + ((((zSlot - next) % zSlots) + zSlots) % zSlots);
}
/** Called when this editor cannot catch up (the hub compacted past it, or restarted) and has to be rebuilt. @type {((message?: string) => void) | null} */
let rebuildEditor = null;
/** What the user is told when the hub loaded the session again (it restarted, or it unloaded the session and loaded it back). */
const RESTARTED = 'The Portal restarted. Check that your last change is there.';
/** The sitting, generation and scene the hub is on: every command names them. They change when the table is resumed or the host shows another scene. */
let fence = { sitting: '', generation: '', sceneId: '' };
/** What a command made now names. */
export const commandFence = () => fence;
/**
 * The dice buttons: the embedding page's (`config.diceOptions`) when it names any, else the table's rule set's (`views.dice`), else a
 * plain d20. @param {any} ruleset - the table's rule set as the hub sent it, or null
 */
function diceOptionsFor(ruleset) {
	const options = (portalConfig.diceOptions ?? []).filter((o) => o && typeof o.value === 'string' && o.value);
	return options.length ? options : (ruleset?.views?.dice ?? DEFAULT_DICE_OPTIONS);
}

/**
 * Tell the embedding page where the table's sitting stands, as the hub said it (`config.onSitting`): on joining, at a Start and
 * at each Pause, Resume and End. A page tells a Pause from a lost connection by it. The table shows a Pause and an End too, and says
 * when a Pause is over.
 * @param {{ sitting?: string|null, generation?: string|null, paused?: boolean, ended?: boolean }} data
 */
function tellSitting(data) {
	if (data?.paused || data?.ended) tellNews(''); // the board's own notice says it
	else if (get(sittingPaused)) tellNews('The table has resumed.');
	sittingPaused.set(!!data?.paused);
	// Only a sitting that was started can have ended: a site's table before its first Start has no sitting.
	sittingEnded.set(!!data?.ended && !!data?.sitting);
	portalConfig.onSitting?.({ sitting: data?.sitting ?? null, generation: data?.generation ?? null, paused: !!data?.paused, ended: !!data?.ended });
}

/** The hub's `epoch` for the session this page is in; another one on a rejoin means the hub restarted. */
let epoch = '';

/**
 * The editor registers how it is rebuilt from the hub's log, for the store to ask for when the editor
 * is behind a snapshot. Returns a function that takes the registration back.
 * @param {(message?: string) => void} rebuild - `message` says what was lost by it; none after a compaction, where nothing was
 */
export function setRebuildHandler(rebuild) {
	rebuildEditor = rebuild;
	return () => {
		if (rebuildEditor === rebuild) rebuildEditor = null;
	};
}

/**
 * Numbers this editor's commands and sends them one at a time, in order. A command whose answer
 * did not arrive stays at the head and is sent again, with the same number, once the seat is bound
 * again; the hub recognises a number it has processed. Nothing is sent while offline.
 */
const outbox = createOutbox(async (payload) => {
	const s = socket;
	// `dropped` is true from the disconnect until the rejoin: the seat is not bound before that.
	if (!s || !s.connected || dropped) throw new Error('You are offline.');
	// emitWithAck rejects when the connection drops with the command sent and unanswered
	// (socket.io-client's `_clearAcks`), so the outbox keeps the command for `resume()`.
	const response = await s.emitWithAck('postCommand', payload);
	// The hub's answer is passed on as it came, whatever fields it carries.
	return response && typeof response.ok === 'boolean'
		? response
		: { ok: false, error: 'Something went wrong. Reload the page.' };
});

/**
 * Put the board the editor was opened on on its canvas, as `catchUp` puts a table's: the snapshot's elements, then the commands after
 * it, each as a command of somebody else's (not in the undo history, not sent).
 */
async function layOwnBoard() {
	({ SerializableCommand, AbstractComponent } = await import('js-draw'));
	const { elements = [], commands = [], fog: ops = [] } = own()?.board ?? {};
	fog.set([...ops]);
	for (const elemData of elements) applyCommand({ id: 0, data: { commandType: 'add-element', data: { elemData } } });
	for (const command of commands) applyCommand(command);
}

/** What the board was opened on, for what Save keeps of it. */
export const openedBoard = () => own()?.board ?? null;

/**
 * The pictures of a board on its own, as the room export's `files` hold them. Rejects for a file this board does not hold.
 * @param {string[]} ids
 * @returns {Promise<{ id: string, type: string, sha256: string, data: string }[]>}
 */
export async function ownedFiles(ids) {
	const held = own()?.files;
	const missing = ids.filter((id) => !held?.has(id));
	if (missing.length) throw new Error(`The board cannot be saved: it names ${missing.length === 1 ? 'a picture' : 'pictures'} that ${missing.length === 1 ? 'was' : 'were'} not given to the editor (${missing.join(', ')}).`);
	return Promise.all(
		ids.map(async (id) => {
			const blob = /** @type {Blob} */ (held?.get(id));
			const bytes = new Uint8Array(await blob.arrayBuffer());
			const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
			let text = '';
			for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
			return { id, type: blob.type, sha256: fileDigest(hex), data: btoa(text) };
		})
	);
}

/** Start syncing a fresh editor instance. Call right after the editor exists. */
export function beginCommandSync() {
	stopSync();
	if (own()) return void layOwnBoard().then(() => canvasCurrent.set(true));
	clientId = randomId();
	lastCommandId = 0;
	outbox.reset(clientId);
	catchUp(0, true);
}

function stopSync() {
	clientId = '';
	run++;
	fetching = false;
	canvasCurrent.set(false);
	queued = [];
	outbox.reset('');
}

/** @param {unknown} ms - what the hub asked for; a second when it said nothing usable */
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, typeof ms === 'number' && ms > 0 ? ms : 1000));

/**
 * Fetch every command after `since`, page by page, and apply them. If the hub has compacted past
 * `since`, a fresh editor (nothing on its canvas yet) loads the snapshot first and goes on from
 * there; an editor that has content cannot catch up, and is rebuilt.
 * @param {number} since
 * @param {boolean} [fresh] - the editor was just created and its canvas is empty
 */
async function catchUp(since, fresh = false) {
	const mine = ++run;
	fetching = true;
	canvasCurrent.set(false);
	try {
		({ SerializableCommand, AbstractComponent } = await import('js-draw'));
		ownZ();
		for (;;) {
			// @ts-ignore emitWithAck is typed loosely
			const response = await socket.emitWithAck('commandsSince', since);
			if (mine !== run) return;
			if (response?.ok === false) {
				await pause(response.retryAfterMs); // over the hub's read limit: ask for the same page again
				if (mine !== run) return;
				continue;
			}
			if (Number.isInteger(response?.snapshot?.uptoId)) {
				if (!fresh) return rebuildEditor?.();
				const loaded = await loadSnapshot(mine, response.snapshot.uptoId);
				if (loaded === null) return;
				lastCommandId = since = loaded;
				fresh = false;
				continue;
			}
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

/**
 * Put the hub's snapshot on a fresh editor, page by page, each element as a remote add that stays out of
 * the undo history.
 * @param {number} mine - the catch-up this belongs to
 * @param {number} uptoId - the snapshot the hub announced
 * @returns {Promise<number | null>} `uptoId`, or null when the catch-up was replaced or the editor is being rebuilt
 */
async function loadSnapshot(mine, uptoId) {
	let offset = 0;
	while (offset !== null) {
		// @ts-ignore emitWithAck is typed loosely
		const page = await socket.emitWithAck('snapshotPage', { offset });
		if (mine !== run) return null;
		if (page?.ok === false) {
			await pause(page.retryAfterMs);
			if (mine !== run) return null;
			continue;
		}
		// The hub compacted again while the pages were being read: what is on the canvas is a mixture.
		if (page?.uptoId !== uptoId || !Array.isArray(page.elements)) {
			rebuildEditor?.();
			return null;
		}
		for (const elemData of page.elements) {
			applyCommand({ id: 0, data: { commandType: 'add-element', data: { elemData } } });
		}
		offset = Number.isSafeInteger(page.nextOffset) && page.nextOffset > offset ? page.nextOffset : null;
	}
	return uptoId;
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
	ownZ();
}

/** A command pushed by the hub (never one of this socket's own). @param {DC.PortalEditorCommand} command */
function onNewCommand(command) {
	if (!clientId || reopening || !Number.isInteger(command?.id)) return;
	if (fetching) {
		queued.push(command);
		return;
	}
	if (command.id <= lastCommandId) return;
	lastCommandId = command.id;
	if (command.clientId === clientId) return;
	beforeOthers?.(command.data);
	applyCommand(command);
	othersChanges.update((n) => n + 1);
}

/**
 * Send a serialized command to the hub. Always resolves, never rejects.
 * @param {Record<string | symbol, any>} data
 * @returns {Promise<import('./commandOutbox.js').Answer>}
 */
export async function postSerializedCommand(data) {
	// A board on its own has nobody to tell
	if (own()) return { ok: true };
	try {
		if (!clientId) return { ok: false, error: 'Not connected to a table.' };
		const json = JSON.stringify(data);
		// The hub's limit is in bytes of the packet, which is UTF-8: count bytes, not characters.
		const bytes = new TextEncoder().encode(json).length;
		if (bytes > maxCommandBytes) {
			return {
				ok: false,
				error: `That change is too large to share (${Math.ceil(bytes / 1024)} KB; the limit is ${Math.floor(maxCommandBytes / 1024)} KB).`
			};
		}
		const answer = await outbox.post(data, fence);
		// An answer for the command that directly follows the watermark leaves no command of others between them.
		if (answer.ok && answer.id === lastCommandId + 1) lastCommandId = answer.id;
		return answer;
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.message : 'Could not send the change.' };
	}
}

// ---------------------------------------------------------------------------
// Snapshots (host). The hub keeps the canvas as the host sees it and drops the commands it covers.

/** After a refusal or a failed upload, no new attempt for this long. */
const SNAPSHOT_RETRY_MS = 30000;
/** A snapshot upload is under way. */
let uploadingSnapshot = false;
/** No attempt before this time (`Date.now()`). */
let snapshotNotBefore = 0;

/**
 * Cut the serialized elements into parts that each fit in one message.
 * @param {Record<string, any>[]} elements
 * @returns {Record<string, any>[][] | null} null when one element alone is too large to send
 */
function splitIntoParts(elements) {
	const limit = Math.min(maxCommandBytes, 8 * 1024 * 1024) - 1024;
	const encoder = new TextEncoder();
	/** @type {Record<string, any>[][]} */
	const parts = [];
	let part = /** @type {Record<string, any>[]} */ ([]);
	let bytes = 0;
	for (const element of elements) {
		const size = encoder.encode(JSON.stringify(element)).length + 1;
		if (size > limit) return null;
		if (bytes + size > limit) {
			parts.push(part);
			part = [];
			bytes = 0;
		}
		part.push(element);
		bytes += size;
	}
	if (part.length) parts.push(part);
	return parts;
}

/**
 * Host only. If this editor is quiet as far as the store can tell (nothing of its own unanswered, no
 * catch-up under way, nothing waiting from others), take the snapshot and upload it. Returns false,
 * having done nothing, when it is not the time. The caller has checked everything that is the editor's:
 * `serialize` is called here so that it, the watermark and the numbering of this editor's commands are all
 * read in one synchronous step, with nothing able to change between them.
 * @param {() => Record<string, any>[]} serialize - every component of the canvas that belongs in a snapshot, as `comp.serialize()`
 * @returns {boolean} whether an upload was started
 */
export function sendSnapshot(serialize) {
	const s = socket;
	// The hub wants the board on the table
	if (get(preparing)) return false;
	if (uploadingSnapshot || Date.now() < snapshotNotBefore) return false;
	if (!s || !s.connected || dropped || !clientId) return false;
	if (fetching || queued.length > 0 || !outbox.idle()) return false;
	/** @type {Record<string, any>[][] | null} */
	let parts;
	let count = 0;
	try {
		const elements = serialize();
		count = elements.length;
		parts = splitIntoParts(elements);
	} catch (e) {
		console.warn('Could not serialize the canvas for a snapshot', e);
		parts = null;
	}
	if (!parts) {
		snapshotNotBefore = Date.now() + SNAPSHOT_RETRY_MS;
		return false;
	}
	const uptoId = Math.max(lastCommandId, outbox.lastAccepted());
	uploadingSnapshot = true;
	uploadSnapshot(s, parts, { uptoId, clientId, seq: outbox.sequence(), count });
	return true;
}

/**
 * @param {import('socket.io-client').Socket} s
 * @param {Record<string, any>[][]} parts
 * @param {{ uptoId: number, clientId: string, seq: number, count: number }} claim
 */
async function uploadSnapshot(s, parts, claim) {
	const eventsAtStart = wantedEvents;
	try {
		let answer = await s.emitWithAck('snapshotBegin', claim);
		for (const part of parts) {
			if (!answer?.ok) break;
			answer = await s.emitWithAck('snapshotPart', { elements: part });
		}
		if (answer?.ok) answer = await s.emitWithAck('snapshotEnd');
		if (answer?.ok) {
			// The canvas was exactly the commands up to `uptoId`, so the watermark is at least that.
			if (clientId === claim.clientId) lastCommandId = Math.max(lastCommandId, claim.uptoId);
			// The answer says whether the hub still wants one. Its continuation can run after an event that came
			// behind it in the same packet; that event is the newer word, so then the answer is not applied.
			if (wantedEvents === eventsAtStart) snapshotWanted.set(answer.wanted === true);
		} else {
			if (answer?.wanted === false && wantedEvents === eventsAtStart) snapshotWanted.set(false);
			snapshotNotBefore = Date.now() + SNAPSHOT_RETRY_MS;
		}
	} catch {
		// The connection dropped; the hub threw the upload away.
		snapshotNotBefore = Date.now() + SNAPSHOT_RETRY_MS;
	} finally {
		uploadingSnapshot = false;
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
 * @param {boolean} [secret] - only the host sees it, and the player who rolls
 * @returns {boolean} true when the request was sent, false when it was not.
 */
export function requestDiceRoll(expression = '1d20', secret = false) {
	if (!get(player) || !socket) return false;
	if (!socket.connected || dropped) {
		toast.push('You are offline, so that roll was not sent.', { classes: ['warning'] });
		return false;
	}
	if (get(rollBusy)) return false;
	/** @type {{ timer: any }} */
	const request = { timer: null };
	request.timer = setTimeout(() => releaseRequest(request), ROLL_BUSY_MAX_MS);
	inFlight.push(request);
	updateBusy();
	socket.emit('requestDiceRoll', { expression, diceTheme: get(selectedDiceTheme), ...(secret ? { to: [get(host).id] } : {}) });
	return true;
}

let rollSeq = 0;
/** Hub order (`seq`) of the newest own roll that set `diceNext`. */
let diceNextSeq = 0;
/** Rolls this page knows (live, or held back from a join) and has not listed yet: `seq` to `key`, so that a copy in a later join payload takes the same `seq`. @type {Map<number, string>} */
const unlisted = new Map();
let rollsShowing = 0;
/**
 * Rolls in the order the hub rolled them, each waiting for its dice: `undefined` while rolling, the
 * entry once settled, `false` when dropped. Toasts are shown from the front so they follow hub order.
 * @type {Map<number, any>}
 */
const reveals = new Map();

/**
 * Shape a hub roll for the toast and the list: its parts (`rollParts`), and what this page orders and finds it by.
 * @param {any} roll
 */
function describeRoll(roll) {
	return {
		key: `${roll?.playerId}:${roll?.at}:${roll?.result}`,
		seq: ++rollSeq,
		playerId: roll?.playerId,
		at: roll?.at,
		to: roll?.to,
		...rollParts(roll)
	};
}

/** The hub's order, which a page's own numbering loses when it rejoins while a roll is being shown. */
const newestFirst = (/** @type {any} */ a, /** @type {any} */ b) => (b.at ?? 0) - (a.at ?? 0) || b.seq - a.seq;

/** The rolls that are said over the board, each for a few seconds, the newest first. @type {import('svelte/store').Writable<any[]>} */
export const rollsSaid = writable([]);
/** @param {string} key */
export const dropRoll = (key) => rollsSaid.update((said) => said.filter((r) => r.key !== key));

/** Show every settled roll at the front of the queue, so toasts follow the order the hub rolled them. */
function flushReveals() {
	for (const [seq, entry] of reveals) {
		if (entry === undefined) return;
		reveals.delete(seq);
		unlisted.delete(seq);
		releaseShowing(seq);
		if (!entry) continue;
		if (entry.playerId !== get(player)?.id && get(panel) !== 'chat') chatUnread.update((n) => n + 1);
		rollsSaid.update((said) => [entry, ...said].slice(0, 2));
		setTimeout(() => dropRoll(entry.key), 6000);
		if (entry.playerId === get(player)?.id && entry.seq > diceNextSeq) {
			diceNextSeq = entry.seq;
			diceNext.set(entry.next);
		}
		diceRolls.update((list) => {
			if (list.some((r) => r.key === entry.key)) return list;
			return [entry, ...list].sort(newestFirst).slice(0, MAX_DICE_ROLLS);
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
	unlisted.set(entry.seq, entry.key);
	if (entry.playerId === get(player)?.id) {
		// One of mine (this tab's request, or another tab's): in progress until it is revealed.
		if (inFlight.length) releaseRequest(inFlight[0]);
		showing.set(entry.seq, setTimeout(() => releaseShowing(entry.seq), ROLL_BUSY_MAX_MS));
		updateBusy();
	}
	rollsShowing++;
	try {
		const animation = processDiceResult(roll.result, roll.diceTheme).catch((e) =>
			console.warn('3D roller failed; showing the result without it', e)
		);
		await Promise.race([animation, new Promise((resolve) => setTimeout(resolve, ROLL_REVEAL_MS))]);
	} finally {
		if (--rollsShowing === 0) rolling.set(false);
	}
	reveals.set(entry.seq, get(sessionId) === inSessionId ? entry : false);
	flushReveals();
}

// ---------------------------------------------------------------------------
// Fog. Session state of its own (not canvas content, so not in the command log or the outbox): the
// hub's list is the only list, and changes come back as events, the sender's own included.

/**
 * The fog operations in order, as the hub has them.
 * @type {import('svelte/store').Writable<Record<string, any>[]>}
 */
export const fog = writable([]);

/** @param {{ type?: string, op?: Record<string, any>, ops?: Record<string, any>[] }} change */
function onFogChanged(change) {
	if (!get(sessionId) || reopening) return;
	if (change?.type === 'add' && change.op) fog.update((ops) => [...ops, /** @type {Record<string, any>} */ (change.op)]);
	else if (change?.type === 'undo') fog.update((ops) => ops.slice(0, -1));
	else if (change?.type === 'clear') fog.set([]);
	else if (change?.type === 'load' && Array.isArray(change.ops)) fog.set(change.ops);
}

/** What somebody else at this scene last pointed at, or measured. @type {import('svelte/store').Writable<{ playerName: string, from: number[], to: number[] } | null>} */
export const pointed = writable(null);
/** Show everyone at this scene a place, or the way from one to another. @param {number[]} from @param {number[]} to */
export const point = (from, to) => void socket?.emit('point', { from, to });

// ---------------------------------------------------------------------------
// Scenes. The hub keeps them; one is on the table, and the host says which. The host's page can show another, to prepare it: the
// hub then sends it that scene's board and nothing of the table's.

/** What goes on once the hub has this page, back after a lost connection, at the scene it was preparing. @type {(() => void) | null} */
let reopening = null;

/**
 * This page shows another scene: its fog, and this seat's token on it if it has one. The editor builds its board from the hub
 * (Editor.svelte), and nothing the hub says until then is for the board that went.
 * @param {{ sessionId?: string, sceneId?: string, onTable?: string, fog?: Record<string, any>[], tokenComponentId?: string | null, tokenWanted?: boolean, snapshotWanted?: boolean, playerTokens?: string[] }} data
 */
function onSceneChanged(data) {
	if (data?.sessionId !== get(sessionId) || typeof data.sceneId !== 'string') return;
	const goOn = data.sceneId === get(sceneId) ? reopening : null;
	reopening = null;
	fog.set(Array.isArray(data.fog) ? data.fog : []);
	asideTokens.set(data.playerTokens ?? []);
	if (goOn) return goOn();
	stopSync();
	fence = { ...fence, sceneId: data.sceneId };
	player.update((p) => ({ ...p, tokenComponentId: data.tokenComponentId ?? null }));
	tokenWanted.set(data.tokenWanted === true);
	snapshotWanted.set(data.snapshotWanted === true);
	tableScene.set(data.onTable ?? data.sceneId);
	// The scene the host was preparing is on the table now: the same board under other ids
	if (data.sceneId === get(sceneId)) rebuildEditor?.();
	sceneId.set(data.sceneId);
	if (get(isHost)) keepScene(data.sessionId, get(preparing) ? data.sceneId : '');
	else tellNews('The host moved the table to another scene.');
}

/** Go to a scene once the hub has what was drawn on this one. @param {'sceneOpen'|'sceneShow'} event @param {string} id */
async function goTo(event, id) {
	if (socket?.connected && !dropped) await outbox.settled();
	return changeItem(event, { id });
}
/** Host only: make an empty scene; the answer names it. @param {string} name @returns {Promise<{ ok: boolean, error?: string, sceneId?: string }>} */
export const addScene = (name) => changeItem('sceneAdd', { name });
/** Host only: have this page show a scene, the one on the table or another. Nobody else's does. @param {string} id */
export const openScene = (id) => goTo('sceneOpen', id);
/** Host only: put a scene on the table, for everyone. @param {string} id */
export const showScene = (id) => goTo('sceneShow', id);
/** Host only. @param {string} id @param {string} name */
export const renameScene = (id, name) => changeItem('sceneRename', { id, name });
/** Host only: the notes only the host is shown, of a scene. @param {string} id @param {string} notes */
export const setSceneNotes = (id, notes) => changeItem('sceneNotes', { id, notes });
/** Host only: a scene that is not on the table goes for good. @param {string} id */
export const deleteScene = (id) => changeItem('sceneDelete', { id });

/** The host has loaded a scene: the hub counts it and asks the seats with no token to place one (M16). */
export function sceneLoaded() {
	if (socket?.connected && !dropped) socket.emit('sceneLoaded', () => {});
}

/**
 * Host only: ask the hub to change the fog. The answer to the host is the event, and by the time
 * this resolves the store has it. A refusal is returned, and shown unless `quiet`. Never rejects.
 * @param {'fogAdd'|'fogUndo'|'fogClear'|'fogLoad'} event
 * @param {Record<string, any>} [op] - the operation; for `fogLoad`, `{ ops }`, the list that replaces the fog
 * @param {boolean} [quiet]
 * @returns {Promise<{ ok: boolean, error?: string, lost?: boolean }>} `lost`: the connection dropped before the answer, so the hub may or may not have applied it
 */
export async function changeFog(event, op, quiet = false) {
	/** @type {{ ok: boolean, error?: string, lost?: boolean }} */
	let result;
	if (own()) {
		onFogChanged({ fogAdd: { type: 'add', op }, fogUndo: { type: 'undo' }, fogClear: { type: 'clear' }, fogLoad: { type: 'load', ops: op?.ops } }[event]);
		return { ok: true };
	}
	if (!socket?.connected || dropped) result = { ok: false, error: 'You are offline, so the fog was not changed.' };
	else {
		try {
			result = await (op ? socket.emitWithAck(event, op) : socket.emitWithAck(event));
			if (!result?.ok) result = { ok: false, error: result?.error ? inWords(result.error) : NOT_DONE };
		} catch {
			result = { ok: false, lost: true, error: 'You were offline for a moment. Check the fog.' };
		}
	}
	if (!result.ok && !quiet) toast.push(result.error ?? '', { classes: ['warning'] });
	return result;
}
