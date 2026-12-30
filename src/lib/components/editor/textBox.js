// The box a text is typed in, where js-draw's own is not as people expect: the letters stand in it where they are once they are on the
// board, Enter goes to the next line, and Escape or a press elsewhere on the board ends the writing and does nothing else.
import { TextComponent, TextTool } from 'js-draw';

/** @param {import('js-draw').Editor} editor */
export function steadyTextBox(editor) {
	for (const tool of /** @type {any[]} */ (editor.toolController.getMatchingTools(TextTool))) {
		// js-draw lifts the box by this, for its letters to stand on the line they are placed on. Where they stand in it is the style
		// sheet's rule: in the middle of a line that is as high as js-draw makes it, lower than the letters are
		tool.getTextAscent = (/** @type {string} */ text, /** @type {any} */ style) => {
			tool.initTextMeasuringCanvas();
			TextComponent.applyTextStyles(tool.textMeasuringCtx, style);
			const { fontBoundingBoxAscent, fontBoundingBoxDescent } = tool.textMeasuringCtx.measureText(text);
			const [above, below] = [Math.round(fontBoundingBoxAscent), Math.round(fontBoundingBoxDescent)];
			return above + Math.floor((Math.floor(style.size) - above - below) / 2);
		};
		const start = tool.startTextInput.bind(tool);
		tool.startTextInput = (/** @type {import('js-draw').Point2} */ at, /** @type {string} */ words) => {
			start(at, words);
			tool.textInputElem.onkeyup = (/** @type {KeyboardEvent} */ event) => {
				if (event.key !== 'Escape' || event.isComposing) return;
				tool.flushInput();
				editor.focus();
			};
		};
		const press = tool.onPointerDown.bind(tool);
		tool.onPointerDown = (/** @type {import('js-draw').PointerDownEvt} */ event) => {
			// An empty box is put where the press is
			const writing = !!tool.textInputElem?.value.trim() || !!tool.removeExistingCommand;
			if (!writing || event.allPointers.length > 1) return press(event);
			tool.flushInput();
			return true;
		};
	}
}
