# Rule sets

A rule set is a game's rules as a module the Portal installs. The Portal knows no game: a table with no rule
set rolls plain dice and shows participations by their basics. A table with one gets that game's dice, its
tracked values' actions and its views. `packages/ruleset-dimm-city/` is the first; the `server.js` and the dev
server install it and choose it as the default of a browser-made table.

## Installing and choosing

- Installed at start: `createPortalServer(io, { ruleSets: [ruleSet, …] })`. A module that breaks this contract
  throws at startup. `GET /portal` lists the installed `{ name, version }`.
- Chosen per table, by name, as a setting of the table: `settings.ruleset` on `rooms.put` and the table manager's
  "Rule set" select (`null` clears it). A table made in the browser takes the name from the client option
  `ruleSet` (`createSession` sends it; an unknown name is refused).
- Pinned by name and version at Start (`sittings.start`): the newest installed version of the chosen name, or the
  `ruleset: { name, version }` the Start names (the same name as the table's). A version this Portal lacks is
  refused with 409 at Start and at Resume; the table keeps its setting. The pin is in the record, so a sitting
  is always replayed by the version it was played with.

## The module

```js
export default {
  name: 'dimm-city',            // no '@'
  version: '1.0.0',             // a string
  dice: { resolve, read, after, label },   // optional: the table's dice (docs/spec.md 4.7)
  actions: {
    'dimm-city/use': {
      who: ['owner'],            // 'owner' (the seat of the participation) and/or 'host'
      roll: (input) => [],       // optional: the dice expressions the Portal rolls for it
      act({ before, sheet, ref, input, rolls }) {
        return { result: { debit: { ap: 2 } }, input: {} }; // or { error: 'why', status: 409 }
      }
    }
  },
  views: { participation: { … } } // optional: data, see below
};
```

**The module is pure**: no I/O, no hub state, no clock, no randomness of its own. The Portal rolls the dice
`roll(input)` names (for example `['1d20']`), records them and passes them as `rolls` (`{ expression, values }`
each); the same `before`, `sheet`, `ref`, `input` and `rolls` give the same `result`. That is how a recorded
action is checked: replay it from the record alone (`before`, the frozen copy named by `ref`, the recorded `input`
and `rolls`) and the result is the recorded one.

`act` gets `before` (the participation's tracked values now), `sheet` (the participation's `data` and, as `ref`
names it, the frozen copy of the card), `ref` (`{ path, key, revision }` or none), `input` and `rolls`. It returns
`{ result, input? }`, where `result` is what the Portal applies and records (`debit`/`credit` by value name) and
`input` replaces the recorded input when the action worked it out (the Portal records what `act` returns, so a
cost read from the frozen copy is in the record), or `{ error, status? }`, a refusal that changes and records nothing
and says nothing but its own words.

Two refusals are the rule set's duty, and the Portal's contract tests (`tests/server/rulesets/`) check them for
every installed rule set:

1. a `ref` whose `revision` is not the frozen copy's is refused (409), never acted on;
2. a debit that would take a value below zero is refused (409): no overdraft.

## Views

`views.participation` is data (JSON, at most 20000 bytes; no code, no HTML) the Portal's components draw for a
character's participation, with live values:

- `basics`: `[{ field, label }]` — what every seat sees; `values`: `[{ field, label }]` — the tracked values, for
  those who may read them; `link`: `{ label, field }`, the sheet's address (shown only for `http(s)` or a path
  of this site).
- `lists`: `[{ title, path, key, revision, label, actions? }]` — lists in the sheet's `data` (`path`), each entry
  named by `key` with its `revision` and `label`; `actions` is `{ path, key, label, cost, use, adjust }`: `use` is
  the action to run on an entry, `cost` where its cost is in the entry (a number, a `{ min, max }` range, or none for
  "by hand, no cost"), `adjust` `{ action, label, fields }` the owner's adjust-spend.
- `actions`: `[{ action, label, fields: [{ name, label, kind }] }]` — table-level actions (spend, award, adjust);
  `kind` is `number` or `text`; a dotted `name` (`debit.ap`) is an object path of the input.

Who is offered an action is the action's `who`, which the Portal sends with the views as
`{ action: [roles] }`; the hub enforces it again on every run. The Portal reads no number out of a sheet or a
view: the rule set's `act` does.

## Delivery

The session state a seat receives has `ruleset: { name, version, views, who } | null`. A participation arrives as
the viewer's own view of it (`targetChanged`, with `mine` for its owner): values and lists only for those in its
audience, basics for the others. The seat runs an action with the socket event `actionUse`
(`{ target, action, ref?, input }`) or `api.actions.use`; the result is applied and recorded as one operation and
delivered as a values change to the seats that may read the participation. A refusal goes to the caller alone.
The owner's "Correct a value" is the existing `values.correct`.

## What the Dimm City rule set does not state

Where the design gives no number or rule the package leaves it to the sheet's data: a card's cost is read from
the card in the frozen copy; no damage, healing, rest or level rules exist. See the package's tests for the exact input shapes (`packages/ruleset-dimm-city/index.test.js`).
