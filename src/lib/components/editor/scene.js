import { AbstractComponent, BackgroundComponent, uniteCommands } from 'js-draw';
import { asideTokens, changeFog, fog, openedBoard, ownedFiles, pictureUrl, players, postSerializedCommand, putPicture, sceneId, sceneLoaded, scenes } from '../PortalStore.js';
import { showAlert, showError, showWarning } from '../StoreUtils.js';
import { pickFile } from '../pickFile.js';
import { filesNamedBy, savedBoard } from './savedBoard.js';
import { inlinePictures } from '../pictureFit.js';
import { get } from 'svelte/store';

/**
 * A scene file is JSON: the serialized form of every component on the canvas, in z order, which is
 * the same form that is sent to the hub, and the fog (the hub's list of fog operations). It is lossless
 * (ids aside) and carries no grid or tokens. The board's own colour goes with it when the host chose one.
 */
const SCENE_FORMAT = 'dimm-city-scene';
const SCENE_VERSION = 1;
/** Image sources a scene may carry. Anything else (http://, file names) would make every client fetch it. */
const DATA_IMAGE = /^data:image\//;
/** Components are posted together, in one `union` command, up to about this many bytes of JSON. */
const BATCH_BYTES = 256 * 1024;

/** @typedef {{ name: string, elements: any[], fog?: Record<string, any>[], background?: string }} SceneFile */

/**
 * Everything on the canvas that is shared, the board's own colour included: not local chrome (the backdrop). The grid is not a
 * component. A snapshot is the serialized form of exactly these.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
export function sharedComponents(editor, chrome) {
	return [...editor.image.getBackgroundComponents(), ...editor.image.getAllComponents()].filter((comp) => !chrome.has(comp));
}

/**
 * What stands on the board: the shared components without its colour.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
export function canvasComponents(editor, chrome) {
	return editor.image.getAllComponents().filter((comp) => !chrome.has(comp));
}

/** The colour the host gave the board, null when none. @param {import('js-draw').Editor} editor @returns {string | null} */
export function backgroundOf(editor) {
	const comp = editor.image.getBackgroundComponents().find((one) => one instanceof BackgroundComponent);
	const colour = comp?.getStyle().color;
	return colour?.a ? colour.toHexString().slice(0, 7) : null;
}

/**
 * Components that belong in a scene: the canvas without player tokens.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
export function sceneComponents(editor, chrome) {
	const tokenIds = new Set([...get(players).map((p) => p.tokenComponentId), ...get(asideTokens)]);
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
	const name = get(scenes).find((s) => s.id === get(sceneId))?.name ?? '';
	const background = backgroundOf(editor);
	const scene = {
		format: SCENE_FORMAT,
		version: SCENE_VERSION,
		name,
		elements,
		fog: get(fog),
		...(background ? { background } : {})
	};
	const blob = new Blob([JSON.stringify(scene)], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	const base = name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
	link.href = url;
	link.download = `${base || 'scene'}.dcscene.json`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10000);
	if (missing) showWarning(`Scene saved, but ${missing} picture${missing === 1 ? ' is' : 's are'} missing from the file.`);
	else showAlert('Scene saved.');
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

/** Ask for a scene file and read it. Null when none was picked, or it is not one, which is said. @returns {Promise<SceneFile | null>} */
export async function pickScene() {
	const file = await pickFile('.json,application/json');
	if (!file) return null;
	try {
		const scene = JSON.parse(await file.text());
		if (scene?.format !== SCENE_FORMAT || !Array.isArray(scene.elements)) throw new Error('not a scene');
		const name = (typeof scene.name === 'string' && scene.name.trim()) || file.name.replace(/(\.dcscene)?\.json$/, '');
		return {
			name: name.slice(0, 60),
			elements: scene.elements,
			// A file without fog leaves the scene's as it is
			...(Array.isArray(scene.fog) ? { fog: scene.fog } : {}),
			...(/^#[0-9a-f]{6}$/i.test(scene.background) ? { background: scene.background } : {})
		};
	} catch {
		showError('That file is not a saved scene.');
		return null;
	}
}

/**
 * Add the contents of a scene file to the board, for everyone. Components are posted in groups of under 256 KB, and one
 * that is larger by itself is posted alone, so one that is too large for the hub is skipped without losing the
 * rest. Returns once everything is settled.
 * The file's own z-index values are never used: its stacking order is kept, but re-based to sit under
 * whatever is already on the canvas.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 * @param {SceneFile} scene
 * @param {{ isDestroyed: () => boolean, applyPosted: (command: import('js-draw').Command) => void, hold: () => () => void, fit: () => void, setBackground: (colour: string) => void }} host
 *   `hold` is called when the first group is about to be posted and returns what to call when the last one has settled:
 *   in between the canvas is not a quiet one (the hub has groups the canvas does not hold yet). `fit` shows the board whole,
 *   once something was loaded.
 */
export async function loadScene(editor, chrome, { elements, fog: fogOps, background }, host) {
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
					const put = await putPicture(await (await fetch(image.base64Url)).blob(), true);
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
	let fogProblem = '';
	if (fogOps) {
		const answer = await changeFog('fogLoad', { ops: fogOps }, true);
		if (answer.lost) fogProblem = 'Some of the fog may be missing.';
		else if (!answer.ok) fogProblem = `The fog could not be loaded.${answer.error ? ` ${answer.error}` : ''}`;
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
		if (sent < order.length) showWarning(`Only ${sent} of ${order.length} pieces were loaded. Open the file again.`);
		return;
	}

	if (background) host.setBackground(background);
	if (added) {
		host.fit();
		// A new scene: each player seat with no token is asked to place one on it (M16)
		sceneLoaded();
	}
	const lost = skipped + unreadable;
	const wrong = [
		...(lost ? [`${lost} piece${lost === 1 ? '' : 's'} could not be loaded.`] : []),
		...(fogProblem ? [fogProblem] : []),
		...reasons
	];
	if (wrong.length) showWarning(`${added ? 'Scene opened. ' : ''}${wrong.join(' ')}`);
	else showAlert('Scene opened.');
}

/**
 * A board on its own, in the shape a room export holds a scene set aside, and the room export's `files` entries for the pictures it names.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
export async function tableBoardOf(editor, chrome) {
	const elements = sharedComponents(editor, chrome).map((comp) => comp.serialize());
	return { board: savedBoard(openedBoard(), elements, get(fog)), files: await ownedFiles(filesNamedBy(elements)) };
}
