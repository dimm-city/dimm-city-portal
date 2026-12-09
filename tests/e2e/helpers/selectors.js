// Everything that depends on js-draw's own markup lives here, so the js-draw upgrade changes one file.

/** The element js-draw creates for the editor. */
export const editorSelector = '.imageEditorContainer';
/** The canvas the strokes are drawn on. */
export const canvasSelector = '.imageEditorContainer canvas.dryInkCanvas';
/** The pointer-transparent grid layer the app adds over the canvas. */
export const gridSelector = '.dc-grid-overlay';
/** The body of the selection box: dragging it moves what is selected. */
export const selectionBodySelector = '.imageEditorContainer .selection-tool-selection-background';
/** The element that takes the keyboard for the editor: its shortcuts listen here. */
export const renderAreaSelector = '.imageEditorContainer .imageEditorRenderArea';
/** The pointer-transparent fog layer the app adds over the canvas. */
export const fogSelector = '.dc-fog-overlay';
