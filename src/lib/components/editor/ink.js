import { Color4, Rect2, TextComponent, TextTool, Vec2 } from 'js-draw';

/** The least contrast a drawing has with the board under it, and a text (WCAG 1.4.11 and 1.4.3). */
const READABLE = 3;
const READABLE_TEXT = 4.5;
/** The edge round the letters of a text that lies on a picture, as a part of their size: half of it is outside them. */
const EDGE = 0.08;

/** Black or white, whichever is read best on `colour`. @param {Color4} colour */
const against = (colour) => (Color4.contrastRatio(Color4.black, colour) > Color4.contrastRatio(Color4.white, colour) ? Color4.black : Color4.white);

/**
 * `ink` as it is drawn on a board of the colour `board`: as it is where it can be seen there, otherwise darker (on a light board)
 * or lighter (on a dark one), by no more than it takes. See-through ink stays as see-through as it was.
 * @param {Color4} ink @param {Color4} board @param {number} [least] - the contrast it is to have
 */
export function readableInk(ink, board, least = READABLE) {
	const solid = Color4.ofRGB(ink.r, ink.g, ink.b);
	const away = against(board);
	let shown = solid;
	for (let part = 0.05; Color4.contrastRatio(shown, board) < least && part <= 1; part += 0.05) shown = solid.mix(away, part);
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
 * the ink as it was made. A picture is the same on every screen, so what is drawn on one is drawn as it was made, a stroke as far as it
 * lies there; a text there has a thin edge round its letters, light or dark, so that it is read on any picture and where it runs out
 * onto the board.
 * js-draw has no option for this, so the editor's own renderers are wrapped.
 * @param {import('js-draw').Editor} editor @param {() => import('js-draw').ImageComponent[]} picturesOn - the pictures ink may lie on
 * @returns {() => void} Stops following the device's theme.
 */
export function keepInkReadable(editor, picturesOn) {
	/** The board's colour here, and the inks already worked out for it. */
	let board = Color4.white;
	/** Where the pictures lay when the board was last drawn: the box round each, its corners, and whether a place is on it (one may be turned).
	 * @type {{ box: import('js-draw').Rect2, corners: import('js-draw').Point2[], holds: (at: import('js-draw').Point2) => boolean }[]} */
	let pictures = [];
	/** @type {Map<string, Color4>} */
	const inks = new Map();
	/** @param {Color4} ink @param {number} least */
	function shown(ink, least) {
		const key = `${ink.toHexString()} ${least}`;
		const known = inks.get(key) ?? readableInk(ink, board, least);
		inks.set(key, known);
		return known;
	}
	/** @param {any} style @param {number} [least] */
	const styled = (style, least = READABLE) => ({ ...style, fill: shown(style.fill, least), ...(style.stroke ? { stroke: { ...style.stroke, color: shown(style.stroke.color, least) } } : {}) });
	/** How the letters of a text are drawn, and the edge round them where it lies on a picture. @param {any} style @param {import('js-draw').Rect2} box - what it takes up */
	function lettered(style, box) {
		const given = asGiven || pictures.some((picture) => picture.holds(Vec2.of(box.x, box.center.y)));
		const renderingStyle = given ? style.renderingStyle : styled(style.renderingStyle, READABLE_TEXT);
		const edged = !asGiven && pictures.some((picture) => picture.box.intersects(box));
		return { style: { ...style, renderingStyle }, edge: edged ? { color: against(renderingStyle.fill), width: style.size * EDGE } : null };
	}
	/** Every stroke and every text reaches a canvas through these methods. @param {any} renderer */
	function adapt(renderer) {
		const { startObject, flushPath, drawText } = renderer;
		/** What the object being drawn takes up: the lines of a text are placed within it. */
		let box = Rect2.empty;
		renderer.startObject = (/** @type {import('js-draw').Rect2} */ of, /** @type {any} */ clip) => {
			startObject.call(renderer, of, clip);
			box = of;
		};
		// The strokes of one object, all at once: on a picture as they were made, and beyond it in the board's shade
		renderer.flushPath = () => {
			const made = renderer.currentPaths;
			const given = () => flushPath.call(renderer);
			if (asGiven || !made?.length) return given();
			const paths = made.map((/** @type {any} */ path) => ({ ...path, style: styled(path.style) }));
			if (paths.every(({ style }, /** @type {number} */ i) => style.fill.eq(made[i].style.fill) && (!style.stroke || style.stroke.color.eq(made[i].style.stroke.color)))) return given();
			const under = pictures.filter((picture) => picture.box.intersects(box));
			if (under.some((picture) => box.corners.every(picture.holds))) return given();
			const outlines = under.map(({ corners }) => {
				const outline = new Path2D();
				for (const { x, y } of corners.map((corner) => renderer.canvasToScreen(corner))) outline.lineTo(x, y);
				outline.closePath();
				return outline;
			});
			const { ctx } = renderer;
			ctx.save();
			for (const outline of outlines) {
				const beyond = new Path2D(outline);
				beyond.rect(-1e5, -1e5, 2e5, 2e5);
				ctx.clip(beyond, 'evenodd');
			}
			renderer.currentPaths = paths;
			given();
			ctx.restore();
			if (!outlines.length) return;
			const on = new Path2D();
			for (const outline of outlines) on.addPath(outline);
			ctx.save();
			ctx.clip(on);
			renderer.currentPaths = made;
			given();
			ctx.restore();
		};
		renderer.drawText = (/** @type {string} */ text, /** @type {any} */ transform, /** @type {any} */ given) => {
			const { style, edge } = lettered(given, box);
			if (edge) drawText.call(renderer, text, transform, { ...style, renderingStyle: { fill: Color4.transparent, stroke: edge } });
			drawText.call(renderer, text, transform, style);
		};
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
	const writing = /** @type {any[]} */ (editor.toolController.getMatchingTools(TextTool)).map((tool) => {
		const { updateTextInput } = tool;
		const colour = () => {
			const input = tool.textInputElem;
			if (!input) return;
			const { style, edge } = lettered(tool.textStyle, TextComponent.fromLines((input.value || input.placeholder).split('\n'), tool.contentTransform.get(), tool.textStyle).getBBox());
			Object.assign(input.style, { color: style.renderingStyle.fill.toHexString(), paintOrder: 'stroke fill', webkitTextStroke: edge ? `${edge.width}px ${edge.color.toHexString()}` : '' });
		};
		tool.updateTextInput = () => {
			updateTextInput.call(tool);
			colour();
		};
		tool.textEditOverlay.addEventListener('input', colour);
		return colour;
	});

	// The background is drawn first, every time: the board's colour is read then, a background colour the host chose included, and
	// where the pictures are
	const { background } = /** @type {any} */ (editor.image);
	const { render } = background;
	// The canvas shows the page through it: what is under it is its container's (Editor.svelte)
	const page = /** @type {HTMLElement} */ (editor.getRootElement().closest('.editor-container'));
	background.render = (/** @type {any[]} */ ...args) => {
		const chosen = editor.estimateBackgroundColor();
		const now = Color4.fromString(getComputedStyle(page).backgroundColor).mix(Color4.ofRGB(chosen.r, chosen.g, chosen.b), chosen.a);
		const lie = picturesOn().map(({ image }) => {
			const own = new Rect2(0, 0, image.image.width, image.image.height);
			const box = own.transformedBoundingBox(image.transform);
			return { box, corners: own.corners.map((corner) => image.transform.transformVec2(corner)), holds: (/** @type {import('js-draw').Point2} */ at) => box.containsPoint(at) && own.containsPoint(image.transform.inverse().transformVec2(at)) };
		});
		const other = !now.eq(board);
		const moved = lie.length !== pictures.length || lie.some(({ box }, i) => !box.eq(pictures[i].box));
		pictures = lie;
		if (other) {
			board = now;
			inks.clear();
		}
		if (other || moved) {
			cache.rootNode = undefined;
			writing.forEach((colour) => colour());
		}
		drawAsGiven(() => render.apply(background, args));
	};

	const theme = matchMedia('(prefers-color-scheme: dark)');
	const again = () => void editor.queueRerender();
	theme.addEventListener('change', again);
	return () => theme.removeEventListener('change', again);
}
