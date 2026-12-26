import { Color4, TextTool } from 'js-draw';

/** The least contrast ink has with the board under it (WCAG 1.4.11, graphics). */
const READABLE = 3;

/**
 * `ink` as it is drawn on a board of the colour `board`: as it is where it can be seen there, otherwise darker (on a light board)
 * or lighter (on a dark one), by no more than it takes. See-through ink stays as see-through as it was.
 * @param {Color4} ink @param {Color4} board
 */
export function readableInk(ink, board) {
	const solid = Color4.ofRGB(ink.r, ink.g, ink.b);
	const away = Color4.contrastRatio(Color4.black, board) > Color4.contrastRatio(Color4.white, board) ? Color4.black : Color4.white;
	let shown = solid;
	for (let part = 0.05; Color4.contrastRatio(shown, board) < READABLE && part <= 1; part += 0.05) shown = solid.mix(away, part);
	return shown === solid ? ink : Color4.ofRGBA(shown.r, shown.g, shown.b, ink.a);
}

/** Above zero while something is drawn whose colours are not ink: the board's background, the plate behind a seat's name. */
let asGiven = 0;
/** Draw with the colours as they are given. @param {() => void} draw */
export function drawAsGiven(draw) {
	asGiven++;
	try {
		draw();
	} finally {
		asGiven--;
	}
}

/**
 * Each person's board is light or dark, as their device asks, and a drawing keeps the colour it was made in: so ink that cannot be
 * seen on this board is drawn in a readable shade of its colour. Only the drawing on this screen: what is stored, sent and saved is
 * the ink as it was made. Pictures are drawn as they are.
 * js-draw has no option for this, so the editor's own renderers are wrapped.
 * @param {import('js-draw').Editor} editor @returns {() => void} Stops following the device's theme.
 */
export function keepInkReadable(editor) {
	/** The board's colour here, and the inks already worked out for it. */
	let board = Color4.white;
	/** @type {Map<string, Color4>} */
	const inks = new Map();
	/** @param {Color4} ink */
	function shown(ink) {
		const key = ink.toHexString();
		const known = inks.get(key) ?? readableInk(ink, board);
		inks.set(key, known);
		return known;
	}
	/** @param {any} style */
	const styled = (style) =>
		asGiven ? style : { ...style, fill: shown(style.fill), ...(style.stroke ? { stroke: { ...style.stroke, color: shown(style.stroke.color) } } : {}) };
	/** Every stroke and every text reaches a canvas through these two methods. @param {any} renderer */
	function adapt(renderer) {
		const { endPath, drawText } = renderer;
		renderer.endPath = (/** @type {any} */ style) => endPath.call(renderer, styled(style));
		renderer.drawText = (/** @type {string} */ text, /** @type {any} */ transform, /** @type {any} */ style) =>
			drawText.call(renderer, text, transform, { ...style, renderingStyle: styled(style.renderingStyle) });
		return renderer;
	}
	adapt(editor.display.getDryInkRenderer());
	adapt(editor.display.getWetInkRenderer());
	// A crowded board is drawn through a cache of smaller canvases
	const cache = /** @type {any} */ (editor.display.getCache());
	const { props } = cache.sharedState;
	const { createRenderer } = props;
	props.createRenderer = () => adapt(createRenderer());

	// Text is a page element until it is placed
	for (const tool of /** @type {any[]} */ (editor.toolController.getMatchingTools(TextTool))) {
		const { updateTextInput } = tool;
		tool.updateTextInput = () => {
			updateTextInput.call(tool);
			if (tool.textInputElem) tool.textInputElem.style.color = shown(tool.textStyle.renderingStyle.fill).toHexString();
		};
	}

	// The background is drawn first, every time: the board's colour is read then, a background colour the host chose included
	const { background } = /** @type {any} */ (editor.image);
	const { render } = background;
	background.render = (/** @type {any[]} */ ...args) => {
		const page = Color4.fromString(getComputedStyle(editor.getRootElement()).backgroundColor);
		const chosen = editor.estimateBackgroundColor();
		const now = page.mix(Color4.ofRGB(chosen.r, chosen.g, chosen.b), chosen.a);
		if (!now.eq(board)) {
			board = now;
			inks.clear();
			cache.rootNode = undefined;
		}
		drawAsGiven(() => render.apply(background, args));
	};

	const theme = matchMedia('(prefers-color-scheme: dark)');
	const again = () => void editor.queueRerender();
	theme.addEventListener('change', again);
	return () => theme.removeEventListener('change', again);
}
