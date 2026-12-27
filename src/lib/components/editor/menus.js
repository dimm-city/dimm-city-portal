// js-draw's own tool menus, where its options and Editor.css do not reach: their words, the parts it builds without a
// name or a state, and its colour picker.
import { on } from 'svelte/events';
import { Color4, getLocalizationTable } from 'js-draw';
import { makeIcon } from '../icons/BootstrapIconProvider.js';

/** js-draw's words, in the application's language and terms. */
export const MENU_WORDS = {
	...getLocalizationTable(['en']),
	submit: 'Place on the board',
	addAll: 'Place all on the board',
	chooseFile: 'Choose a picture',
	dragAndDropHereOrBrowse: 'Drop a picture here\nor\n{{choose a file}}',
	inputAltText: 'Describe the picture',
	describeTheImage: 'For people who can’t see it',
	decreaseImageSize: 'Make the file smaller',
	resetImage: 'Use the original',
	// Nothing to act on: the button above stands there when a picture is large
	imageSize: () => '',
	imageLoadError: () => 'That picture could not be used.',
	errorImageHasZeroSize: 'That picture is empty.',
	fileInput__loading: 'Loading…',
	colorLabel: 'Colour',
	backgroundColor: 'Background colour',
	pickColorFromScreen: 'Pick a colour from the board',
	clickToPickColorAnnouncement: 'Press the board to pick a colour',
	colorSelectionCanceledAnnouncement: 'No colour was picked',
	colorChangedAnnouncement: (/** @type {string} */ color) => `Colour changed to ${color}`,
	inputStabilization: 'Stabilisation',
	resizeImageToSelection: 'Fit page to selection',
	closeSidebar: () => 'Close'
};

/** The colour picker's names for its parts, by id. */
const PICKER_NAMES = {
	'clr-color-value': 'Colour code',
	'clr-color-area': 'Shade: use the arrow keys',
	'clr-hue-slider': 'Hue',
	'clr-alpha-slider': 'Opacity',
	'clr-close': 'Use this colour'
};

/** The two zoom buttons, which js-draw names "+" and "-". */
const ZOOM = [
	{ name: 'Zoom in', icon: 'plus-lg' },
	{ name: 'Zoom out', icon: 'dash-lg' }
];

/** Finish the menus built since the last call. @param {HTMLElement} root - the editor's element */
export function finishMenus(root) {
	// The Pan and Select menus' settings: a switch (Editor.css draws it), whose state js-draw keeps in aria-checked
	for (const setting of root.querySelectorAll('.toolbar-edgemenu .toolbar-toolContainer > .toolbar-button:not([role="switch"])')) {
		setting.setAttribute('role', 'switch');
		setting.setAttribute('aria-checked', String(setting.parentElement?.classList.contains('selected')));
	}
	for (const zoom of root.querySelectorAll('.toolbar-zoomLevelEditor:not(:has(svg))')) {
		const buttons = zoom.querySelectorAll('button');
		ZOOM.forEach(({ name, icon }, i) => {
			buttons[i].replaceChildren(makeIcon(icon));
			buttons[i].setAttribute('aria-label', name);
		});
	}
	// The colour button under the field that opens the picker shows the colour only
	for (const swatch of root.querySelectorAll('.clr-field > button:not([aria-hidden])')) {
		swatch.setAttribute('aria-hidden', 'true');
		swatch.setAttribute('tabindex', '-1');
	}
}

/**
 * js-draw takes a picked colour only when its picker closes, which only a press elsewhere did: a pen and the text tool take it
 * as it is picked, and a press on a ready colour, or Enter, closes the picker. (The page's and a selection's colour are changes
 * to the board, sent once, as the picker closes.)
 * @param {import('js-draw').Editor} editor
 * @returns {() => void} take it down
 */
export function tendColourPicker(editor) {
	const root = editor.getRootElement();
	// One for the page, outside the portal: it takes the portal's look
	const picker = /** @type {HTMLElement} */ (document.getElementById('clr-picker'));
	picker.dataset.portal = '';
	picker.dataset.dcTheme = /** @type {HTMLElement | null} */ (root.closest('[data-dc-theme]'))?.dataset.dcTheme ?? '';
	for (const [id, name] of Object.entries(PICKER_NAMES)) document.getElementById(id)?.setAttribute('aria-label', name);
	const close = /** @type {HTMLElement} */ (document.getElementById('clr-close'));

	const stops = [
		on(root, 'input', ({ target }) => {
			if (!(target instanceof HTMLInputElement) || !target.matches('.coloris_input') || target.closest('.toolbar-document-properties-widget')) return;
			const tool = /** @type {any} */ (editor.toolController.getPrimaryTools().find((one) => one.isEnabled()));
			tool?.setColor?.(Color4.fromHex(target.value));
		}),
		on(picker, 'click', ({ target }) => {
			if (target instanceof Element && target.closest('.clr-swatches button')) close.click();
		}),
		on(picker, 'keydown', (event) => {
			// On a button Enter presses it
			if (event.key !== 'Enter' || event.target instanceof HTMLButtonElement) return;
			event.preventDefault();
			close.click();
		}),
		// Escape puts the colour back and closes the picker as it goes down: coming up, it would close the menu behind it too
		on(
			document,
			'keydown',
			(event) => {
				if (event.key !== 'Escape' || !picker.classList.contains('clr-open')) return;
				document.addEventListener('keyup', (up) => up.stopPropagation(), { capture: true, once: true });
			},
			{ capture: true }
		)
	];
	return () => stops.forEach((stop) => stop());
}
