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
   `reference/jsdraw-command-fixtures.json`: the same actions, in the same order, with the same
   markers, long strings shortened the same way. `reference/capture-formats.cjs.txt` did the
   first capture; it predates the current forms and protocol. The committed suite's helpers
   (`tests/e2e/helpers`: a running app per worker, `participant`, `hubLog`, `inApp`) are the
   quickest base for a new one; the capture script itself stays in your scratch directory. Put
   the comparison in your report even if nothing changed. Every difference is checked against
   the hub's policy (`collectEffects`, `isPlayerElement`, `checkPlayerCommand` in
   `PortalServer.js`), its tests and spec section 4.6. Replace the fixtures file, in place, with
   the new capture, and correct the version named beside it in spec 4.6.
4. **Duplicate: the workaround stays.** On 1.23.1 a `duplicate` command serializes only the ids
   of the originals, so the host's editor posts one `add-element` per copy instead, and an
   `erase` of the copies when the duplicate is undone (`serializedFor` in `Editor.js`). In
   1.33.0 (`dist/mjs/commands/Duplicate.mjs`, read on 2026-12-07) `serializeToJSON` returns
   `{ originalIds, cloneIds }`, so the copies' ids are fixed. That is not enough to post the
   command itself. An earlier version of this brief asked for that, and it was wrong:
   - **The command still carries no content.** A client that receives it builds each copy from
     its own copy of the original, when it applies the command (`cloneWithId`). Where the
     original is gone, js-draw skips that copy with a warning; where it has moved, the copy is
     made from the moved one. The host applies its own command with the copies it already
     built, so it is not affected, and the canvases disagree. It takes no race: the host
     duplicates a player's token and undoes; the player deletes the token; the host redoes, and
     only the host has the copy. A race does it too: the player moves the token while the
     host's duplicate is on its way, and the copy sits in two places.
   - **Its `inverse` removes nothing on a client that only deserialized the command.**
     `Duplicate` keeps its copies as objects and its undo erases those objects (`Erase.apply`
     looks them up with `findParent`, by identity).
   So:
   - `serializedFor` keeps doing what it does on the branch: one `add-element` per copy when a
     duplicate is done and when it is redone, an `erase` of the copies when it is undone. Only
     its comment changes, to give the reason that holds on 1.33.0.
   - The hub's handling of `duplicate` stays as it is on the branch: from a host, accepted and
     not tracked, like every command the hub cannot reduce; from a player, refused. No client
     of this project sends one. The copies reach the hub as `add-element`, which it tracks.
   - **A new field.** In 1.33.0 the command a drag produces (`selection-tool-transform`) carries
     `selectionCenter`, written as `[x, y, 0]`, and js-draw's deserializer throws on anything
     that is not an array of numbers. For players the hub holds it to the same standard as the
     rest of that command: absent, or an array of at most three finite numbers.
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
- Hub tests pass. New tests: a player posting `duplicate` in either form is refused; a
  player's drag with a malformed `selectionCenter` is refused and a well-formed one is accepted.
- The end-to-end duplicate test also undoes the duplicate and redoes it: the copies go and come
  back on every client, and for someone who joins afterwards, with the same ids, each once.
- Two more end-to-end tests, which fail if the host posts the `duplicate` command itself. In
  both, every canvas and someone who joins afterwards hold the same elements at the same
  places. (a) The host duplicates a player's token and undoes; the player deletes the token;
  the host redoes. (b) A player moves their token while the host's duplicate is on its way
  (hold back the host's incoming `newCommand`, as latency would).
- An end-to-end test in which a player drags their token on the new version.
- The end-to-end suite passes, in particular: token place and move, the player restrictions,
  host duplicate with identical ids everywhere, scene save and load, the grid overlay, the
  undecodable image.
- A new end-to-end test loads the 1.23.1 scene file and compares what arrives with what was
  saved: positions, the text and its style, the image.
- `npm run check` reports 0 errors and 0 warnings.
- The upstream report exists and its reproduction runs.

## Traps

- Toolbar markup and class names may have changed. The end-to-end helpers keep those selectors
  in one file; change them there.
- Check the `js-draw/bundledStyles` import still resolves.
- The hub accepts unknown command types from a host without tracking them. If the new version
  introduces a command type that adds or removes elements, the ownership map goes blind to it:
  look for new command types in the capture.
- **Others are working in the same files.** Items 17, 11 and 14 are changing `Editor.js`,
  `PortalStore.js` and `PortalServer.js` now, and item 11 rewrites how the editor posts
  (`share`). Keep your edits to the lines the upgrade needs. The toolchain upgrade (item 23)
  changes `package.json` and `package-lock.json` at the same time: when you rebase, never merge
  the lock file by hand; take the branch's `package.json`, set the js-draw version in it, and
  let `npm install` write the lock file again.

## Out of scope

js-draw 2.x if one exists. Any workaround for the leak. New editor features the upgrade makes
possible.

## Spec

Section 4.6 (shapes, the version) and the "Host duplicate" point in 5.6: why the copies are
still posted as adds on 1.33.0.
