# 18: js-draw upgrade and the listener leak (closes #18)

Read `../developer-rules.md` first. This item changes a dependency, so you may run
`npm install`.

## Goal

The project runs on the current js-draw 1.x, the hub's reading of js-draw's commands is verified
against that version, and the listener leak is written up for the js-draw maintainers.

This lands before log compaction (item 12) and persistence (item 13) on purpose: both store
js-draw's serialized forms, so the version should be settled first.

## Contract

1. **Upgrade** `js-draw` from 1.23.1 to the latest 1.x (1.33.0 when this was written).
2. **Capture a scene file before you upgrade.** On 1.23.1, save a scene containing a stroke, a
   text element and an image, and commit it as a test asset. After the upgrade a test loads it.
   Scene files written by the old version must keep loading.
3. **Re-capture the command shapes** on the new version and compare them with
   `reference/jsdraw-command-fixtures.json`. `reference/capture-formats.cjs.txt` did the first
   capture; it predates the current forms and protocol and needs adapting. Put the comparison in
   your report even if nothing changed. Every difference is checked against the hub's policy
   (`collectEffects`, `isPlayerElement`, `checkPlayerCommand` in `PortalServer.js`), its tests
   and spec section 4.6. Replace the fixtures file with the new capture.
4. **Duplicate.** On 1.23.1 a `duplicate` command serializes only the ids of the originals, so
   the host's editor posts one `add-element` per copy instead (`serializedFor` in `Editor.js`).
   The newer version is reported to serialize the ids of the copies too. Read
   `Duplicate`'s `serialize` and `deserialize` in `node_modules/js-draw/dist/mjs` and decide:
   - If the serialized command now determines the copies' ids on every client: remove the
     workaround from `Editor.js`, **and** teach the hub to reduce a host's `duplicate` to `add`
     effects for the copies' ids. Both or neither. The hub lets a player place a token under
     any element id it has never seen, and js-draw resolves an add of an existing id to the
     existing element. A copy the hub did not track could therefore be claimed by a player as
     their token, then moved or erased. That is the hole the ownership map closed in round one.
   - Otherwise keep the workaround and say why.
   Players still may not post `duplicate`.
5. **The leak.** No workaround in this repository. Write the upstream report as
   `docs/orchestration/upstream/js-draw-listener-leak.md`: a minimal reproduction (create an
   editor, call `remove()`, count what is left on `document`), the listeners concerned with file
   and line references into js-draw's source, and a proposed patch that registers them with an
   `AbortController` aborted in `remove()`. Include the listener count per create-and-destroy
   cycle before and after the upgrade. The owner files it; agents do not post to other
   repositories.

## Where the project leans on js-draw internals

Check each of these still holds on the new version:

- `restrictToolsForPlayer` in `Editor.js` reads the private `controller.tools`.
- The `SelectionUpdated` handler reads `evt.selectedComponents` and `evt.tool`.
- `GridOverlay.js` finds `canvas.dryInkCanvas` and uses `Viewport.getGridSize`,
  `viewport.transform.toArray()` and `visibleRect`.
- `SafeImageComponent.js` replaces how image components render.
- `tokens.js` uses `ImageComponent.fromImage`, `uniteCommands`, `Erase`, `lookupElement`.
- `scene.js` uses `AbstractComponent.deserialize` and `comp.serialize()`.
- `Editor.js` uses `invertCommand`, `Duplicate`'s `duplicates`, `makeEdgeToolbar`, the toolbar
  widget classes and `Editor.remove()`.
- `PortalStore.js` applies remote commands with `SerializableCommand.deserialize(...).apply()`.

## Acceptance

- The fixture comparison, in your report.
- Hub tests pass. If you removed the workaround: a new test in which the host duplicates an
  element and a player then tries to place a token under a copy's id, and is refused.
- The end-to-end suite passes, in particular: token place and move, the player restrictions,
  host duplicate with identical ids everywhere, scene save and load, the grid overlay, the
  undecodable image.
- A new end-to-end test loads the 1.23.1 scene file.
- `npm run check` reports 0 errors and 0 warnings.
- The upstream report exists and its reproduction runs.

## Traps

- Toolbar markup and class names may have changed. The end-to-end helpers keep those selectors
  in one file; change them there.
- Check the `js-draw/bundledStyles` import still resolves.
- The hub accepts unknown command types from a host without tracking them. If the new version
  introduces a command type that adds or removes elements, the ownership map goes blind to it:
  look for new command types in the capture.

## Out of scope

js-draw 2.x if one exists. Any workaround for the leak. New editor features the upgrade makes
possible.

## Spec

Section 4.6 (shapes, and `duplicate` if its handling changed) and the "Host duplicate" point in
5.6.
