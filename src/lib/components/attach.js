import { on } from 'svelte/events';
import { createAttachmentKey } from 'svelte/attachments';

// The library's Button and Field take what they do as an attachment, not as an `onclick` prop. This builds the
// spread for one, so that a component can write <Button {...click(fn)}> in markup that eslint can parse.

/**
 * An attachment as a spread prop: `<Field {...attach((el) => (input = el))} />`.
 * @param {(node: any) => void | (() => void)} fn
 */
export function attach(fn) {
	return { [createAttachmentKey()]: fn };
}

/**
 * A click handler for a library Button: `<Button {...click(() => save())}>Save</Button>`.
 * @param {(event: MouseEvent) => void} fn
 */
export function click(fn) {
	return attach((/** @type {HTMLElement} */ node) => on(node, 'click', fn));
}
