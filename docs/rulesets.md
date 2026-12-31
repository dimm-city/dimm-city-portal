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
  `ruleSet` (`createSession` sends it; an unknown name is refused); its host may change it on the table's page while the table has no characters.
- Pinned by name and version at Start (`sittings.start`): the newest installed version of the chosen name, or the
  `ruleset: { name, version }` the Start names (the same name as the table's). A version this Portal lacks is
  refused with 409 at Start and at Resume; the table keeps its setting. The pin is in the record, so a sitting
  is always replayed by the version it was played with. A table opened in the browser pins none: it has no record, and plays by the newest
  installed version.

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
      browser: ['owner', 'host'], // optional: who may take it at a table opened in the browser, in place of `who`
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
(a plain object of at most 4000 bytes of JSON whose shape is the rule set's, such as Dimm City's `{ abilityId, revision, actionId }`, or none), `input` (an object of at most 4000 bytes of JSON), `op` (the operation's id, for an entry that needs an id of its own) and `rolls`, each
a copy. It returns `{ result }`, the participation's tracked values after the action: every value it has, by the
same names, each a finite number, and nothing else. Or it returns `{ error, status?, field? }`, a refusal that changes and
records nothing and answers the caller alone with its words (cut to 300 characters), its status (a 4xx; any
other is 400) and `field`, the path in the input the words are about (`note`, `debit.hp`; at most 100 characters, else left
out), which a form says at that input. An accepted action may also return `notice`, a sentence (at most 300 characters, never recorded) that the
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

- `basics`: `[{ field, label }]` — what every seat sees; `values`: `[{ field, label, less?, more?, min?, max? }]` — the tracked values, for
  those who may read them, with what a press on one sends to lower and to raise it: `{ action, input }`, the amount going to the input path `input`
  (without them only a correction changes it, for whoever may make one). `min` and `max` (safe integers, `min <= max`, either or both) are the whole
  numbers the value may hold: a value that states either takes whole numbers only, the owner's correction form bounds its input by them, and the
  Portal refuses a correction, and the starting values a person types for a new character at a table opened in the browser, outside them with
  a 400 naming the value's label and range ("HP takes a whole number from 0 to 999."). A site's own sheets and an action's result are theirs to decide. A value that states neither takes any number; `link`: `{ label, field }`, the sheet's address (drawn only for an `http(s)` address
  or a path of this site, with no white space or backslash, and opened with `rel="noopener noreferrer"`).
- `lists`: `[{ title, path, label, key?, revision?, actions?, remove?, picture? }]` — lists in the sheet (`path`), each
  entry named by `label`. `actions` is `{ path, key, label, cost, use }` (it needs the list's `key` and `revision`): `use` is
  the action a card's action runs, `cost` where its cost is in the entry (a number, a `{ min, max }` range the seat is asked
  for, or none for "no set cost"). `remove` puts a Remove button on each entry (see "Forms").
- `forms`: the forms a seat acts on a character with (see "Forms").

### Forms

A form is data: what it asks and which action it sends. The Portal draws it with the UI library's controls and knows no
game word. A seat sees a form when it may take one of its actions. A form with a `list` (the path of one of the view's lists) adds to that list and is
opened there; from the others, when there are more than one, the seat picks one.

```js
forms: [{
  label: 'Change values',                         // the form's name, in the list of forms
  // list: 'gear',                                // optional: it adds to this list, and stands at it
  about: 'Adds to or takes away from the values.', // optional: a plain sentence under it, where the name does not say enough
  inputs: [                                       // the controls, in order; `name` is the input's path (dotted: `a.b`)
    { name: 'hp', label: 'HP', kind: 'whole', min: 1, max: 99 }, // a whole number; min and max optional
    { name: 'note', label: 'Note', kind: 'text', max: 200, hint: 'The player sees this.' }, // a line of text; max (characters) optional. Any input may have a `hint`, a sentence under it
    { name: 'kind', label: 'Kind', kind: 'choice', options: [{ value: 'aug', label: 'Aug' }] }, // a fixed list
    { name: 'ref', label: 'Card', kind: 'choice', from: 'gifts', // the sitting's prepared gifts, by name (the host's)
      match: { input: 'kind', when: { aug: { has: 'augId', none: 'No prepared augs.' } } } }, // optional: narrowed by `kind`
    { name: 'card', label: 'Action', kind: 'entry', list: 'cards' } // one of the character's own card actions: sent as `ref`
  ],
  actions: [                                      // one or more; with more, the seat chooses one before sending
    { action: 'game/award', label: 'Add' },
    { action: 'game/adjust', label: 'Take away', input: { hp: 'debit.hp' }, fixed: { reason: 'table' } }
  ]
}]
```

- An input left empty is not sent. A whole number is sent as a number, anything else as the text typed or the value chosen.
  `input` maps an input's name to another path for that action; `fixed` adds values the action is always sent with.
- A `from: 'gifts'` choice may have `match: { input, when: { <value>: { has, none } } }`: `input` names a fixed choice of the
  same form, and `when` has an entry for each of its values, no other. With a value chosen, the gifts offered are those whose `data`
  has a value at the path `has`; with none, the field says `none`. Choosing another value clears the gift chosen. It only narrows
  what is offered: the command and the record line are the same, and the action still decides.
- An `entry` input (at most one a form) lists the actions on the entries of the list at `list` (a list with `actions`)
  and is sent as the action's `ref`, the same `ref` a card's Use sends.
- The seat is told at the field what the Portal can check itself (a whole number, its range, a choice); the action's own
  refusal is said at the input its `field` names (the path the action is sent the input at), else in the form. The keyboard
  goes to the first field that says what is wrong. An action with no inputs is its button alone. Nothing else is read: the record line is
  `{ action, ref?, input }` exactly as before.
- `remove` on a list is `{ action, fixed?, entry: { <input path>: [<entry field>, …] } }`: Remove on an entry, after a
  question, sends `action` with `fixed` and, for each input path, the first of the entry's fields that has a
  value. An entry with none of them has no Remove.

Who is offered an action is the action's `who`, at a table opened in the browser its `browser` where it has one, which the Portal sends with the views as
`{ action: [roles] }`; the hub enforces it again on every run. The Portal reads no number out of a sheet or a
view: the rule set's `act` does.

`views.dice` is `[{ label, value }]` (at least one, each `value` once): the dice buttons of a table that plays by the rule set, `label`
shown and `value` the dice expression asked of the hub. A page that passes its own `diceOptions` keeps them. Without it a table has the
common dice, d4 to d100, with how many of them and a whole-number modifier.

`views.items` is `{ <item type>: view }` (a type is 1 to 64 characters): how an item of that `type` is drawn in the items panel, in the
same vocabulary and as safe as the participation view. A view is `{ title?, fields?, picture?, link? }`: `title` is a dotted path into the
item's `data`; `fields` is `[{ field, label }]` (a path, a label; one with no value is left out); `picture` is `{ field, alt? }`, where
`field` is the path of a file's id (a file of the table, "Pictures" in docs/spec.md; read per request as the seat, so a seat
outside the item's audience gets nothing) and `alt` the path of its description; `link` is `{ label, field }` with the same safety as
the sheet's (`sheetHref`). `picture` is also allowed on an entry of a participation's `lists` (`{ field, alt? }` into the entry). Anything
else, or a view that is not data, is refused at startup (`viewsOk`). An item with no view for its type, or a view that finds
nothing, is the plain entry it always was: its `data.title` (or the type) and `data.text`, as text. The Dimm City package names one,
`dimm-city/reveal`; `tests/server/testRuleSet.js` shows the mechanism.

## Delivery

The session state a seat receives has `ruleset: { name, version, views, who } | null`. A participation arrives as
the viewer's own view of it (`targetChanged`, with `mine` for its owner): values and lists only for those in its
audience, basics for the others. The seat runs an action with the socket event `actionUse`
(`{ target, action, ref?, input }`) or `api.actions.use`; the result is applied and recorded as one operation and
delivered as a values change to the seats that may read the participation. A refusal goes to the caller alone.
The owner's "Correct the values" is the existing `values.correct`, drawn as the last form of the list.

## Characters written at the table

A site puts its players' characters on its tables (`targets.put`). At a table opened in the browser there is no site: a player adds, renames and
takes away their own characters, and the host anybody's (`targetPut`, `targetDelete`, docs/spec.md 4.3). The form asks for the view's `basics`, by their
labels and fields (each a key of its own, no path: `basics.name`), and a number for each of its `values`. The character starts with an empty sheet; what fills it are the rule set's own actions, so a rule
set for such tables has one that writes entries and lets `browser` name who may take it. What an action or a correction did is a line of the chat (docs/spec.md 4.9): its `notice`, and the
values it changed.

## The Dimm City rule set

`packages/ruleset-dimm-city` (`dimm-city@1.3.0`), installed by a site from `dimm-city-portal/ruleset-dimm-city`.
It tracks `hp`, `ap` and `dreamCredits` and has these actions; each refuses an input key it does not take and a
result below zero (409), but for damage, which stops at 0:

- `dimm-city/use` (owner): `ref` names a card's action in the sheet, `input` `{}`, or `{ ap }` for a cost
  that is a range; a card with no cost (`cost: null`) is played by hand and debits nothing.
- `dimm-city/adjust-spend` (owner): `{ debit: { ap?, dreamCredits? }, reason }`, debited once, with no approval.
- `dimm-city/spend` (owner): the values spent by name, `{ ap: 3, dreamCredits: 1 }`.
- `dimm-city/damage` (owner and host): `{ amount }`, a whole number from 1, taken from `hp`, which stops at 0.
- `dimm-city/award` (host): the values given by name, each a whole number from 1, and an optional `note`. A result above the most a value may hold
  (HP and AP 999, Dream Credits 999999: `limits.js`, the rule set's own) is a 400, "Use whole values from 0 to 999 for HP or AP, and 0 to 999999 for Dream Credits." The
  same limits are the `min` and `max` of its tracked values, so a correction (`values.correct`) and a character written at the table are held to them too.
- `dimm-city/adjust` (host): `{ debit: { … }, note }`, the host's adjustment, recorded as an award is.
- `dimm-city/add` (host): `{ kind, ref }`, `kind` being `ability`, `aug` or `effect` (gear is handed out with Give only; `gear` is a 409). For the first two `ref` is the id of a
  prepared gift (the Give list), whose data goes on the sheet as a Give puts it (`{ ...gift.data, entryId, gift: gift.id }`) at the end of
  `cards` or `augs`. The card must be of the kind chosen (an ability's data has an `abilityId`, an aug's a `cyberneticId`, gear neither), else a 409, "Choose the
  matching kind of prepared card."; an ability the sheet has already is a 409. An effect's `ref` is its
  text (1 to 200 characters), added to `effects` as `{ text, entryId }`.
- `dimm-city/write` (nobody at a site's table; owner and host at one opened in the browser): `{ kind, name, cost? }`, an `ability`, a piece of `gear` or an `aug` written by
  hand, `name` 1 to 100 characters, kept as the entry's `name` and its `display`, the line every list draws. An ability has one use, which costs `cost` (values by name, none for nothing).
- `dimm-city/remove` (host; at a table opened in the browser the owner too): `{ kind, ref }` with any of the four kinds (`gear` too), the first entry whose `abilityId`, `id` or `gift` is `ref` (an effect: whose `text` is `ref`).
  An unknown entry or prepared card is a 404.

What it shows (`views.js`): every seat sees the character's name, pronouns, species, two specialties (`specialties.0`, `specialties.1`) and vibe, each only when the
character has one. The lists are drawn by each entry's `display` (an effect by its `text`): a site sends a `display` with every card, gear and aug entry, and the rule set's
own `write` gives one to what it writes by hand. A site's Citizen File (`profile`, one `line` each, the first with its `portrait`) and personal play (`personalPlay`, "Custom
abilities and gear") are read-only lists. An item of the type `dimm-city/reveal` is drawn by its `title`, its `picture` and a "Read full text" link to its `href`.

Its forms (`views.js`): the host's Damage, Change values (Add sends `award`, Take away `adjust`), Add a card (the kind from a
list, the card by name from the prepared gifts of that kind: an ability's data has `abilityId`, an aug's `cyberneticId`, gear neither) and Add an effect; the owner's Damage, Spend and Use at another cost (the card's
action chosen from the sheet, sent as `adjust-spend`'s `ref`). Every list has Remove on its entries (`remove`, `{ kind, ref }`):
an ability by its `abilityId`, gear and an aug by the prepared card it came from or else its own `id`, an effect by its text. The
inputs each sends are the ones above, unchanged.

Its `give` appends `{ ...gift.data, entryId, gift: gift.id }` to the sheet's `gear` (made when the sheet has none). It hands out gear only: an ability or an aug card is a 409,
"Use Add to sheet for ability." (or `aug`), because Add to sheet is what checks the sheet can take it. The sheet a sitting returns is the one admitted, plus what a Give and the host's add and remove did.

Where the design gives no number or rule the package leaves it to the sheet's data: a card's cost is read from
the card in the sheet; no healing, rest, level or attack rules exist: the table decides a hit and records what it cost. See the package's tests for the exact input shapes
(`packages/ruleset-dimm-city/index.test.js`).
