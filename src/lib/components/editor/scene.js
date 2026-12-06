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
 * Read a scene file and add its contents for everyone. Each component is posted as its own command, so
 * one that is too large for the hub is skipped without losing the rest. Returns once everything is settled.
 * @param {import('js-draw').Editor} editor
 * @param {{ isDestroyed: () => boolean, applyPosted: (command: import('js-draw').Command) => void }} host
 */
export async function loadScene(editor, host) {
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

	let added = 0;
	let unreadable = 0;
	/** Failure reasons, to tell the host. @type {Set<string>} */
	const reasons = new Set();
	let skipped = 0;
	for (let i = 0; i < elements.length && !host.isDestroyed(); i += POST_BATCH) {
		const results = await Promise.all(
			elements.slice(i, i + POST_BATCH).map(async (elemData) => {
				let command;
				try {
					// A fresh id, so loading the same file twice (or into a live session) never collides.
					const comp = AbstractComponent.deserialize({ ...elemData, id: newComponentId() });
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
				// The hub has it; show it here too, as one undoable step that is not posted a second time.
				host.applyPosted(command);
				return 'added';
			})
		);
		for (const r of results) {
			if (r === 'added') added++;
			else if (r === 'refused') skipped++;
			else if (r === 'unreadable') unreadable++;
		}
	}

	const parts = [`Loaded ${added} item${added === 1 ? '' : 's'}.`];
	if (skipped) {
		parts.push(`Skipped ${skipped} that could not be shared (${[...reasons].join(' ') || 'refused'}).`);
	}
	if (unreadable) parts.push(`Skipped ${unreadable} that could not be read.`);
	(skipped || unreadable ? showWarning : showAlert)(parts.join(' '));
}
