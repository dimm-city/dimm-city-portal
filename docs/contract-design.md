# The Portal: complete by itself, replaceable piece by piece

2026-12-19, fourth version. A design, not built. Revised to match PR 75 as it is being implemented: the Portal stores before it confirms, a site keeps a resume point at Pause and commits a sitting at End, and a sitting closed from outside is discarded. What changed since the third version is listed in section 9.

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

**Every command carries an operation id** chosen by the caller, the sitting it belongs to and, for an item, the version it expects to change. The Portal remembers each operation's answer across restarts:

*   the same id with the same content gets the same answer, and changes nothing twice;
*   the same id with different content is refused;
*   a command for an older version of an item, or for an ended sitting, is refused and says why;
*   a deletion is remembered, so a delayed Show or update can never bring an item back.

Two identical gifts meant twice are two operations with two ids.

**A sitting** is one session of play at a table, from Start to End. Pause keeps it; Resume continues it. Each sitting has its own id, and a host whose sitting has ended cannot write to the next one.

* * *

## 4\. How a site keeps the lasting record

A site that wants the lasting copy of a table (dimm.city keeps campaigns indefinitely) does not need the Portal to call it, and does not need to watch every change:

1.  **Start or Resume.** The site puts the table, seats and items, and may import a whole room it exported earlier.
2.  **During play** the site sends commands when its own facts change: a player admitted or removed, a sheet refreshed, a table closed. The Portal never asks the site anything.
3.  **Pause.** The site reads the sitting's events and exports the room as a point to resume from, on this Portal or another. Nothing is committed yet.
4.  **End.** The site reads the sitting, commits it once and acknowledges by command. The Portal keeps the sitting's record until it is acknowledged, also when the Portal ended it by itself. Reading twice changes nothing.

What this costs: during a sitting, the Portal's storage is the only copy of tonight's play. If that storage is lost, play since the last Pause or End is lost; the site keeps everything before it.

**Closing a table from outside.** A site that loses the right to a table (a refund, an operator's override) sends a close command. The Portal refuses everything after it. The unfinished sitting is never committed, earlier Pauses included: the site keeps its record privately, for review, and applies none of it. Earlier ended sittings stay as they were.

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
| `GET /rooms/{room}` | The table as it stands, as this caller may see it. |
| `POST /rooms/{room}/sittings` | Start a sitting. Pause, resume and end it with `PATCH /rooms/{room}/sittings/{sitting}`. |
| `PATCH /rooms/{room}` `{ state: "closed" }` | Close it: end any sitting and refuse every later command. It can still be read. |
| `DELETE /rooms/{room}` | Remove it and everything in it. |
| `GET` / `PUT /rooms/{room}/export` | The whole room, board and files included, to keep or to resume on another Portal. |
| `PUT` / `DELETE /rooms/{room}/seats/{seat}` | Add or rename a seat; take it away. Taking it away disconnects whoever sits there and ends that seat's tickets. |
| `POST /rooms/{room}/seats/{seat}/invite` | A fresh invite link for that seat, where invite links are on. The old one stops working. |
| `PUT` / `PATCH` / `DELETE /rooms/{room}/items/{item}` | Put a thing on the table; show or hide it; take it off. |
| `PUT` / `DELETE /rooms/{room}/files/{file}` | A picture an item or the board refers to. |
| `GET /rooms/{room}/events?after=n` | What happened at this table, in order, as this caller may see it. |
| `POST /rooms/{room}/events/ack` `{ upTo: n }` | The site has kept everything up to `n`. |

**An item** is the one shape for everything put on a table:

```json
{ "type": "handout", "audience": "host", "audiences": ["host", "everyone"], "data": { "title": "The foreman's note" } }
```

`audiences` is optional: the audiences the host may give this item. A site sets it so a host cannot show something wider than the site allows. The Portal does not read `data`; the table's rule set draws it.

**An event** is one thing that happened, numbered, with the operation that caused it and, where there is one, its target:

```json
{ "id": 1042, "room": "c12", "sitting": "s3", "op": "a7f…", "seat": "host", "type": "item.give",
  "target": "p-81c…", "data": { "item": "radio-2" } }
```

A **target** is an opaque reference the site or rule set chose, such as one character's participation. One seat can play more than one character, and a seat can pass to another person, so anything meant for a character names its target, never its seat.

* * *

## 6\. Seat tickets

A ticket is a short-lived signed statement that one person may take one seat. It names:

*   who issued it (the site), and which Portal and room it is for;
*   the sitting, and the seat's incarnation: a seat taken away and added again is a new incarnation, and old tickets stop working;
*   the person, as an opaque id, and the name to show;
*   whether the holder may moderate, and when it expires.

A signed-in person keeps their seat on any device by asking the site for a fresh ticket.

* * *

## 7\. Who sees what

The Portal sends each thing only to the seats allowed to see it. These rules are tested by planting a marker word in every secret and searching everything each seat received.

*   **Items** go only to their audience: `"everyone"`, `"host"` or a list of seats, each by its current incarnation.
*   **Files** follow every item that refers to them: a file is sent only to a seat that may see one of those items.
*   **The board** carries no secret. Hidden material stays in items, never in shared board commands, snapshots or replays.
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
| Delete a table by itself after no change | 30 days for a table the Portal opened; off for a site's tables, which the site deletes |
| Invite links | On; a site switches them off for its tables, which are joined by ticket only |
| Private messages and rolls for guests | On |
| Who may open a table | Anyone; or only sites and the operator |
| Contract version | A table that needs a feature this Portal lacks is refused before anyone joins |

* * *

## 9\. What changed since the third version

*   **Store before confirm**, operation ids remembered across restarts, expected versions and remembered deletions (section 3). The third version said choosing the ids was enough; tests of the current Portal lost a confirmed change when the process died and duplicated one after a restart.
*   **Sittings** as a word and an id, with Pause, Resume and End, and a fence against an old host.
*   **Resume points at Pause, commit at End**, with an acknowledgement and a whole-room export (section 4), so a site keeps the lasting record without the Portal ever calling it.
*   **Close** from outside: the unfinished sitting is discarded, not committed.
*   **Targets** instead of seats for anything meant for a character. A test gave an award to the wrong character when it was addressed by seat.
*   **A site key** limited to the site's own tables, instead of the operator key.
*   **Seat tickets** with sitting and seat incarnation (section 6).
*   **Secrecy** spelled out (section 7); "the audience is the whole rule" was not enough.
*   **Settings** for auto-end, auto-delete, invite links and guests (section 8). One host seat per table.
*   **Built-in accounts** (Google and itch.io sign-in) moved to a later version. A site brings its own people; a standalone Portal works with guests and links.

## 10\. What changes in the Portal, in order

1.  **Store before confirm**, with operation ids and sittings. The smallest change that makes everything else safe.
2.  **Audiences** for items, files, the feed and the log. Largest change.
3.  **The API**, with the operator, site, host and player rule, and seat tickets.
4.  **Export, import and acknowledgement**: the site can keep the lasting record.
5.  **Built-in screens on the API**: your tables, invites, the host's panel, the log, the operator page.
6.  **Rule set per table**, with item views, actions and targets.
7.  **Pictures as files.**
8.  Later: **accounts**.

A site can start integrating after step 4. The standalone Portal is complete after step 5.
