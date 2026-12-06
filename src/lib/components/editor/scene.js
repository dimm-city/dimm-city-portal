import { AbstractComponent, ImageComponent } from 'js-draw';
import { postSerializedCommand, sessionName } from '../PortalStore.js';
import { showAlert, showError, showWarning } from '../StoreUtils.js';
import { TOKEN_LABEL_PREFIX, pickFile } from './tokens.js';
import { get } from 'svelte/store';

/**
 * A scene file is JSON: the serialized form of every component on the canvas, in z order, which is
 * the same form that is sent to the hub. It is lossless (ids aside) and carries no grid or tokens.
 */
const SCENE_FORMAT = 'dimm-city-scene';
const SCENE_VERSION = 1;
/** Image sources a scene may carry. Anything else (http://, file names) would make every client fetch it. */
const DATA_IMAGE = /^data:image\//;
/** How many components are posted at once while loading. */
const POST_BATCH = 25;

/**
 * Components that belong in a scene: not local chrome (grid, backdrop), not backgrounds, not player tokens.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
function sceneComponents(editor, chrome) {
	return editor.image.getAllElements().filter((comp) => {
		if (chrome.has(comp) || comp.isBackground()) {
			return false;
		}
		if (comp instanceof ImageComponent && comp.getAltText()?.startsWith(TOKEN_LABEL_PREFIX)) {
			return false;
		}
		return true;
	});
}

/**
 * Download the canvas as a scene file.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 */
export function saveScene(editor, chrome) {
	const components = sceneComponents(editor, chrome);
	const scene = {
		format: SCENE_FORMAT,
		version: SCENE_VERSION,
		name: get(sessionName) ?? '',
		elements: components.map((comp) => comp.serialize())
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
	showAlert(`Saved ${components.length} item${components.length === 1 ? '' : 's'}.`);
}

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
 * Read a scene file and add its contents for everyone. Each component is posted as its own command, so
 * one that is too large for the hub is skipped without losing the rest. Returns once everything is settled.
 * The file's own z-index values are never used: its stacking order is kept, but re-based to sit under
 * whatever is already on the canvas.
 * @param {import('js-draw').Editor} editor
 * @param {Set<import('js-draw').AbstractComponent>} chrome
 * @param {{ isDestroyed: () => boolean, applyPosted: (command: import('js-draw').Command) => void }} host
 */
export async function loadScene(editor, chrome, host) {
	const file = await pickFile('.json,application/json');
	if (!file) return;
	let elements;
	try {
		const scene = JSON.parse(await file.text());
		if (scene?.format !== SCENE_FORMAT || !Array.isArray(scene.elements)) {
			throw new Error('not a scene');
		}
		elements = scene.elements;
	} catch {
		showError('That file is not a Dimm City scene.');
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

	let added = 0;
	/** Accepted by the hub but not shown here because the editor was rebuilt meanwhile. */
	let sentOnly = 0;
	/** Failure reasons, to tell the host. @type {Set<string>} */
	const reasons = new Set();
	let skipped = 0;
	for (let i = 0; i < order.length && !host.isDestroyed(); i += POST_BATCH) {
		const results = await Promise.all(
			order.slice(i, i + POST_BATCH).map(async ({ elemData }, offset) => {
				let command;
				try {
					// A fresh id and a re-based z-index, so loading the same file twice never collides.
					const comp = AbstractComponent.deserialize({
						...elemData,
						id: newComponentId(),
						zIndex: base + i + offset
					});
					if (comp.isBackground()) return 'skip';
					command = editor.image.addElement(comp);
					const result = await postSerializedCommand(command.serialize());
					if (!result.ok) {
						if (result.error) reasons.add(result.error);
						return 'refused';
					}
				} catch (e) {
					console.warn('Skipping an unreadable scene element', e);
					return 'unreadable';
				}
				// The editor may have been rebuilt while this was in flight: the hub has it, the dead canvas must not be touched.
				if (host.isDestroyed()) return 'sent';
				// The hub has it; show it here too, as one undoable step that is not posted a second time.
				host.applyPosted(command);
				return 'added';
			})
		);
		for (const r of results) {
			if (r === 'added') added++;
			else if (r === 'sent') sentOnly++;
			else if (r === 'refused') skipped++;
			else if (r === 'unreadable') unreadable++;
		}
	}

	if (host.isDestroyed()) {
		const sent = added + sentOnly;
		showWarning(
			`The scene load was interrupted because the canvas was rebuilt. ${sent} of ${order.length} item${order.length === 1 ? ' was' : 's were'} sent; the rest were not.`
		);
		return;
	}

	const parts = [`Loaded ${added} item${added === 1 ? '' : 's'}.`];
	if (skipped) {
		parts.push(`Skipped ${skipped} that could not be shared (${[...reasons].join(' ') || 'refused'}).`);
	}
	if (unreadable) parts.push(`Skipped ${unreadable} that could not be read.`);
	(skipped || unreadable ? showWarning : showAlert)(parts.join(' '));
}
