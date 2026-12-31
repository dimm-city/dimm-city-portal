# The Portal: complete by itself, replaceable piece by piece

2026-12-19, fourth version, as built. Revised to match PR 75 as it is being implemented: the Portal stores before it confirms, a site keeps a resume point at Pause and commits a sitting at End, and a sitting closed from outside is discarded. What changed since the third version is listed in section 9. Revised again on 2026-12-20 for the managed sitting contract agreed on PR 33: one sheet per participation that play changes, prepared gifts with Give, and a player's one-time Show; the code does what this says.

## 1\. The idea

**The Portal is a whole product.** Installed alone, with no other site, a person can open a table, invite players, prepare material, play, come back next week, read what happened, end the table and delete it. An operator can see and manage every table. It is for any tabletop game.

**It has one API, and its own screens are that API's first user.** The built-in "Your tables" screen, the host's panel and the session log do nothing a site could not do: they call the same commands and read the same events.

**A site integrates by replacing only the pieces it cares about.** Everything it does not replace keeps working as built.

**The Portal never calls the site.** A site sends commands in and reads events out, when it chooses.

(Diagram: the built-in screens and an optional site both call the one API, which drives the table.)

There is the Portal, and optionally a site that is one more user of its API. Imported into a SvelteKit project, the same API is also available as functions.

* * *

## 2\. The pieces

Each piece works out of the box. Each can be replaced or added to without touching the others.

| Piece | Built in | A site replaces or extends it by |
| --- | --- | --- |
| **Who people are** | A typed name for guests. The host's link and each invite link carry the right to a seat. | Signing seat tickets for its own users (section 6). Invite links can then be switched off. |
| **Tables** | "Your tables": open one, come back to it, end it, delete it. | Calling the room commands. It can switch off "open a table" for visitors. |
| **Seats** | One host seat per table. The host makes invite links, renames and removes players. | Calling the seat commands when its own membership changes. |
| **Material** | The host's panel: add handouts, scenes and notes, show and hide them. | Putting its own items on the table, and limiting which audiences the host may give each one. Both can be used at one table. |
| **Record of play** | A log screen for each table, filtered for each reader. | Reading the event feed at Pause and End, and acknowledging what it has kept. |
| **Game rules** | "Any game": plain dice, plain items. | A rule set package: dice rules, item views, table actions and character targets. |
| **Operator** | A page that lists every table, with end and delete. | Calling the same commands with a site key that reaches only the site's own tables. |
| **Storage** | Files in the Portal's data folder. Every change is written before it is confirmed. | The `storage` option the Portal already has. |

dimm.city would replace four: who people are, tables, seats (from campaigns) and material (from the Codex and characters), add the Dimm City rule set, and read the feed at Pause and End. A small site might replace only who people are.

* * *

## 3\. Saving and confirming

**The Portal writes a change to its storage before it confirms it.** Then it shows the change to the table. A confirmed change survives a crash or restart of the Portal. A change that was never confirmed may be lost, and its sender retries it.

**Every command carries an operation id** chosen by the caller, the sitting and generation it belongs to and, for an item, the version it expects to change. The Portal remembers each operation's answer across restarts:

*   the same id with the same content gets the same answer, and changes nothing twice;
*   the same id with different content is refused;
*   a command for an older version of an item, for an ended sitting or for an older generation is refused and says why;
*   a deletion is remembered, so a delayed Show or update can never bring an item back.

Two identical gifts meant twice are two operations with two ids.

**A sitting** is one session of play at a table, from Start to End. Pause keeps it; Resume continues it. Each sitting has its own id, and a host whose sitting has ended cannot write to the next one.

**A generation** is one stretch of a sitting between a Start or Resume and the next Pause, End or close. The sitting keeps its id across a Resume; the room gets a new generation each time, also when the Resume happens on another Portal from an export. The Portal makes the generation, an opaque id, and answers it to whoever resumed. Tickets, commands, events, exports, records and acknowledgements all name their generation, and the Portal refuses any that names one that is not the room's current one. A refused stale message changes nothing: a retried old acknowledgement cannot advance, end or close the resumed room. Generations are compared only for equality, so two Resumes of one export on two Portals can never produce the same one; the site records which is current.

* * *

## 4\. How a site keeps the lasting record

A site that wants the lasting copy of a table (dimm.city keeps campaigns indefinitely) does not need the Portal to call it, and does not need to watch every change:

1.  **Start or Resume.** The site puts the table, seats and items, and may import a whole room it exported earlier.
2.  **During play** the site sends commands when its own facts change: a player admitted or removed, a table closed. It does not send character values during play (section 5a). The Portal never asks the site anything.
3.  **Pause.** The Portal freezes the sitting: nothing more is accepted in this generation. The site reads the sitting's record (section 5a) and exports the room as a point to resume from, on this Portal or another. Nothing is committed yet, and a Pause is not acknowledged.
4.  **End.** The Portal freezes the sitting for good. The site reads the record, commits it in one transaction of its own, and only then acknowledges. The Portal keeps the record until it is acknowledged, also when the Portal ended the sitting by itself. Reading twice changes nothing.

What this costs: during a sitting, the Portal's storage is the only copy of tonight's play. If that storage is lost, play since the last Pause or End is lost; the site keeps everything before it.

**Closing a table from outside.** A site that loses the right to a table (a refund that ends play, a Founder's override) sends a close command. The Portal stops accepting commands, discards the whole unfinished sitting, its earlier Pauses and every award the room confirmed in it included, and answers with a receipt that holds no gameplay. Nothing of that sitting is exported or can be read afterwards. The receipt is the only evidence, and the site keeps it privately. Sittings that ended before, and anything the site changed by itself (a character edited on its own page), stand. The Portal does not rewind the board: a site that lets the table play again deletes the room and imports its last committed export.

* * *

## 5\. The API

One set of commands. **Who is calling decides what they may do**, not which screen or server they call from.

| Caller | Proves it with | May |
| --- | --- | --- |
| **Operator** | The operator key (the Portal makes it on first start and keeps it in its data folder). | Everything, on every table. |
| **Site** | A site key the operator issues. | Everything on the tables that site opened, and nothing on others. |
| **Host** | The host seat at that table (host link or seat ticket). | Their own table, within the audiences each item allows. The built-in screens use this. |
| **Player** | Their seat. | Play. See what their audience allows. |

| Command | Meaning |
| --- | --- |
| `GET /rooms` | The tables this caller may manage. |
| `PUT /rooms/{room}` | Open a table or change its settings (section 8). |
| `GET /rooms/{room}` | The table as it stands, as this caller may see it. With `?view=access` it leaves out the items, the gift list and each participation's sheet and basics: what a site needs to decide access, at a size that does not grow with the sheets. For a site, the operator and a host it also has `retiredSeats: [{ id, incarnation }]`: for each seat id the table has had, the last incarnation that has been taken away (every one before it has been too). A seat taken away before anything was registered for it is there as well, so a site tells a removed seat from one it has not seen yet. Beside it, `hostRemovedSeats: [{ id, incarnation }]` (`[]` when none): for each seat id, the last incarnation the host removed with the Players panel's Remove in this sitting, read from the sitting's `seat.delete` lines whose actor is the host. A site's own seat delete is never in it, and it may be older than the id's entry in `retiredSeats` (the seat added again and later ended by the site). |
| `POST /rooms/{room}/sittings` | Start a sitting (on a table a site opened, only that site may; the host and the operator are refused 403). Pause, resume and end it with `PATCH /rooms/{room}/sittings/{sitting}`; on a table a site opened the host and the operator pause, resume and end it as on any table. |
| `PATCH /rooms/{room}` `{ state: "closed" }` | Close it: refuse every later command and discard the unfinished sitting. It answers a receipt; the sitting cannot be read. |
| `DELETE /rooms/{room}` | Remove it and everything in it. |
| `GET` / `PUT /rooms/{room}/export` | The whole room, board and files included, to keep or to resume on another Portal. |
| `PUT` / `DELETE /rooms/{room}/seats/{seat}` | Add or rename a seat; take it away. Taking it away disconnects whoever sits there and ends that seat's tickets. |
| `POST /rooms/{room}/seats/{seat}/invite` | A fresh invite link for that seat, where invite links are on. The old one stops working. |
| `PUT` / `PATCH` / `DELETE /rooms/{room}/items/{item}` | Put a thing on the table; show or hide it; take it off. |
| `PUT` / `DELETE /rooms/{room}/files/{file}` | A picture an item or the board refers to. The host, a site and the operator put any; a player puts the picture of their own token (3 files a seat, the players together at most half the table's files). |
| `GET /rooms/{room}/events?after=n` | What happened at this table, in order, as this caller may see it. For screens; a site reconciles from the record. |
| `GET /rooms/{room}/sittings/{sitting}/record` | The frozen record of a paused or ended sitting (section 5a). |
| `POST /rooms/{room}/sittings/{sitting}/ack` | The site has committed an ended sitting's record (section 5a). |

**An item** is the one shape for everything put on a table:

```json
{ "type": "handout", "audience": "host", "audiences": ["host", "everyone"], "data": { "title": "The foreman's note" } }
```

`audiences` is optional: the audiences the host may give this item. A site sets it so a host cannot show something wider than the site allows. The Portal does not read `data`; the table's rule set draws it.

**An event** is one thing that happened, numbered, with the operation that caused it and, where there is one, its target:

```json
{ "id": 1042, "room": "c12", "sitting": "s3", "op": "a7f…", "seat": "host", "type": "gift.give",
  "target": "p-81c…", "data": { "gift": "lantern" } }
```

A **target** is an opaque reference the site or rule set chose, such as one character's participation. One seat can play more than one character, and a seat can pass to another person, so anything meant for a character names its target, never its seat.

* * *

## 5a\. Reconciliation: Pause, End and a forced stop

A site reconciles from a **record**, never from the live feed. A record exists only for a frozen sitting, so it cannot change while it is read.

**Pause.** The site sends:

```json
PATCH /rooms/c12/sittings/s3
{ "op": "9c1e…", "generation": "g-4f2a…", "state": "paused" }
```

and the Portal answers, then and on every retry of the same `op`:

```json
{ "op": "9c1e…", "room": "c12", "sitting": "s3", "generation": "g-4f2a…",
  "state": "paused", "at": "2026-12-19T22:01:10Z",
  "finalSeq": 1187, "count": 3, "digest": "sha256:5b0c…" }
```

`GET /rooms/c12/sittings/s3/record` then gives the same header, and `…/record/operations` the operations (shown here together, for reading; the exact form is under "The record's bytes"):

```json
{ "op": "9c1e…", "room": "c12", "sitting": "s3", "generation": "g-4f2a…",
  "state": "paused", "at": "2026-12-19T22:01:10Z",
  "finalSeq": 1187, "count": 3, "digest": "sha256:5b0c…",
  "generations": [ { "id": "g-77d0…", "firstN": 1, "lastN": 2 }, { "id": "g-4f2a…", "firstN": 3, "lastN": 3 } ],
  "operations": [
    { "n": 1, "seq": 1042, "op": "a7f…", "generation": "g-77d0…", "at": "…",
      "actor": { "seat": "host", "incarnation": 1, "person": "u-19…" },
      "type": "item.audience", "data": { "item": "handout-7", "audience": ["ana", "host"] } },
    { "n": 2, "seq": 1043, "op": "b20…", "generation": "g-77d0…", "at": "…",
      "actor": { "seat": "host", "incarnation": 1, "person": "u-19…" },
      "type": "gift.give", "target": "p-81c…", "data": { "gift": "lantern" } },
    { "n": 3, "seq": 1171, "op": "c9d…", "generation": "g-4f2a…", "at": "…",
      "actor": { "seat": "ana", "incarnation": 2, "person": "u-52…" },
      "type": "action", "target": "p-81c…", "data": { "action": "dimm-city/spend", "item": "radio-2" } }
  ] }
```

**Ordinary End** is the same command with `"state": "ended"` and the same record with `"state": "ended"`. It covers the whole sitting from Start, across every Pause and generation. After its own transaction succeeds, the site acknowledges:

```json
POST /rooms/c12/sittings/s3/ack
{ "op": "e41b…", "generation": "g-4f2a…", "finalSeq": 1187, "digest": "sha256:5b0c…" }
```

The Portal answers `{ "state": "acknowledged" }` when all three match the frozen record, the same on a retry. An acknowledgement that names another generation, sequence or digest is refused and changes nothing.

**Forced stop.** The site sends, and gets back, only this:

```json
PATCH /rooms/c12
{ "op": "f003…", "state": "closed" }

{ "op": "f003…", "room": "c12", "sitting": "s3", "generation": "g-4f2a…",
  "state": "closed", "at": "2026-12-19T21:40:02Z", "finalSeq": 1160, "discarded": true }
```

No operations, no export, no record to fetch. A close names no generation: it must work when the site has lost track of the room, and it always wins. It works from any state, during a Pause too, and after it the Portal accepts nothing for that sitting or that room.

**How the site knows a record is complete, without seeing private events.**

*   `n` runs from 1 to `count` with no gap, in the order things happened. A record is complete when it holds `count` operations numbered 1 to `count` and their digest matches.
*   `seq` is the room-wide number and may skip: the numbers between belong to things that are not in the record. Nothing about those is sent, not their kind and not who took part. `finalSeq` is the last number the room gave out before it froze.
*   `digest` is SHA-256 over the operations' bytes as served (below). The header carries it, so a record read in pages or twice can be checked.
*   What is in a record: seat changes, item changes (put, audience, removed), gifts and rule-set actions, and public rolls. What is never in it: private messages, private rolls, chat text and board strokes.

**Operation ids** are the caller's and never change on a retry; a reused id with different content is refused (section 3).

### Participations

A **participation** is a target the site registers: one character taking part at this table, played from one seat. One seat may hold several, at once or one after another.

| Command | Meaning |
| --- | --- |
| `PUT /rooms/{room}/targets/{target}` `{ seat, incarnation, person?, audience?, basics?, values?, sheet?, predecessor? }` | This participation is at the table, played from that incarnation of that seat, by that person where one is named. `values`, `sheet` and `basics` are taken only when the id is new (see "The sheet"). |
| `PATCH /rooms/{room}/targets/{target}` `{ audience, expect }` | Who may see its sheet and tracked values. It changes no value and no revision. `expect` is the `audienceVersion` the site last saw, see below. |
| `DELETE /rooms/{room}/targets/{target}` | It has left. Every later operation that names it is refused. |

**An audience change names the version it expects.** Each participation has an `audienceVersion`, separate from the values' revision: 1 at registration and at a same-sitting return, one more with every accepted audience change, also one that leaves the audience as it was. `PATCH` must carry `expect`; when it is not the current version the Portal answers 409 with the current `audienceVersion`, changes nothing and shows nobody anything. So a "share" that arrives late can never undo a later "unshare": the site sends its latest intent, and after a conflict retries the still-current change with the returned version under a new operation id. The version comes back at registration, on every accepted change and in what the operator, the site and the host read of a participation; it is kept through Pause, a restart and an export. A `PUT` of an id already registered that carries an audience is refused: `PATCH` is the one way to change it. An identical retry of an accepted change gets its first answer and is not applied again.

**Gifts** are prepared before play and given from a list; see "Gifts" below.

**A scene the host shows** is the line `scene.show` with `data: { scene }`, the scene's id, on a table that keeps a record; the scene already on the table writes none.

**A retry is answered from the record.** A recorded operation is remembered for its whole sitting: a retry under the same operation id, however late, after a restart or after an import, gets the answer its record line gives and is applied once. For that, an `item.audience` line also carries the item's `version` and a `target.audience` line the `audienceVersion`.

**What a rule set must refuse.** The Portal does not read a sheet's `data`, so two checks are the rule set's: an action whose `ref` names a revision other than the sheet's, and a spend that would take a value below zero. The Portal's tests hold every installed rule set to both.

**Limits.** A table holds at most 100 files and 50 MB of them (5 MB each); its sheets, basics and gift list are at most 20 MB in all (`copy_budget_full`); a sitting's record is at most 5,000 operations and 8 MB. Past any of them the command is refused. The largest export an import takes follows from these limits and the board's bound, and is not a setting of its own.

**A full record still closes things.** The last part of a record is a reserve, in operations and bytes, for the operations that only reduce access: for each participation present its departure and one final narrowing (to the host alone, or to its owner alone when the owner could already see it), for each seat but the host's its removal, for each item its Hide and its removal. An ordinary operation is accepted only while that reserve stays free for the table as the operation leaves it; a reduction is accepted up to the limits themselves. So a full record never leaves open what a site could have closed. Once a sitting's record has refused an operation as full it takes reductions only until the next Start, whatever is freed afterwards, so a delayed Show can never follow a Hide the record could not hold; in that state a restriction that changes nothing is answered as done, with the current version. A paused import, and a Resume, are refused when the record lacks the room its table's remaining reductions need; End and close never need a line.

**Refusals a site must tell apart carry a `code`** beside the error text: `record_full`, `reserve_missing`, `copy_budget_full`, `files_full`, `stale_audience_version`, `stale_generation`, `sitting_paused`, `sitting_ended`, `room_closed`.

**A seat id names one membership.** A command that names a seat is bound to whoever holds that id when the Portal accepts it. What a seat was already shown stays with that incarnation, so a later holder of the id inherits nothing; but a Show still on its way when the id is given to someone else reaches the new holder. A site should give each membership its own id and never reuse one. A site that does reuse an id may do so only once nothing is in transit for the former holder: dropping the commands it still holds does not recall one already sent.


A character leaving while its player goes on with another, in a sitting with two generations:

```json
{ "op": "71aa…", "room": "c12", "sitting": "s3", "generation": "g-4f2a…",
  "state": "ended", "at": "2026-12-19T22:01:10Z",
  "finalSeq": 1187, "count": 6, "digest": "sha256:5b0c…",
  "export": { "digest": "sha256:c3d1…" },
  "ruleset": { "name": "dimm-city", "version": "1.4.0" },
  "generations": [
    { "id": "g-77d0…", "firstN": 1, "lastN": 4 },
    { "id": "g-4f2a…", "firstN": 5, "lastN": 6 } ],
  "targets": [
    { "target": "p-81c…", "seat": "ana", "incarnation": 1, "person": "u-52…", "state": "left", "leftN": 4, "lastN": 3,
      "rev": 2, "values": { "hp": 4, "ap": 2, "dreamCredits": 1 } },
    { "target": "p-9e07…", "seat": "ana", "incarnation": 1, "person": "u-52…", "state": "present", "lastN": 6,
      "rev": 2, "values": { "hp": 9, "ap": 1, "dreamCredits": 0 } } ] }
```

```json
{"n":1,"seq":1040,"op":"s-01…","generation":"g-77d0…","at":"…","actor":{"caller":"site"},"type":"target.put","target":"p-81c…","data":{"seat":"ana","incarnation":1,"person":"u-52…","rev":1,"result":{"hp":7,"ap":2,"dreamCredits":1}}}
{"n":2,"seq":1043,"op":"b20…","generation":"g-77d0…","at":"…","actor":{"seat":"host","incarnation":1,"person":"u-19…"},"type":"gift.give","target":"p-81c…","data":{"gift":"lantern"}}
{"n":3,"seq":1090,"op":"c9d…","generation":"g-77d0…","at":"…","actor":{"seat":"ana","incarnation":1,"person":"u-52…"},"type":"action","target":"p-81c…","data":{"action":"dimm-city/damage","input":{"amount":3},"rolls":[],"rev":2,"before":{"hp":7,"ap":2,"dreamCredits":1},"result":{"hp":4,"ap":2,"dreamCredits":1}}}
{"n":4,"seq":1101,"op":"s-02…","generation":"g-77d0…","at":"…","actor":{"caller":"site"},"type":"target.left","target":"p-81c…","data":{}}
{"n":5,"seq":1130,"op":"s-03…","generation":"g-4f2a…","at":"…","actor":{"caller":"site"},"type":"target.put","target":"p-9e07…","data":{"seat":"ana","incarnation":1,"person":"u-52…","rev":1,"result":{"hp":9,"ap":4,"dreamCredits":1}}}
{"n":6,"seq":1171,"op":"d55…","generation":"g-4f2a…","at":"…","actor":{"seat":"ana","incarnation":1,"person":"u-52…"},"type":"action","target":"p-9e07…","data":{"action":"dimm-city/spend","input":{"ap":3,"dreamCredits":1},"rolls":[],"rev":2,"before":{"hp":9,"ap":4,"dreamCredits":1},"result":{"hp":9,"ap":1,"dreamCredits":0}}}
```

*   `targets[].lastN` is the final accepted position for that participation: the last operation that named it, **not counting its `target.left`**. Its `target.put` counts, so a participation nothing happened to has the `n` of its put. `leftN` is where it left. Nothing after `leftN` names it.
*   **A participation the host's Remove took away** is `"state": "left"` in the header, with no `leftN`: the Remove is the record's `seat.delete` line (`data: { seat, incarnation }`), and the participation has no `target.left` line of its own. Its `lastN` is the last operation that named it. A site reads the departure from the header's `state`, or from the `seat.delete` line and the participation's seat and incarnation.
*   **Who may act for a participation is the site's policy; the Portal only holds to it.** The Portal never moves a participation. Where the site named a `person`, only a seat holder who is that person may act for it, so the same person reconnecting goes on and nobody else can, also if the seat is handed to them. A holder is the person their ticket names. A holder by the seat's invite link is the person a ticket named while that link was the seat's; once tickets name another person, or a new invite replaces the link, the link stands for nobody until a ticket names someone again. A site whose game lets a character pass to another player puts the participation again for the new holder; a site like Dimm City's registers a fresh participation for a new admission and leaves the old one as it was.
*   **A participation belongs to one incarnation of its seat.** A seat taken away and added again is a new incarnation, and whoever sits there cannot act for the old one's participations: such an operation is refused. Nothing moves by itself; the site puts the participation again, naming the new incarnation, if the new player is to play that character.
*   **A generation in which nothing was recorded** is listed with `"firstN": null, "lastN": null`. Every generation of the sitting is listed, in order.
*   **Where an action's result is computed.** On the Portal, by the table's rule set, in the room's one ordered queue, before the operation is stored. The rule set's action is a pure function: the target's current values and the action's input go in, the new values come out. No browser ever sends a result; one that tries has it ignored.
*   **What an action's operation holds:** `action` (its name), `input` (what was asked, as the rule set accepted it, such as spend 3 AP), `before` (the target's values going in) and `result` (the values coming out). The header's `ruleset` names the package and version that computed them.
*   **Checking it.** Each action explains itself: `before` and `input` must give `result` under that rule set. And the chain must hold: an action's `before` equals the `result` of the last action for the same participation, or, for its first, the values the site put on the table. A `before` that matches neither is a value no action explains. The last `result` for a participation is its final values.
*   **A departure racing Pause or End.** The room takes one thing at a time. The departure either gets an `n` before the freeze and is in the record, or is refused as frozen and is not. It is never half there. Refused at a Pause, the site sends it again after Resume, in the new generation and under a new operation id (the refused one keeps its refusal). Until then the participation is still present, so the site sends it before it lets that character act. Refused at an End, the site applies the departure on its own side; the record shows the participation as present to the end.

### Tracked values at the table

**Tracked values** are the numbers a rule set says it keeps for a participation (for Dimm City: HP, AP, Dream Credits). They live on the participation and belong to the table for the length of the sitting.

*   **A fresh Start** takes them from the site: each `target.put` carries the starting values the site read from the personal sheet at that moment. That is revision 1.
*   **During play the site sends no values.** A personal edit or a grant made outside play stays on the site and does not reach the table. There is no refresh, no mirrored grant and nothing to match up.
*   **Resume** starts from the frozen values and revisions in the Pause's export, here or on another Portal. The site does not send values again. A reconnect changes nothing.
*   **An ordinary End** leaves the whole result in the End's export: every participation of the sitting, left ones included, with its sheet (as Give and the host's changes left it), values and revision; the record's lines say who did what. The header carries no sheet. The site decides what reaches the personal sheet. The Portal writes no personal sheet, ever.
*   **A forced close** discards the whole unfinished sitting, every Pause included.

Only table actions change tracked values, each one an operation in the record with its real actor:

1.  a rule-set **action** (damage, spend, the host's award, the host's adjustment), allowed to whoever the rule set says;
2.  **Correct table value**: the participation's owner sets a value by hand, naming the revision they are looking at.

Each participation has a **revision**, up by one with every accepted change. A correction that names an older revision is refused, with the current revision and values.

Damage takes HP from 8 to 5, the owner corrects HP alone to 6, and the next action starts at 6 (lines from a longer record, later in a sitting). The correction names only `hp`; its `before` and `result` are the full values, with AP and Dream Credits unchanged:

```json
{"n":7,"seq":1180,"op":"d60…","generation":"g-4f2a…","at":"…","actor":{"seat":"host","incarnation":1,"person":"u-19…"},"type":"action","target":"p-9e07…","data":{"action":"dimm-city/damage","input":{"amount":3},"rolls":[],"rev":13,"before":{"hp":8,"ap":1,"dreamCredits":0},"result":{"hp":5,"ap":1,"dreamCredits":0}}}
{"n":8,"seq":1183,"op":"k-88…","generation":"g-4f2a…","at":"…","actor":{"seat":"ana","incarnation":1,"person":"u-52…"},"type":"values.correct","target":"p-9e07…","data":{"expect":13,"set":{"hp":6},"rev":14,"before":{"hp":5,"ap":1,"dreamCredits":0},"result":{"hp":6,"ap":1,"dreamCredits":0}}}
{"n":9,"seq":1186,"op":"d61…","generation":"g-4f2a…","at":"…","actor":{"seat":"ana","incarnation":1,"person":"u-52…"},"type":"action","target":"p-9e07…","data":{"action":"dimm-city/spend","input":{"ap":1},"rolls":[],"rev":15,"before":{"hp":6,"ap":1,"dreamCredits":0},"result":{"hp":6,"ap":0,"dreamCredits":0}}}
```

**An award at the table, then a spend.** The rule set says who may take each action; an award is the host's. The Portal checks that and computes the result itself. Nothing calls the site.

```json
{"n":10,"seq":1190,"op":"h-31…","generation":"g-4f2a…","at":"…","actor":{"seat":"host","incarnation":1,"person":"u-19…"},"type":"action","target":"p-9e07…","data":{"action":"dimm-city/award","input":{"dreamCredits":2,"note":"a clever plan"},"rolls":[],"rev":16,"before":{"hp":6,"ap":0,"dreamCredits":0},"result":{"hp":6,"ap":0,"dreamCredits":2}}}
{"n":11,"seq":1194,"op":"d62…","generation":"g-4f2a…","at":"…","actor":{"seat":"ana","incarnation":1,"person":"u-52…"},"type":"action","target":"p-9e07…","data":{"action":"dimm-city/spend","input":{"dreamCredits":1},"rolls":[],"rev":17,"before":{"hp":6,"ap":0,"dreamCredits":2},"result":{"hp":6,"ap":0,"dreamCredits":1}}}
```

**The chain.** A participation's `target.put` sets its starting values and is revision 1; it has a `result` and no `before`. From the next change on, every operation that changes its tracked values (`action`, `values.correct`) has a `rev` one higher than the last and a `before` equal to the last one's `result`. A break in either is a value nothing explains. Operations that change no tracked value (a gift) carry no `rev`.

**The rule set is pinned for the sitting.** Its name and version are fixed at Start, written in the export and the record's header, and a Resume, on this Portal or another, is refused before anyone joins if that exact version is not installed.

**Replaying an action.** An action's operation holds everything that went in: `input` as the rule set accepted it, `rolls` with the dice as they fell, and any `adjust` the host made, with its note. The rule set's function is pure, so the same `before`, `input` and `rolls` under the pinned version give the same `result`. A house rule is an explicit `adjust`: it shows as a stated adjustment, not as an inconsistency.

**Starting values are given once.** A participation gets its starting values in the `target.put` that first registers its id, also when it is admitted in the middle of a sitting. A later put of the same id (to move it to a new seat incarnation, say) that carries `values` is refused: an existing participation cannot be reseeded. A participation that has left keeps its id for good; the same character admitted again is a new id with its own starting values. A disconnect is not a departure: the participation stays, and a reconnect finds the same values and revision. Only the site's `DELETE` marks a departure; there is no leave action at the table.

**Access is separate from values.** Who may see something and what a value is are changed by different commands, and neither touches the other:

*   a participation's `audience` says who sees its tracked values at the table (for example its owner and the host, or everyone). Changing it writes a `target.audience` operation with no `rev`;
*   neither changes a tracked value or a revision.

### The sheet

A site binds one **sheet** of a character to its participation, for the length of the sitting: the one sheet play changes. For Dimm City this is the Citizen File: the portrait, the cards, gear and augs the owner may use, and the structured actions on them. The site decides what goes in (only what the owner has free or is directly covered for); the Portal lends nothing and looks nothing up. There is no other copy beside it.

```json
PUT /rooms/c12/targets/p-9e07…
{ "op": "s-03…", "generation": "g-4f2a…",
  "seat": "ana", "incarnation": 1, "person": "u-52…",
  "basics": { "name": "Rook", "portrait": "file:rook-small" },
  "values": { "hp": 9, "ap": 4, "dreamCredits": 1 },
  "sheet": { "type": "dimm-city", "revision": 41, "files": ["rook", "rook-small"],
    "data": { "cards": [ { "abilityId": "ab-207", "revision": 3, "name": "Ghost Step",
        "actions": [ { "actionId": "act-1", "label": "Step through", "cost": { "ap": 2 } },
                     { "actionId": "act-2", "label": "Carry another", "cost": null } ] } ],
      "gear": [], "augs": [] } } }
```

*   **Registration is one command and all or nothing.** The participation, its starting values, its sheet and its basics are stored together or not at all. Files it names are put first; a file no participation or item refers to is sent to nobody. A late admission is the same command during play.
*   **Play changes the sheet in place.** Tracked values change by rule-set actions and Correct table value; `sheet.data` changes only by a Give (below) and by the host's rule-set actions that add an ability, an aug or an effect (text), or remove any of those or a gear item, each naming an entry of the sitting's prepared gifts or the sheet (gear is handed out with Give only); the Portal fetches nothing. A later put that carries a `sheet`, `values` or `basics` is refused, so nothing reseeds it. There is no live sync from the site: an edit there reaches the table at the next fresh sitting. The Portal does not read `sheet.data`; the rule set draws it and makes a gift's change and the host's added or removed entries. Each is an action line in the record with the real actor and time, and the export's final sheet shows the result.
*   **One audience covers the sheet and the live totals**: the owner and the host by default (a host is a seat that may moderate). Everyone else gets `basics` only, while the participation is present. A participation that has left is sent to no seat, the host's included; the site and the operator still read it. `PATCH … { audience }` still exists; a site that keeps other players to the basics does not call it.
*   **That audience applies everywhere**: the sheet, the tracked values, every event about them, the files the sheet names, what a refusal says, and what a reconnect or a late join is sent. A seat outside it learns nothing but the basics, and a refusal tells it nothing it could not see. The one exception is the owner's Show, below, which stores nothing.
*   **Editing stays on the site.** The rule set's view offers "Open personal sheet", a link to the site's own permission-checked page.

**The admitted sheet stays readable and usable to the end of the sitting**: its text, media and costs, through Pause, Resume and a same-sitting return. A purchase lost, a card unpublished or content withdrawn on the site does not alter it. The site checks eligibility when it first registers the participation and again at the next fresh sitting; the Portal checks no purchase and removes a card from a sheet only when the host removes it at the table.

**What does take effect at once:** a change of audience, a departure (`DELETE` of the participation) and a forced close. Each stops delivery immediately. A departure removes the whole participation, its basics and portrait too, from every seat, the host's included. The sheet, the totals and the files are removed from every seat that loses them, and a reconnect does not bring them back. The Portal keeps the sheet for a return, the record and the export. An urgent removal of content is a forced close.

**Show.** The player whose participation it is (its seat, at its incarnation, held by its person) may show its sheet once to the other seats connected at that moment: the socket command `targetShow { target }`, answered `{ ok: true, at }`. Each of them is sent `targetShown { id, basics, values, rev, sheet, by, at }` once, with the name of the seat that showed it and when. Nothing is stored or recorded and no audience changes: a later join, a reconnect or a replacement is sent nothing of it, and no file is granted (a picture only the sheet names stays unreadable to them). The site puts in the sheet only what may be shown this way: no private journal, no Dream Master note.

### Gifts

**The host prepares possible gifts before play; the site sends them once, private to the host.**

```json
PUT /rooms/c12/sittings/s3/gifts
{ "op": "g-01…", "generation": "g-4f2a…",
  "gifts": [ { "id": "lantern", "name": "Lantern", "data": { "name": "Lantern", "codex": "item/lantern" } } ] }
```

*   Only the site and the operator put the list, in an active sitting, once a sitting: another list is refused (409); a retry of the same `op` gets the first answer, `{ ok, sitting, count }`. Each `id` is 1 to 128 of `A-Za-z0-9_-` and unique, a `name` 1 to 60 characters, `data` plain JSON of at most 10,000 bytes, the list at most 1,000,000 bytes; it counts toward the table's 20 MB of sheets.
*   The list is no item: it takes no item and no board slot, so 101 gifts open on an empty board and a full board does not stop a Give. It is in no record line, is kept through Pause and Resume, and the export carries it. The host seat is sent it (`gifts` in its session state, `giftsChanged` when it is put) and `GET /rooms/{room}` shows it to the host, the site and the operator; a player is never sent it.
*   **Give** is `POST /rooms/{room}/sittings/{sitting}/gifts/{gift}/give` `{ op, generation, target }`, or the host's socket command `giftGive { op, sitting, generation, gift, target }`, from the host seat, the site or the operator. It names a prepared gift and a present participation with a sheet. The table's rule set's pure `give({ data, gift, entryId })` gives the sheet's new `data`, `entryId` being the Give's operation id; the Dimm City rule set appends `{ ...gift.data, entryId, gift: gift.id }` to `gear`. Values and revision do not change; the owner and the host see the new sheet (`targetChanged`).
*   It is recorded as `{ "type": "gift.give", "target": "p-9e07…", "data": { "gift": "lantern" } }` with the real actor, and answered `{ ok, gift, target }`. A retry of the same operation, after a restart, a Pause and Resume or an import, gets that answer from its line and adds nothing; two operations give two entries.
*   Refused: an unknown gift or participation (404), a participation that has left or has no sheet (409), a table whose rule set has no `give` (409), a sheet past 100,000 bytes or a table past its 20 MB (413, `copy_budget_full`), a full record (409, `record_full`). Nothing at the table can be given that the site did not prepare: there is no item gift.

**A character returning in the same sitting** is a new participation with a new id and a fresh audience that takes over the old one's sheet, as play left it, and last accepted values. The site names the one it follows and sends nothing else about the character:

```json
PUT /rooms/c12/targets/p-c410…
{ "op": "s-09…", "generation": "g-b91e…", "seat": "ana", "incarnation": 2, "person": "u-52…",
  "predecessor": "p-9e07…" }
```

The Portal accepts it only when the predecessor is in this room and this sitting, has left, was bound to the same person, and has not been followed already. It copies the sheet (as play left it) and basics itself and starts the new participation at revision 1 with the predecessor's final values. A put that names a predecessor and also carries `sheet` or `values` is refused, so a return can never reseed. This works across a Pause and Resume, since the sitting is the same. In the record the `target.put` carries `predecessor` and its `result`. A fresh sitting names no predecessor and takes the current personal sheet.

**Structured actions.** The sheet supplies each action ready to use; nothing parses a card's text.

*   An action is named by three ids the site supplies and keeps stable: the ability's id, the admitted revision of that ability, and the action's id, which survives reordering and rewording for the ability's lifetime. They are recorded beside, and apart from, the operation id used for retries.
*   Using an action names all three. One that names a revision other than the sheet's is refused.
*   A `cost` is the rule set's to read, like the rest of the sheet: the Portal never looks inside it. So a rule set may give a range (`{ "ap": { "min": 1, "max": 3 } }`), and the amount chosen goes in the operation's `input`.
*   A cost the site marks as unknown or conflicting (`"cost": null`) switches automatic spending off for that action only. It can still be used by hand: the use is recorded with no debit.
*   The owner may **adjust their own spend**, with a reason. The host sees it; nobody approves it. It is recorded once, with the real actor and the actual debit, and a retry under the same operation id answers the first result. A spend that would take a value below zero is refused. Nothing changes the card. The host's adjustment is recorded the same way: one operation, the real actor, the actual debit and a note, with no approval step.

```json
{"n":13,"seq":1204,"op":"u-17…","generation":"g-4f2a…","at":"…","actor":{"seat":"ana","incarnation":1,"person":"u-52…"},"type":"action","target":"p-9e07…","data":{"action":"dimm-city/use","ref":{"abilityId":"ab-207","revision":3,"actionId":"act-1"},"input":{},"rolls":[],"rev":19,"before":{"hp":6,"ap":4,"dreamCredits":3},"result":{"hp":6,"ap":2,"dreamCredits":3}}}
{"n":14,"seq":1207,"op":"u-18…","generation":"g-4f2a…","at":"…","actor":{"seat":"ana","incarnation":1,"person":"u-52…"},"type":"action","target":"p-9e07…","data":{"action":"dimm-city/adjust-spend","ref":{"abilityId":"ab-207","revision":3,"actionId":"act-2"},"input":{"debit":{"ap":1},"reason":"carried Ben too"},"rolls":[],"rev":20,"before":{"hp":6,"ap":2,"dreamCredits":3},"result":{"hp":6,"ap":1,"dreamCredits":3}}}
```

What a cost means, what an adjustment may touch and every other Dimm City rule live in the Dimm City rule set. The Portal's part is the same for any game: the sheet is opaque, an action names a `ref`, and the rule set's pure function turns `before`, `ref`, `input` and `rolls` into `result`.

**What a site still sends during play.** Membership and nothing about values: a seat added or taken away, a participation registered or marked as left, who may see what, a close. These are the site's own facts and cannot be read from the table.

### The record's bytes, and the room export

*   The header is `GET …/record` (JSON). The operations are `GET …/record/operations`, as `application/x-ndjson`: one operation a line, each line ending in a single line feed, in `n` order, UTF-8. `?after=n&limit=m` reads a part: `after` a whole number of 0 or more, `limit` of 1 or more, else 400; without them, every line.
*   **`digest` is SHA-256 over exactly those bytes**, all lines from 1 to `count` joined as served, written `sha256:` and lowercase hex. The Portal stores each line once, when the operation is accepted, and serves it unchanged, so nobody has to agree on how to write JSON.
*   `GET /rooms/{room}/export?sitting=s3` of a frozen sitting is the room as it stood at the freeze: seats, participations, every item with its audience, version and data (host-only scene notes and their Done ticks are items whose audience is the host), the files, and the board in its final state: its last snapshot, what was drawn after it, and the fog. It has no earlier stroke history, no chat, no private message and no private roll. Its digest is SHA-256 over the export's bytes as served, and the record's header carries it as `export.digest`, which pairs the two.
*   Audience changes are operations in the record; where each item ended up is in the export.

### Close, End from Pause, and a lost acknowledgement

*   **A room id is never used again.** A closed or deleted room leaves its id, and a close leaves its receipt, behind for good. Opening a room under such an id is refused as gone.
*   **A retried close answers the original receipt**, byte for byte, also after the room was deleted.
*   **End straight from Pause** is allowed: the End names the paused generation, nothing new is accepted, and its record has the Pause's operations and digest with `"state": "ended"` and the End's own `op`.
*   **A lost End acknowledgement.** The record stays readable until it is acknowledged. After that the header stays, with `"state": "acknowledged"`, until the room is deleted, and the same acknowledgement sent again gets the same answer. So a site that does not know whether its acknowledgement arrived reads the header or sends it again; either is safe.

Fixtures the Portal ships for a site to test against:

*   a two-generation sitting, and one with an empty generation;
*   a departure before, and refused at, a Pause and an End; `lastN` beside a `target.left`;
*   a participation refused after its seat's incarnation changed; a person-bound participation refused for a replacement holder and accepted for the same person reconnecting;
*   a fresh Start that takes the starting values it is given, and a second fresh Start that takes different ones;
*   a participation admitted mid-sitting, seeded once; a put with `values` for an existing id, refused; a departure and the same character admitted again under a new id; a disconnect and reconnect with the old values and revision;
*   with both players seated: a participation's audience narrowed; later reads and the next export honour it, and every tracked value and revision is as it was;
*   an HP-only Correct table value with full `before` and `result`;
*   registration with values, sheet, basics and files: all stored or none; a second put carrying a sheet, refused;
*   a sheet and totals seen by owner and host only, basics by everyone, across events, refusals, files, a reconnect and a late join; sharing turned on and off again;
*   one image named by a sheet and by a revealed item: the reveal hidden, the sheet's audience still reads the image and every other seat is refused, also on a reconnect;
*   a participation deleted, and its audience narrowed, with the sheet, totals and files gone from the seats that lose them; the whole sheet still readable and usable by its audience after a Pause, a Resume and a same-sitting return; a card leaves the sheet only by the host's remove;
*   a return in the same sitting after a Pause, under a new id naming its predecessor, with the sheet as play left it and last values; a predecessor already followed, of another person, or still present, refused; a return carrying values, refused;
*   an action naming an old revision, refused, and a record replayed under its frozen revision; an action with an unknown cost used by hand with no debit; an owner's Adjust retried under the same operation id, debited once; an Adjust that would overdraw, refused;
*   no command by which a site can change tracked values during play: an item update to the sheet leaves them and their revision alone;
*   Correct table value between two actions, changing only the table; one refused for a stale revision; one refused from someone who is not the owner;
*   an award and a spend with no site call; an action with rolls and an adjustment, replayed;
*   values and revision kept across a reconnect and a Resume; a Resume refused for a missing rule-set version;
*   End from Pause; an acknowledgement lost and retried; a close retried, and a close during a Pause, discarding every Pause.
*   101 prepared gifts on an empty board; a Give with a full board; Give, Pause, the lost reply retried, a same-sitting return and End, the returned sheet whole and the gift once; the same operation twice and two operations; an absent, departed, unknown or sheetless recipient; a player's Show reaching the seats present and not a later join or a reconnect (`tests/server/records/gifts.test.js`).


* * *

## 6\. Seat tickets

A ticket is a short-lived signed statement that one person may take one seat. It names:

*   who issued it (the site), and which Portal and room it is for;
*   the sitting, its generation, and the seat's incarnation: a seat taken away and added again is a new incarnation, and old tickets stop working;
*   the person, as an opaque id, and the name to show; the seat's invite link then stands for that person too, until the seat is handed on;
*   whether the holder may moderate, and when it expires.

A signed-in person keeps their seat on any device by asking the site for a fresh ticket.

* * *

## 7\. Who sees what

The Portal sends each thing only to the seats allowed to see it. These rules are tested by planting a marker word in every secret and searching everything each seat received.

*   **Items** go only to their audience: `"everyone"`, `"host"` or a list of seats, each by its current incarnation.
*   **Files** follow everything that refers to them: a file is sent to a seat that may see at least one item, or one present participation's sheet or basics, that names it, and to nobody else. Each request for a file is checked this way at that moment. So an image that is on a sheet and also in a host's reveal stays readable to the sheet's audience when the reveal is hidden, and stops for everyone else. A sitting's sheet files (the sheets' and basics' pictures no item names) leave the table with it at the next Start, so a site puts a returning character's pictures again; the ended sitting's record holds no file bytes, so it stays readable and acknowledgeable without them.
*   **The board** carries no secret. Hidden material stays in items, never in shared board commands, snapshots or replays. A picture on the board is a file the board names by id (`file:<id>`), never a data URL, and a file the board names is readable by every seat, as the board is. The board's files and the files an item or a participation names are disjoint for every writer, the host included: no board command or snapshot names a file an item or a participation names, none of them names a file the board names, and a reveal is an item Show, never the board. A player may put the picture of their own token (a few files a seat, and the players together at most half the table's files).
*   **The feed and the log** are filtered for each reader, so nobody reads back what they were never shown. A player who joins later sees the table as it stands now, not its history.
*   **Hiding wins.** A Hide or deletion can never be undone by a delayed Show.
*   **Private messages and private rolls** go only to their sender and recipients. A setting can turn them off for guests.
*   **Names and counts** of hidden items are not sent either.
*   **Text from a site** is HTML, cleaned against a fixed list of allowed tags before it is drawn.

* * *

## 8\. Settings

Each set on the server, and a site can set them per table when it opens one.

| Setting | Default |
| --- | --- |
| End a sitting by itself after no activity | 30 days; can be turned off |
| Delete a table by itself after no change | 180 days for a table the Portal opened; off for a site's tables, which the site deletes |
| Invite links | On; a site switches them off for its tables, which are joined by ticket only |
| Private messages and rolls for guests | On |
| Who may open a table | Anyone; or only sites and the operator |
| Contract version | A table that needs a feature this Portal lacks is refused before anyone joins |

* * *

## 9\. What changed since the third version

*   **Store before confirm**, operation ids remembered across restarts, expected versions and remembered deletions (section 3). The third version said choosing the ids was enough; tests of the current Portal lost a confirmed change when the process died and duplicated one after a restart.
*   **Sittings** as a word and an id, with Pause, Resume and End, and a fence against an old host.
*   **Resume points at Pause, commit at End**, with an acknowledgement and a whole-room export (section 4), so a site keeps the lasting record without the Portal ever calling it.
*   **Close** from outside: the unfinished sitting is discarded, not committed, and not exported; the site gets a receipt only.
*   **Generations**: a new one at every Resume, binding tickets, commands, records and acknowledgements (section 3).
*   **Records** for reconciliation at Pause and End, with a count and a digest (section 5a).
*   **Targets** instead of seats for anything meant for a character. A test gave an award to the wrong character when it was addressed by seat.
*   **A site key** limited to the site's own tables, instead of the operator key.
*   **Seat tickets** with sitting and seat incarnation (section 6).
*   **Secrecy** spelled out (section 7); "the audience is the whole rule" was not enough.
*   **Settings** for auto-end, auto-delete, invite links and guests (section 8). One host seat per table.
*   **One sheet, prepared gifts and Show** (2026-12-20, the managed sitting contract on PR 33): the participation's sheet is the one sheet play changes, and the End's export returns it whole; the site puts a private list of prepared gifts once a sitting and Give puts one on a sheet, recorded as `gift.give`; the item gift (`POST …/items/{item}/give`, `item.give`) is gone, so a room item cannot pass as an earned gift; a player shows their own sheet once to the seats present, with nothing stored.
*   **Built-in accounts** (Google and itch.io sign-in) are the last step (section 9a). A site brings its own people; a standalone Portal works with guests and links until its operator turns a provider on.

## 9a\. Accounts on a standalone Portal

A standalone Portal can let people sign in, so that a host finds their tables and a player their seat on any device. It is off until the operator turns a provider on, and a Portal with none on works as before, with guests and links. A site that runs tables brings its own people with seat tickets and never uses this.

*   **Providers.** Google and itch.io. The operator turns each on, in the settings on their own computer or by the API with the operator key, by giving what the provider issued: for Google a client id and a client secret, for itch.io a client id. They are kept with the operator's key in the Portal's own data folder, never in an environment variable, and a secret is never shown again once saved. The settings show the redirect address to register with the provider.
*   **A person** is a row of the Portal's own: an id the Portal makes, the provider and the provider's id for the account, and a display name the person can change. No email address and no provider token is kept. A second provider's account signs in as a second person; nobody is matched by address.
*   **Signing in** is the standard authorization-code flow with PKCE and a state value, ending in a session cookie: HttpOnly, SameSite=Strict, a random token whose hash the Portal stores. Sign-out ends it.
*   **What a signed-in person gets.** A table they open is theirs: it is listed under "Your tables" wherever they sign in, and they host it without the host link. A seat they take by an invite link is bound to them, so they return to it on any device, and nobody else can take it with the same link. A guest who signs in keeps the tables and seats their browser already holds only by asking for it on their account page, which names the account: nothing is bound to an account by signing in alone, so a browser signed in to someone else's account by a trick gives that account nothing.
*   **Who may open a table** gains one value beside the existing ones: signed-in people.
*   **One gate.** A signed-in person is a caller like any other: the host of the tables they opened, the holder of the seats bound to them, nothing more. Every command still passes `authorize`; the operator's key and a site's key are unchanged, and a site's tables are never listed for or opened by a person.

* * *

## 10\. What changes in the Portal, in order

1.  **Store before confirm**, with operation ids and sittings. The smallest change that makes everything else safe.
2.  **Audiences** for items, files, the feed and the log. Largest change.
3.  **The API**, with the operator, site, host and player rule, and seat tickets.
4.  **Export, import and acknowledgement**: the site can keep the lasting record.
5.  **Built-in screens on the API**: your tables, invites, the host's panel, the log, the operator page.
6.  **Rule set per table**, with item views, actions and targets.
7.  **Pictures as files.**
8.  **Accounts** on a standalone Portal (section 9a).

A site can start integrating after step 4. The standalone Portal is complete after step 5.
