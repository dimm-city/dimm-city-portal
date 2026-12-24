import { AbstractComponent, uniteCommands } from 'js-draw';
import { changeFog, fog, pictureUrl, players, postSerializedCommand, putPicture, sceneLoaded, sessionName } from '../PortalStore.js';
import { showAlert, showError, showWarning } from '../StoreUtils.js';
import { pickFile } from './tokens.js';
import { inlinePictures } from '../pictureFit.js';
import { get } from 'svelte/store';

/**
 * A scene file is JSON: the serialized form of every component on the canvas, in z order, which is
 * the same form that is sent to the hub, and the fog (the hub's list of fog operations). It is lossless
 * (ids aside) and carries no grid or tokens.
 */
const SCENE_FORMAT = 'dimm-city-scene';
const SCENE_VERSION = 1;
/** Image sources a scene may carry. Anything else (http://, file names) would make every client fetch it. */
const DATA_IMAGE = /^data:image\//;
/** Components are posted together, in one `union` command, up to about this many bytes of JSON. */
const BATCH_BYTES = 256 * 1024;

/**
 * Everything on the canvas that is shared: not local chrome (the backdrop), not backgrounds. The grid is
 * not a component. A snapshot is the serialized form of exactly these.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
export function canvasComponents(editor, chrome) {
	return editor.image.getAllElements().filter((comp) => !chrome.has(comp) && !comp.isBackground());
}

/**
 * Components that belong in a scene: the canvas without player tokens.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
function sceneComponents(editor, chrome) {
	const tokenIds = new Set(get(players).map((p) => p.tokenComponentId));
	return canvasComponents(editor, chrome).filter((comp) => !tokenIds.has(comp.getId()));
}

/**
 * Download the canvas as a scene file.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
export async function saveScene(editor, chrome) {
	const components = sceneComponents(editor, chrome);
	// A scene file is the whole scene: a picture that is a file of this table is written into it, to be put again where it is loaded.
	const { elements, missing } = await inlinePictures(
		components.map((comp) => comp.serialize()),
		async (file) => asDataUrl(await (await fetch(await pictureUrl(file))).blob())
	);
	const scene = {
		format: SCENE_FORMAT,
		version: SCENE_VERSION,
		name: get(sessionName) ?? '',
		elements,
		fog: get(fog)
	};
	const blob = new Blob([JSON.stringify(scene)], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	const base = (get(sessionName) ?? 'scene').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
	link.href = url;
	link.download = `${base || 'scene'}.dcscene.json`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10000);
	const saved = `Saved the board, ${elements.length} piece${elements.length === 1 ? '' : 's'}.`;
	if (missing) showWarning(`${saved} ${missing} picture${missing === 1 ? '' : 's'} could not be read from the hub and ${missing === 1 ? 'is' : 'are'} not in the file.`);
	else showAlert(saved);
}

/** @param {Blob} blob @returns {Promise<string>} */
const asDataUrl = (blob) =>
	new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});

/** @returns {string} */
function newComponentId() {
	return `${Date.now()}-${Math.random()}`;
}

/**
 * Is this a component description a scene may carry?
 * @param {any} elemData
 */
function isAcceptable(elemData) {
	if (!elemData || typeof elemData !== 'object' || typeof elemData.name !== 'string') return false;
	if (!elemData.data || typeof elemData.data !== 'object') return false;
	if (elemData.name === 'image-background') return false;
	if (elemData.name === 'image-component') {
		return typeof elemData.data.src === 'string' && DATA_IMAGE.test(elemData.data.src);
	}
	return true;
}

/**
 * Read a scene file and add its contents for everyone. Components are posted in groups of under 256 KB, and one
 * that is larger by itself is posted alone, so one that is too large for the hub is skipped without losing the
 * rest. Returns once everything is settled.
 * The file's own z-index values are never used: its stacking order is kept, but re-based to sit under
 * whatever is already on the canvas.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 * @param {{ isDestroyed: () => boolean, applyPosted: (command: import('js-draw').Command) => void, hold: () => () => void, fit: () => void }} host
 *   `hold` is called when the first group is about to be posted and returns what to call when the last one has settled:
 *   in between the canvas is not a quiet one (the hub has groups the canvas does not hold yet). `fit` shows the board whole,
 *   once something was loaded.
 */
export async function loadScene(editor, chrome, host) {
	const file = await pickFile('.json,application/json');
	if (!file) return;
	let elements;
	/** The file's fog; undefined when it has none, and then the session's fog is left alone. @type {Record<string, any>[] | undefined} */
	let fogOps;
	try {
		const scene = JSON.parse(await file.text());
		if (scene?.format !== SCENE_FORMAT || !Array.isArray(scene.elements)) {
			throw new Error('not a scene');
		}
		elements = scene.elements;
		if (Array.isArray(scene.fog)) fogOps = scene.fog;
	} catch {
		showError('That file is not a scene saved by Save scene.');
		return;
	}

	let unreadable = 0;
	const usable = elements.filter((elemData) => {
		if (isAcceptable(elemData)) return true;
		unreadable++;
		return false;
	});
	// Stable sort by the file's z (finite numbers only), then number them just below the canvas's lowest.
	const order = usable
		.map((elemData, index) => ({ elemData, index, z: Number.isFinite(elemData.zIndex) ? elemData.zIndex : 0 }))
		.sort((a, b) => a.z - b.z || a.index - b.index);
	const existing = editor.image.getAllElements().filter((comp) => !chrome.has(comp));
	const lowest = existing.length ? Math.min(...existing.map((comp) => comp.getZIndex())) : order.length;
	const base = lowest - order.length;

	/** Failure reasons, to tell the host. @type {Set<string>} */
	const reasons = new Set();
	let skipped = 0;
	/** What can be posted, in order: the add command of each component and its size. */
	const items = [];
	/** The file each picture of the scene was put as, so one picture used twice is put once. @type {Map<string, string>} */
	const putAs = new Map();
	for (const [index, { elemData }] of order.entries()) {
		try {
			// A fresh id and a re-based z-index, so loading the same file twice never collides.
			const comp = AbstractComponent.deserialize({ ...elemData, id: newComponentId(), zIndex: base + index });
			if (comp.isBackground()) continue;
			// A picture of the scene is a file of this table: put it, then name it (the board carries no picture itself).
			const image = /** @type {any} */ (comp).image;
			if (image && DATA_IMAGE.test(image.base64Url)) {
				let file = putAs.get(image.base64Url);
				if (!file) {
					const put = await putPicture(await (await fetch(image.base64Url)).blob());
					if (!put.ok) {
						reasons.add(put.error);
						skipped++;
						continue;
					}
					file = put.file;
					putAs.set(image.base64Url, file);
				}
				image.base64Url = `file:${file}`;
			}
			const command = editor.image.addElement(comp);
			items.push({ command, size: JSON.stringify(command.serialize()).length });
		} catch (e) {
			console.warn('Skipping an unreadable scene element', e);
			unreadable++;
		}
	}

	// The file's fog goes first, so a connected player has it before the first element of the map arrives.
	// It replaces the session's fog, whole or not at all, in one write (`fogLoad`).
	let fogLoaded = 0;
	/** Operations whose answer was lost to a dropped connection: the hub may or may not have them. */
	let fogLost = 0;
	/** Why the rest were not loaded. @type {Set<string>} */
	const fogReasons = new Set();
	if (fogOps) {
		const answer = await changeFog('fogLoad', { ops: fogOps }, true);
		if (answer.ok) fogLoaded = fogOps.length;
		else if (answer.lost) fogLost = fogOps.length;
		else fogReasons.add(answer.error ?? 'refused');
	}

	let added = 0;
	/** Accepted by the hub but not shown here because the editor was rebuilt meanwhile. */
	let sentOnly = 0;
	/** @param {typeof items} group */
	const post = (group) =>
		postSerializedCommand(
			(group.length === 1 ? group[0].command : uniteCommands(group.map((item) => item.command))).serialize()
		);
	/** @param {typeof items} group @param {{ ok: boolean, error?: string }} result */
	const settle = (group, result) => {
		if (!result.ok) {
			if (result.error) reasons.add(result.error);
			skipped += group.length;
		} else if (host.isDestroyed()) {
			// The editor may have been rebuilt while this was in flight: the hub has it, the dead canvas must not be touched.
			sentOnly += group.length;
		} else {
			// The hub has them; show them here too, each as one undoable step that is not posted a second time.
			for (const { command } of group) host.applyPosted(command);
			added += group.length;
		}
	};
	// Commands go to the hub one at a time, each waiting for the answer to the one before, so
	// several elements share one `union` command. An element that is large by itself goes alone.
	const release = host.hold();
	try {
		for (let start = 0; start < items.length && !host.isDestroyed(); ) {
			let end = start + 1;
			let bytes = items[start].size;
			while (end < items.length && bytes + items[end].size < BATCH_BYTES) bytes += items[end++].size;
			const group = items.slice(start, end);
			start = end;
			const result = await post(group);
			if (!result.ok && group.length > 1 && !result.dropped && !result.resync) {
				// The hub refused the union: one element may be the cause, so the rest still get their turn.
				for (const item of group) {
					if (host.isDestroyed()) break;
					settle([item], await post([item]));
				}
			} else settle(group, result);
		}
	} finally {
		release();
	}

	if (host.isDestroyed()) {
		const sent = added + sentOnly;
		showWarning(
			`The scene load was interrupted because the canvas was rebuilt. ${sent} of ${order.length} item${order.length === 1 ? ' was' : 's were'} sent; the rest were not.`
		);
		return;
	}

	if (added) {
		host.fit();
		// A new scene: each player seat with no token is asked to place one on it (M16)
		sceneLoaded();
	}
	const parts = [`Loaded ${added} item${added === 1 ? '' : 's'}.`];
	if (skipped) {
		parts.push(`Skipped ${skipped} that could not be shared (${[...reasons].join(' ') || 'refused'}).`);
	}
	if (unreadable) parts.push(`Skipped ${unreadable} that could not be read.`);
	if (fogOps) {
		parts.push(`Loaded ${fogLoaded} of ${fogOps.length} fog operation${fogOps.length === 1 ? '' : 's'}.`);
		if (fogReasons.size) parts.push(`Not loaded: ${[...fogReasons].join(' ')}`);
		if (fogLost) parts.push(`The connection dropped while the fog was sent, so ${fogLost} may not have reached the hub.`);
	}
	(skipped || unreadable || fogLoaded < (fogOps?.length ?? 0) ? showWarning : showAlert)(parts.join(' '));
}
