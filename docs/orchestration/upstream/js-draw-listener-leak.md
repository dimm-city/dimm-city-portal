# js-draw leaves listeners on `document` after `Editor.remove()`

For the js-draw maintainers (repository `personalizedrefrigerator/js-draw`). Written for the project
owner to file; nothing has been posted. Found in the Dimm City Portal, which creates and destroys
an editor for every session. Checked on js-draw 1.23.1 and 1.33.0 (the latest 1.x on 2026-12-07);
the behaviour is identical in both.

## Summary

`Editor.remove()` does not take off the listeners the editor put on `document`, and a toolbar's
colour picker adds more every time a sidebar or dropdown is built. A page that creates and removes
editors, one per session in our case, grows the number of listeners on `document` without bound.
The memory cost is small (the heap stays flat in a long run); the visible effect is a colour input
that reports "open" many times for a single click.

Two sources, both in the published `dist/mjs` files (the TypeScript is not in the npm package;
the files below are compiled from `packages/js-draw/src/Editor.ts` and
`packages/js-draw/src/toolbar/AbstractToolbar.ts`):

1. `Editor` registers `copy` and `paste` listeners on `document` and never removes them.
   `remove()` still reads "TODO: Is additional cleanup necessary here?".
2. `AbstractToolbar` calls `coloris({ el: '.coloris_input', ... })` (from `@melloware/coloris`
   0.22.0) every time `setupColorPickers()` runs. Each call with `el` runs Coloris's `bindFields`,
   which adds a delegated `click` and a delegated `input` listener to `document`. The selector is
   always the same, so every call adds a duplicate. Nothing removes them (Coloris has no way to).

## Where, with file and line (compiled files in the 1.33.0 package; 1.23.1 line numbers in brackets)

| What | File | Line |
| --- | --- | --- |
| `document.addEventListener('copy', ...)` | `dist/mjs/Editor.mjs` | 317 [313] |
| `document.addEventListener('paste', ...)` | `dist/mjs/Editor.mjs` | 323 [319] |
| `remove()` (does not remove either) | `dist/mjs/Editor.mjs` | 1356 [1290] |
| `coloris({ el: '.coloris_input', ... })` inside `initColoris` | `dist/mjs/toolbar/AbstractToolbar.mjs` | 97 [97] |
| `initColoris()` run when the toolbar is built | same | 119 [119] |
| `initColoris()` run whenever a colour is added to the swatches | same | 133 [133] |
| `setupColorPickers()` run in the constructor | same | 53 [53] |
| `setupColorPickers()` run on every `setSidebarContent` | `dist/mjs/toolbar/EdgeToolbar.mjs` | 108 [107] |
| `setupColorPickers()` run when dropdown content changes | `dist/mjs/toolbar/DropdownToolbar.mjs` | 130 [131] |
| `addListener(document, 'click', selector, ...)` in `bindFields` | `@melloware/coloris/dist/esm/coloris.js` | 304 |
| `addListener(document, 'input', selector, ...)` in `bindFields` | same | 340 |

Because the sidebar and dropdown paths call `setupColorPickers()` again, the colour listeners also
grow while one editor is in use, not only across editors.

## Reproduction

Run with Node 22, `npm install js-draw playwright`, and `npx playwright install chromium`.
Save as `repro.mjs`; run `node repro.mjs`, or `node repro.mjs path/to/other/js-draw/dist/bundle.js`
for another version. It loads js-draw's own `dist/bundle.js` in a blank page, wraps
`document.addEventListener` and `removeEventListener` (and honours `{ signal }`) to keep a table of
what is still registered, then creates and removes an editor four times, once without a toolbar and
once with the default toolbar (`editor.addToolbar()`).

```js
// Counts the listeners js-draw leaves on `document` after `Editor.remove()`.
//
//   npm install js-draw playwright     (and once: npx playwright install chromium)
//   node repro.mjs [path to js-draw's dist/bundle.js]
import { chromium } from 'playwright';
import { createRequire } from 'node:module';

const bundle = process.argv[2] ?? createRequire(import.meta.url).resolve('js-draw/bundle');
const CYCLES = 4;

const browser = await chromium.launch();
const page = await browser.newPage();

// Keep a table of the listeners registered on `document` and not yet removed.
await page.addInitScript(() => {
	const live = new Map();
	const ids = new WeakMap();
	let lastId = 0;
	const id = (listener) => {
		if (!ids.has(listener)) ids.set(listener, ++lastId);
		return ids.get(listener);
	};
	const key = (type, listener, options) =>
		`${type}|${id(listener)}|${typeof options === 'object' ? !!options?.capture : !!options}`;
	const add = document.addEventListener.bind(document);
	const remove = document.removeEventListener.bind(document);
	document.addEventListener = (type, listener, options) => {
		if (listener) {
			const k = key(type, listener, options);
			live.set(k, type);
			// A listener registered with `{ signal }` goes away when the signal aborts.
			options?.signal?.addEventListener('abort', () => live.delete(k));
		}
		return add(type, listener, options);
	};
	document.removeEventListener = (type, listener, options) => {
		if (listener) live.delete(key(type, listener, options));
		return remove(type, listener, options);
	};
	window.listenersOnDocument = () => {
		const byType = {};
		for (const type of live.values()) byType[type] = (byType[type] ?? 0) + 1;
		return { total: live.size, byType };
	};
});

await page.goto('about:blank');
await page.addScriptTag({ path: bundle });

const result = await page.evaluate((cycles) => {
	const rows = [];
	for (const withToolbar of [false, true]) {
		const before = window.listenersOnDocument().total;
		for (let i = 1; i <= cycles; i++) {
			const parent = document.createElement('div');
			document.body.appendChild(parent);
			const editor = new jsdraw.Editor(parent);
			if (withToolbar) editor.addToolbar();
			editor.remove();
			parent.remove();
			const now = window.listenersOnDocument();
			rows.push({ withToolbar, cycle: i, leftOnDocument: now.total - before, byType: now.byType });
		}
	}
	return { version: JSON.stringify(jsdraw.__js_draw__version), rows };
}, CYCLES);

console.log(`js-draw ${result.version}`);
let previous = 0;
for (const row of result.rows) {
	if (row.cycle === 1) previous = 0;
	console.log(
		`${row.withToolbar ? 'with toolbar   ' : 'without toolbar'} cycle ${row.cycle}: ${row.leftOnDocument} left in total (+${row.leftOnDocument - previous} this cycle)`
	);
	previous = row.leftOnDocument;
}
const last = result.rows.at(-1);
console.log('by type after the last cycle:', JSON.stringify(last.byType));
await browser.close();
```

Output with js-draw 1.33.0:

```
js-draw {"number":"1.33.0"}
without toolbar cycle 1: 2 left in total (+2 this cycle)
without toolbar cycle 2: 4 left in total (+2 this cycle)
without toolbar cycle 3: 6 left in total (+2 this cycle)
without toolbar cycle 4: 8 left in total (+2 this cycle)
with toolbar    cycle 1: 33 left in total (+33 this cycle)
with toolbar    cycle 2: 59 left in total (+26 this cycle)
with toolbar    cycle 3: 85 left in total (+26 this cycle)
with toolbar    cycle 4: 111 left in total (+26 this cycle)
by type after the last cycle: {"copy":8,"paste":8,"click":50,"input":49,"mouseup":1,"touchend":1,"mousedown":1,"keydown":1}
```

Output with js-draw 1.23.1:

```
js-draw {"number":"1.23.1"}
without toolbar cycle 1: 2 left in total (+2 this cycle)
without toolbar cycle 2: 4 left in total (+2 this cycle)
without toolbar cycle 3: 6 left in total (+2 this cycle)
without toolbar cycle 4: 8 left in total (+2 this cycle)
with toolbar    cycle 1: 33 left in total (+33 this cycle)
with toolbar    cycle 2: 59 left in total (+26 this cycle)
with toolbar    cycle 3: 85 left in total (+26 this cycle)
with toolbar    cycle 4: 111 left in total (+26 this cycle)
by type after the last cycle: {"copy":8,"paste":8,"click":50,"input":49,"mouseup":1,"touchend":1,"mousedown":1,"keydown":1}
```

Reading it: every editor leaves 2 listeners (`copy`, `paste`). With the default toolbar it leaves
26 more per editor (12 `click`, 12 `input` and the 2 above); the first cycle shows 7 more, which
are Coloris's one-time `init` (one each of `mouseup`, `touchend`, `mousedown`, `keydown` and
`input`, and two `click`, the second being the one `init` adds for `.clr-field button`, `coloris.js`
line 1085) and are not a leak.

In the Dimm City Portal's own toolbar (more pen widgets, so more colour inputs) the same count
is 38 per session: 1 `copy`, 1 `paste`, 18 `click`, 18 `input`. Measured in the running app the same
way on 1.23.1 and on 1.33.0, over five create-and-end cycles each: 38 per cycle on both.

The effect on behaviour: after two editors have come and gone in one page, clicking one colour
input of the second editor dispatches Coloris's `open` event 38 times (19 after the first
editor), because the same delegated handler is on `document` that many times. With the patch
below it is dispatched once.

## Proposed patch

Tested by editing the compiled `dist/mjs` files of 1.33.0 and running the application against them;
the TypeScript change is the same in shape.

Part 1: register the editor's `document` listeners with an `AbortController` and abort it in
`remove()`.

```diff
--- a/dist/mjs/Editor.mjs
+++ b/dist/mjs/Editor.mjs
@@ -314,15 +314,18 @@
             this.accessibilityControlArea.value = '';
         });
         const copyHandler = new ClipboardHandler(this);
+        // Listeners on `document` are removed by `remove()`.
+        this.documentListenersAbortController = new AbortController();
+        const { signal } = this.documentListenersAbortController;
         document.addEventListener('copy', async (evt) => {
             if (!this.isEventSink(document.querySelector(':focus'))) {
                 return;
             }
             copyHandler.copy(evt);
-        });
+        }, { signal });
         document.addEventListener('paste', (evt) => {
             this.handlePaste(evt);
-        });
+        }, { signal });
     }
     updateEditorSizeVariables() {
         // Add CSS variables so that absolutely-positioned children of the editor can
@@ -1354,6 +1357,7 @@
      * again after calling this method.
      */
     remove() {
+        this.documentListenersAbortController.abort();
         this.container.remove();
         // TODO: Is additional cleanup necessary here?
         this.toolController.onEditorDestroyed();
```

Part 2: pass `el` to Coloris once per page, and later only update its settings and wrap the inputs
added since (`wrap` is part of Coloris's public API). The listeners Coloris adds belong to the page,
not to one editor, so they cannot be tied to `remove()`; adding them once is the fix.

```diff
--- a/dist/mjs/toolbar/AbstractToolbar.mjs
+++ b/dist/mjs/toolbar/AbstractToolbar.mjs
@@ -11,7 +11,7 @@
 };
 var _AbstractToolbar_listeners, _AbstractToolbar_widgetsById, _AbstractToolbar_widgetList, _AbstractToolbar_updateColoris;
 import  { EditorEventType }  from '../types.mjs';
-import { coloris, close as closeColoris, init as colorisInit } from '@melloware/coloris';
+import { coloris, wrap as wrapColoris, close as closeColoris, init as colorisInit } from '@melloware/coloris';
 import  SelectionTool  from '../tools/SelectionTool/SelectionTool.mjs';
 import  PanZoomTool  from '../tools/PanZoom.mjs';
 import  TextTool  from '../tools/TextTool.mjs';
@@ -94,14 +94,24 @@
         // (Re)init Coloris -- update the swatches list.
         const initColoris = () => {
             try {
-                coloris({
-                    el: '.coloris_input',
+                // `el` makes Coloris add click and input listeners to `document` on every call
+                // and nothing removes them. Pass it once; later calls only update the settings
+                // and wrap the inputs this toolbar has added since.
+                const options = {
                     format: 'hex',
                     selectInput: false,
                     focusInput: false,
                     themeMode: 'auto',
                     swatches,
-                });
+                };
+                if (AbstractToolbar.colorisBound) {
+                    coloris(options);
+                    wrapColoris('.coloris_input');
+                }
+                else {
+                    coloris({ ...options, el: '.coloris_input' });
+                    AbstractToolbar.colorisBound = true;
+                }
             }
             catch (err) {
                 console.warn('Failed to initialize Coloris. Error: ', err);
@@ -465,5 +475,6 @@
 }
 _AbstractToolbar_listeners = new WeakMap(), _AbstractToolbar_widgetsById = new WeakMap(), _AbstractToolbar_widgetList = new WeakMap(), _AbstractToolbar_updateColoris = new WeakMap();
 AbstractToolbar.colorisStarted = false;
+AbstractToolbar.colorisBound = false;
 AbstractToolbar.rootToolbarId = 'root-toolbar--';
 export default AbstractToolbar;
```

An alternative for part 2 is to make `bindFields` in `@melloware/coloris` skip a selector it has
already bound; that fixes every user of Coloris, not only js-draw.

## Result of the patch, same measurement

| | listeners left on `document` per create-and-end cycle (portal toolbar) |
| --- | --- |
| js-draw 1.23.1 | 38 |
| js-draw 1.33.0 | 38 |
| js-draw 1.33.0 with parts 1 and 2 | 0 |

(Measured in the portal's running application, five cycles each. With the patch the number of
js-draw's listeners on `document` is 11 while an editor exists and 9 after it is removed, in every
cycle: it no longer grows.) With the patch the colour input in the second editor is wrapped by
Coloris, opens the picker, and dispatches `open` once.
