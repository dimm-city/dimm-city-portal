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
  name: 'dimm-city',            // letters, digits, '.', '_' and '-', 1 to 64 (no '@'): the id a table and a pin name
  title: 'Dimm City',           // optional: the name people are shown, 1 to 60 characters; without it they are shown `name`
  version: '1.0.0',             // a string of the same letters
  dice: { resolve, read, after, label },   // optional: the table's dice (docs/spec.md 4.7)
  actions: {
    'dimm-city/use': {
      who: ['owner'],            // 'owner' (the seat of the participation) and/or 'host'
      roll: (input) => [],       // optional: the dice expressions the Portal rolls for it (at most 8)
      act({ before, sheet, ref, input, rolls }) {
        return { result: { hp: 10, ap: 4, dreamCredits: 0 } }; // or { error: 'why', status: 409 }
      }
    }
  },
  give({ data, gift, entryId }) { // optional: a prepared gift put on a sheet
    return { data: { ...data, gear: [...(data.gear ?? []), { ...gift.data, entryId, gift: gift.id }] } }; // or { error, status }
  },
  views: { participation: { … } } // optional: data, see below
};
```

**The module is pure**: no I/O, no hub state, no clock, no randomness of its own. The Portal rolls the dice
`roll(input)` names (for example `['1d20']`), records them and passes them as `rolls` (`{ dice, values }` each);
the same `before`, `sheet`, `ref`, `input` and `rolls` give the same `result`. That is how a recorded action is
checked: replay it from the record alone (`before`, the sheet named by `ref`, the recorded `input` and
`rolls`) and the result is the recorded one.

`act` gets `before` (the participation's tracked values now), `sheet` (the participation's sheet), `ref`
(a plain object of at most 4000 bytes of JSON whose shape is the rule set's, such as Dimm City's `{ abilityId, revision, actionId }`, or none), `input` (an object of at most 4000 bytes of JSON) and `rolls`, each
a copy. It returns `{ result }`, the participation's tracked values after the action: every value it has, by the
same names, each a finite number, and nothing else. Or it returns `{ error, status? }`, a refusal that changes and
records nothing and answers the caller alone with its words (cut to 300 characters) and its status (a 4xx; any
other is 400). An accepted action may also return `notice`, a sentence (at most 300 characters, never recorded) that the
participation's seat is sent as `targetNotice({ target, text })` when someone else took the action (Dimm City's award, damage,
adjust, add and remove say what changed: "Awarded 2 Dream Credits. Note: a clever plan"); a notice that is not text is a 500.
The page shows the words as they are, to the person who asked, so they are the rule set's to write in plain
words for the people at the table: a value by its label, not its field name ("Not enough AP: Step through costs 2 and the
character has 1."), never a field name or the shape of an input. The input is recorded as it was asked: a rule set accepts it or refuses it, it never rewrites it,
so a retry is known by its record line. A result of another shape, a throw or a promise is a 500 that changes
nothing; the table goes on.

Two refusals are the rule set's duty, and the Portal's contract tests (`tests/server/rulesets/`) check them for
every installed rule set:

1. a `ref` whose `revision` is not the sheet's is refused (409), never acted on;
2. a result that would take a value below zero is refused (409): no overdraft.

`give`, also pure, is how a sitting's prepared gift goes on a participation's sheet (docs/contract-design.md, "Gifts"). It gets the
sheet's `data`, the gift (`{ id, name, data }`, as the site prepared it) and `entryId`, the Give's operation id, each a copy, and
returns `{ data }`, the sheet's new data, or `{ error, status? }` as `act` does. The Portal stores the sheet with that data, checks
only its size, and records `gift.give`; values and revision do not change. A table whose rule set has no `give` takes no gift.

An action may also change the sheet. It answers `{ result, data }`, `data` being the sheet's new data, which the Portal stores under the
same size limits as a Give and records as the action's line (the input, the real actor, the time). An action that declares `gifts: true`
is given the sitting's prepared `gifts` (copies), and every action gets `op`, the operation's id. Nothing else of the Portal knows what
the data holds, and it never fetches anything: an action can only use what the sheet and the gift list hold.

## Views

`views.participation` is data (JSON, at most 20000 bytes; no code, no HTML) the Portal's components draw for a
character's participation, with live values. The Portal refuses at startup views of any other shape; every
text is 1 to 200 characters:

- `basics`: `[{ field, label }]` — what every seat sees; `values`: `[{ field, label }]` — the tracked values, for
  those who may read them; `link`: `{ label, field }`, the sheet's address (drawn only for an `http(s)` address
  or a path of this site, with no white space or backslash, and opened with `rel="noopener noreferrer"`).
- `lists`: `[{ title, path, label, key?, revision?, actions? }]` — lists in the sheet (`path`), each entry
  named by `label`; `actions` is `{ path, key, label, cost, use, adjust? }` (it needs the list's `key` and
  `revision`): `use` is the action to run on an entry, `cost` where its cost is in the entry (a number, a
  `{ min, max }` range, or none for "no set cost"), `adjust` `{ action, label, fields }` the owner's adjust-spend.
- `actions`: `[{ action, label, fields: [{ name, label, kind }] }]` — table-level actions (damage, spend, award,
  adjust); `kind` is `number` or `text`; a dotted `name` (`debit.ap`) is an object path of the input.

Who is offered an action is the action's `who`, which the Portal sends with the views as
`{ action: [roles] }`; the hub enforces it again on every run. The Portal reads no number out of a sheet or a
view: the rule set's `act` does.

`views.dice` is `[{ label, value }]` (at least one, each `value` once): the dice buttons of a table that plays by the rule set, `label`
shown and `value` the dice expression asked of the hub. A page that passes its own `diceOptions` keeps them. Without it a table has one
plain `1d20`.

`views.items` is `{ <item type>: view }` (a type is 1 to 64 characters): how an item of that `type` is drawn in the items panel, in the
same vocabulary and as safe as the participation view. A view is `{ title?, fields?, picture?, link? }`: `title` is a dotted path into the
item's `data`; `fields` is `[{ field, label }]` (a path, a label; one with no value is left out); `picture` is `{ field, alt? }`, where
`field` is the path of a file's id (a file of the table, "Pictures" in docs/spec.md; read per request as the seat, so a seat
outside the item's audience gets nothing) and `alt` the path of its description; `link` is `{ label, field }` with the same safety as
the sheet's (`sheetHref`). `picture` is also allowed on an entry of a participation's `lists` (`{ field, alt? }` into the entry). Anything
else, or a view that is not data, is refused at startup (`viewsOk`). An item with no view for its type, or a view that finds
nothing, is the plain entry it always was: its `data.title` (or the type) and `data.text`, as text. The Dimm City package names no item
view yet: the design names `handout` only generally, so its fields are for the package's authors; `tests/server/testRuleSet.js` shows the
mechanism.

## Delivery

The session state a seat receives has `ruleset: { name, version, views, who } | null`. A participation arrives as
the viewer's own view of it (`targetChanged`, with `mine` for its owner): values and lists only for those in its
audience, basics for the others. The seat runs an action with the socket event `actionUse`
(`{ target, action, ref?, input }`) or `api.actions.use`; the result is applied and recorded as one operation and
delivered as a values change to the seats that may read the participation. A refusal goes to the caller alone.
The owner's "Correct a value" is the existing `values.correct`.

## The Dimm City rule set

`packages/ruleset-dimm-city` (`dimm-city@1.1.0`), installed by a site from `dimm-city-portal/ruleset-dimm-city`.
It tracks `hp`, `ap` and `dreamCredits` and has these actions; each refuses an input key it does not take and a
result below zero (409):

- `dimm-city/use` (owner): `ref` names a card's action in the sheet, `input` `{}`, or `{ ap }` for a cost
  that is a range; a card with no cost (`cost: null`) is played by hand and debits nothing.
- `dimm-city/adjust-spend` (owner): `{ debit: { ap?, dreamCredits? }, reason }`, debited once, with no approval.
- `dimm-city/spend` (owner): the values spent by name, `{ ap: 3, dreamCredits: 1 }`.
- `dimm-city/damage` (owner and host): `{ amount }`, a whole number from 1, taken from `hp`.
- `dimm-city/award` (host): the values given by name, each a whole number from 1, and an optional `note`.
- `dimm-city/adjust` (host): `{ debit: { … }, note }`, the host's adjustment, recorded as an award is.
- `dimm-city/add` (host): `{ kind, ref }`, `kind` being `ability`, `aug` or `effect` (gear is handed out with Give only; `gear` is a 409). For the first two `ref` is the id of a
  prepared gift (the Give list), whose data goes on the sheet as a Give puts it (`{ ...gift.data, entryId, gift: gift.id }`) at the end of
  `cards` or `augs`; an ability needs an `abilityId` in the gift's data that the sheet does not have yet. An effect's `ref` is its
  text (1 to 200 characters), added to `effects` as `{ text, entryId }`.
- `dimm-city/remove` (host): `{ kind, ref }` with any of the four kinds (`gear` too), the first entry whose `abilityId`, `id` or `gift` is `ref` (an effect: whose `text` is `ref`).
  An unknown entry or prepared card is a 404.

Its `give` appends `{ ...gift.data, entryId, gift: gift.id }` to the sheet's `gear` (made when the sheet has none). The sheet a sitting returns is the one admitted, plus what a Give and the host's add and remove did.

Where the design gives no number or rule the package leaves it to the sheet's data: a card's cost is read from
the card in the sheet; no healing, rest, level or attack rules exist: the table decides a hit and records what it cost. See the package's tests for the exact input shapes
(`packages/ruleset-dimm-city/index.test.js`).
