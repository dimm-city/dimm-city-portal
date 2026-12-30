// What the host did on a scene stays there to be undone when they open another scene and come back, or reload the page. js-draw's
// history goes with its editor, so its steps are written down when a board is left, and handed to the next editor of that scene.
import { Command, Duplicate, SerializableCommand, uniteCommands } from 'js-draw';

/** The latest steps are kept, as many as this. */
const MAX_STEPS = 50;
const keyOf = (/** @type {string} */ table, /** @type {string} */ scene) => `dc-portal-undo:${table}:${scene}`;

/** A step made by an earlier editor. It is read when it is undone: what it is about is on the board again by then. */
export class KeptStep extends Command {
	/** What it is, once it has been undone. @type {import('js-draw').SerializableCommand | null} */
	command = null;
	/** @param {any} data */
	constructor(data) {
		super();
		this.data = data;
	}
	/** @param {import('js-draw').Editor} editor */
	apply(editor) {
		return this.command?.apply(editor);
	}
	/** @param {import('js-draw').Editor} editor */
	unapply(editor) {
		this.command ??= SerializableCommand.deserialize(this.data, editor);
		return this.command.unapply(editor);
	}
	/** @param {import('js-draw').Editor} editor */
	onDrop(editor) {
		this.command?.onDrop(editor);
	}
	/** @param {import('js-draw').Editor} editor @param {any} words */
	description(editor, words) {
		return this.command?.description(editor, words) ?? '';
	}
}

/** The steps of an editor that can be undone, oldest first. @param {import('js-draw').Editor} editor @param {import('js-draw').Command[]} steps */
function written(editor, steps) {
	const kept = [];
	for (const step of steps.slice(-MAX_STEPS).reverse()) {
		// js-draw's own copies name what they were copied from and not what they are
		const command = step instanceof Duplicate ? uniteCommands(step.duplicates.map((copy) => editor.image.addElement(copy))) : step;
		if (command instanceof KeptStep) kept.unshift(command.command?.serialize() ?? command.data);
		else if (command instanceof SerializableCommand) kept.unshift(command.serialize());
		// The steps before one that cannot be written down cannot be reached either
		else break;
	}
	return kept;
}

/** @param {string} table @param {string} scene @param {import('js-draw').Editor} editor @param {import('js-draw').Command[]} steps */
export function keepSteps(table, scene, editor, steps) {
	try {
		sessionStorage.setItem(keyOf(table, scene), JSON.stringify(written(editor, steps)));
	} catch {
		// Storage blocked or full: older steps of this scene must not be taken for the latest
		forgetSteps(table, scene);
	}
}

/** @param {string} table @param {string} scene */
export function forgetSteps(table, scene) {
	try {
		sessionStorage.removeItem(keyOf(table, scene));
	} catch {
		// Storage blocked: nothing was kept
	}
}

/** The steps kept for a scene. @param {string} table @param {string} scene @returns {KeptStep[]} */
export function keptSteps(table, scene) {
	try {
		return JSON.parse(sessionStorage.getItem(keyOf(table, scene)) ?? '[]').map((/** @type {any} */ data) => new KeptStep(data));
	} catch {
		return [];
	}
}
