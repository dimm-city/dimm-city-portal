# Fixtures for a site

The tests below are the "step 4 fixtures" of `docs/contract-design.md` section 5a, one test or more for each item of its list. Each
fails if the behaviour it names breaks. Run all of them with:

```
npm run test:server -- records
```

Test names are given as they start; all files are in `tests/server/records/`. Helpers: `recordFixtures.js` (a table with seats,
files and a pinned rule set), `tests/server/testRuleSet.js` (the small rule set the tests use: `test/use`, `test/adjust-spend`,
`test/spend`, `test/award`, `test/attack`).

| Item of the list | File | Test |
| --- | --- | --- |
| a two-generation sitting, and one with an empty generation | `sittings.test.js` | "a two-generation sitting…"; "a generation in which nothing was recorded…" |
| a departure before, and refused at, a Pause and an End; `lastN` beside a `target.left` | `sittings.test.js` | "a departure before a Pause…"; "a departure refused at a Pause…"; "a departure before an End…"; "a departure refused at an End…" |
| refused after the seat's incarnation changed; person-bound, replacement holder and same person | `participations.test.js` | "a participation is refused to a seat whose incarnation changed…"; "a person-bound participation…" |
| a fresh Start takes its starting values; a second one takes different ones | `participations.test.js` | "a fresh Start takes the starting values it is given…" |
| admitted mid-sitting, seeded once; put with `values` for an existing id; departure and re-admission; disconnect and reconnect | `participations.test.js` | "a participation admitted mid-sitting is seeded once…"; "a departure and the same character admitted again…"; "a disconnect is not a departure…" |
| audience narrowed; reads and the next export honour it | `participations.test.js` | "with both players seated, a participation's audience narrowed…" |
| an HP-only Correct table value with full `before` and `result` | `participations.test.js` | "an HP-only correction names the revision…" |
| registration all stored or none; a second put carrying a copy refused | `participations.test.js` | "registration with values, copy, basics and files is all stored or none…"; "a second put carrying a copy is refused…" |
| a copy and totals to owner and host only, basics to everyone; sharing on and off | `frozenCopy.test.js` | "a copy and totals are seen by the owner and the host only…"; "sharing turned on and off again…" |
| one image named by a copy and a revealed item | `frozenCopy.test.js` | "one image named by a frozen copy and by a revealed item…"; "an item's files go to the seats that may see the item…" |
| a participation deleted, audience narrowed; the copy after Pause, Resume and return; no command removes one card | `frozenCopy.test.js` | "a participation deleted, and its audience narrowed…"; "the whole copy is still readable and usable…"; "there is no command that removes one card…" |
| a return in the same sitting naming its predecessor; the refusals | `frozenCopy.test.js` | "a return in the same sitting after a Pause…"; "a predecessor already followed, of another person or still present is refused…" |
| an old revision refused, a record replayed; unknown cost by hand; Adjust retried once; an overdraw refused | `actions.test.js` | "an action naming an old revision is refused…"; "an action with an unknown cost is used by hand…"; "an owner's Adjust retried under the same operation id…"; "the host's adjustment…" |
| no command by which a site changes values during play | `participations.test.js` | "no command changes tracked values during play…" |
| Correct table value between two actions; stale revision; not the owner | `participations.test.js` | "a correction between two actions…"; "a correction for a stale revision is refused…" |
| an award and a spend with no site call; an action with rolls and an adjustment, replayed | `actions.test.js` | "an award and a spend with no site call…"; "an action with rolls and an adjustment is replayed…" |
| values and revision kept across a reconnect and a Resume; a Resume refused for a missing rule-set version | `participations.test.js`, `export.test.js` | "a disconnect is not a departure…"; "after a Resume the participation has the values and revision it had at the Pause…"; "a Resume is refused, before anyone joins, where the pinned rule-set version is not installed…" |
| End from Pause; an acknowledgement lost and retried; a close retried; a close during a Pause | `sittings.test.js` | "End straight from a Pause…"; "an acknowledgement must match the record; one lost and sent again…"; "a close names no generation… a retried close answers it byte for byte"; "a close during a Pause discards every Pause…"; "a close with seats connected…" |
| `item.give`; item changes in the record | `gaps.test.js` | "a gift is an operation of the sitting…"; "an unknown or deleted item…"; "a gift on a paused or an ended sitting is refused…"; "a gift is not a socket event…" |
| a recorded operation answered from its line: after 500 later operations, a restart and an import; no answer in the metadata; sharing on, off and the "on" retried | `gaps.test.js` | "a retry of a recorded action, correction or gift after more than 500…"; "a recorded operation of an imported sitting is answered from its line…"; "no answer of a recorded operation is kept…"; "sharing turned on and off…" |
| an ended sitting exported after a forced close (also after a restart); a closed table's view | `gaps.test.js` | "is still exported, as the bytes its header names…"; "a closed table's view is its state and its receipt…" |
| public rolls in the record, private never; none on an ended sitting | `gaps.test.js` | "a public roll is in the record…"; "a roll that waited behind the End is refused…" |
| **a delayed share never undoes a later unshare**: a participation's audience version; the enable held back and refused after the disable, revealing nothing; the mirror, retried against the current version; an identical retry; a PUT carrying an audience refused; a move; kept through Pause, Resume, export, import and a restart, a return at 1 | `audienceVersion.test.js` | "the enable held back, the disable first…"; "the mirror…"; "an identical retry of an accepted change…"; "a change names its version…"; "a move to the seat’s new incarnation…"; "separate from rev, kept through Pause…" |
| files in the export carry `sha256`, checked on import; 100 files and 20 MB, exactly and in parallel | `gaps.test.js` | "each file entry of an export carries the sha256…"; "20 MB is the limit, not one byte past it…"; "a table holds 100 files and 20 MB…" |
| **a full record never leaves access open**: a target shared with everyone and the record filled to its ordinary budget (operations; bytes): an ordinary operation refused `record_full`, narrowing to the owner, the departure, the seat removal, an item's Hide and removal accepted and recorded, a retry answered once; a registration, seat or item refused when its reserve is not free; the same after a restart and after export and import; Pause, Resume, End and close at capacity | `reserve.test.js` | "at the operations budget…"; "at the byte budget…"; "a registration, a seat or an item that would not leave its own reserve…"; "after a restart the reserve still holds…"; "after an export and an import…"; "Pause, Resume, End and a close work at capacity" |
| past the budget a reduction lets nobody in: `["bo"]` to the owner refused, to the host taken, a second narrowing refused; the owner's seat come back as a new incarnation is not the owner; a record imported past its budget with no reserve: reductions to the caps, then `record_full`, and End | `reserve.test.js` | "a participation shared with bo alone…"; "a participation whose seat came back…"; "imported: ordinary operations are refused…" |
| each refusal code (`record_full`, `copy_budget_full`, `files_full`, `stale_audience_version`, `stale_generation`, `sitting_paused`, `sitting_ended`, `room_closed`), over HTTP and on a socket (a public roll, a board command), and `stale_generation` for another sitting than an ended one; the reserve's arithmetic, its worst-case lines held to each validator's limits, and what is a final narrowing | `reserve.test.js` | "the codes of the refusals a site must tell apart…"; "a command naming another sitting…"; "a socket gets the same codes…"; "the reserve is pure arithmetic over fixed worst-case lines" |

Beside the list: the answers' exact fields, and another site answered as for a missing table, in `sittings.test.js`; the export
and its digest, the board and fog in it, import on another Portal (also with the site's own key and tickets there) and import
refusals in `export.test.js`; file limits, permissions, a file put once and kept while named in `frozenCopy.test.js`; where a record
is kept and what survives a restart in `storage.test.js`; a large body refused before it is read in `uploads.test.js`; rule-set
refusals (no pin, not installed, paused) in `actions.test.js`.
