/**
 * The shapes the hub keeps and takes: a table's record, a seat, a command, the storage's calls, the dice rules. Types only; nothing
 * here runs.
 */

/** @typedef {import('./rateLimit.js').Rule} Rule */
/** @typedef {import('./rateLimit.js').Bucket} Bucket */
/** @typedef {import('./items.js').Item} Item */
/** @typedef {import('./targets.js').Target} Target */
/** @typedef {import('./callers.js').Caller} Caller */
/** @typedef {import('./records.js').SittingRecord} SittingRecord */

/**
 * @typedef {Object} PlayerRecord
 * @property {string} id
 * @property {string} name
 * @property {boolean} host
 * @property {number} incarnation - 1 when the seat is made; a seat taken away and added again has the next one, so nothing said of the old seat holds for the new
 * @property {string} secretHash - SHA-256 of the seat's secret, hex; the secret itself is never kept
 * @property {string|null} userId - the site's user id (see `authenticate`); never sent to a client
 * @property {string|null} [person] - the person the seat's invite secret stands for (`linkPerson`, seats.js): a site's ticket named them while `personSecret` was the seat's secret; null when nobody is, or when tickets under that secret named two people. Never sent to a client, never exported
 * @property {string|null} [personSecret] - the `secretHash` under which `person` was remembered: a new invite makes it stale, so the new link stands for nobody until a ticket names someone
 * @property {number} colour - which of the seats' colours a player has, by number, for as long as the seat stands (`freeColour`, seats.js); 0 and unused for the host
 * @property {string|null} tokenComponentId
 * @property {number} [tokenScene] - the scene (`SessionRecord.scene`) this seat last placed its token on; none before its first
 * @property {number} connections
 * @property {Map<string, { lastSeq: number, lastAnswer: Record<string, any>, lastCommandId: number, digest: string }>} sequences - per client id: the last `seq` (the operation id) processed, its answer, the id of the last command accepted from that client id (0 when none) and a digest of what it asked, oldest use first. Stored with the change, so a repeat is answered the same after a restart
 * @property {unknown} diceState - the ruleset's state for this seat (opaque; '' when there is none)
 * @property {Map<string, Bucket>} [buckets] - this seat's rate limits, by event; made when first used
 * @property {{ count: number, cost: number }} [share] - this seat's commands in the retained log; counted when first needed
 * @property {number} [waiting] - this seat's commands, pauses and resumes queued behind the session's writes (`inOrder`)
 */

/**
 * @typedef {Object} Command
 * @property {number} id
 * @property {string} playerId
 * @property {string} clientId - '' for one of the hub's own (`takingOff`, boardCommands.js)
 * @property {number} seq
 * @property {string} [seat] - the seat that was removed, in the hub's command that takes its tokens off
 * @property {Object} data
 */

/**
 * @typedef {Object} DiceRoll
 * @property {string} sessionId
 * @property {string} playerId
 * @property {string} playerName
 * @property {string} expression
 * @property {string} result
 * @property {Object|null} diceTheme
 * @property {number} at
 * Dice rules only (the `dice` of the table's rule set):
 * @property {string} [asked]
 * @property {string} [name]
 * @property {number[]} [dice]
 * @property {number} [kept]
 * @property {boolean} [picked]
 * @property {string} [outcome]
 * @property {string} [description]
 * @property {string} [note]
 * @property {string} [next]
 * @property {string[]} [to] - a private roll: the seats that get it, the roller among them
 */

/**
 * @typedef {Object} ChatMessage
 * @property {number|string} id - a public message's counts up from 1 (so a seat sees no gaps); a private one's is an opaque string
 * @property {string} playerId
 * @property {string} playerName
 * @property {string} text
 * @property {number} at
 * @property {string[]} [to] - a private message: the seats that get it, the sender among them
 * @property {string} [op] - the sender's operation id: the same message sent again is answered from this one; never sent to anyone
 * @property {'sheet'|'table'} [note] - no message: the hub's own line of what the seat did, to a character's sheet or at the table (`note`, roomSockets.js)
 */

/**
 * @typedef {Object} SessionRecord
 * @property {string} sessionId
 * @property {string} sittingId - the sitting this session is playing: made with the session, stored with it
 * @property {string} generationId - the stretch of the sitting now being played: new at Start and at every Resume, an opaque id the hub makes; stored with the session
 * @property {boolean} paused - a paused sitting accepts no more play; its generation is frozen
 * @property {boolean} sittingEnded - set when the sitting ends (`endSession`, the host leaving); a command queued for it is refused
 * @property {string} epoch - random, chosen each time the session is created or loaded into memory; a client that sees it change knows the hub restarted
 * @property {string} name
 * @property {number} scene - each Load scene of the host's advances it; 0 before the first. A seat with no token for it is asked to place one (M16)
 * @property {Scene[]} scenes - the table's scenes, in the order they were made (`scenes.js`)
 * @property {string} sceneId - the id of the scene on the table: its elements, commands, tokens and fog are the session's own
 * @property {boolean} [unstored] - read from storage in the middle of showing a scene (`restoreSession`): its board is still to be stored
 * @property {PlayerRecord} host
 * @property {Map<string, PlayerRecord>} players - every player including the host, by id
 * @property {DiceRoll[]} diceRolls - what `trimFeed` keeps: each seat's most recent MAX_DICE_ROLLS
 * @property {ChatMessage[]} chat - what `trimFeed` keeps: each seat's most recent MAX_CHAT_MESSAGES
 * @property {number} chatId - the id of the last public message; public ids are never reused
 * @property {Map<string, Item>} items - what the host has put on the table, by id
 * @property {Set<string>} itemsGone - ids deleted: remembered for good, so a delayed Show or update cannot bring one back
 * @property {Map<string, { digest: string, sitting: string, answer?: Record<string, any> }>} itemOps - the accepted operations (items, seats, participations, sittings) by operation id, oldest first, each with the sitting it came in (every one of the current sitting is kept; past MAX_ITEM_OPS earlier sittings' go), stored with the change: a repeat gets its answer, which for one the sitting's record holds is made from its line (`answerOf`) and not kept here
 * @property {Map<string, Target>} targets - the participations of this sitting by id, the ones that left included: an id is never used again
 * @property {import('./gifts.js').Gift[]|null} gifts - the sitting's prepared gifts, private to the host (`gifts.js`); null until the site puts them
 * @property {Map<string, number>} epochs - the last incarnation each seat id had, for ids taken away
 * @property {boolean} locked - a browser's table its host has locked: nobody new joins by its link (a seat still comes back)
 * @property {{ seat: string, name: string, userId: string }[]} removed - a browser's table: the users the host removed, each by the seat
 *   it held, refused a new seat until the host lets them back in (a guest has no user, so is never here)
 * @property {number} seq - the room-wide number the last accepted write took (a recorded operation's `seq`; it skips the writes the record does not hold)
 * @property {Map<string, SittingRecord>} records - the record of each sitting still kept: an acknowledged one keeps its header alone, a closed one's is gone
 * @property {{ name: string, version: string }|null} ruleset - the rule set pinned for the sitting (fixed at Start)
 * @property {string|null} ruleSetName - the rule set the table has chosen (a setting): the next Start pins its newest installed version
 * @property {import('./turns.js').Turns|null} turns - the turn order the host keeps (`turns.js`); null for none
 * @property {Map<string, { type: string, size: number, sha256: string, by?: string }>} files - the files at the table; the bytes are in storage
 * @property {Record<string, any>|null} closed - the receipt, when the table was closed from outside: it accepts nothing more
 * @property {boolean} api - opened through the API: it stays when a sitting ends and is the site's to delete
 * @property {string|null} owner - the site that opened it (null: the operator, or a browser)
 * @property {boolean} invites - invite links work (an API table's are off for ticket-only tables)
 * @property {number|null} autoEndDays - days with no activity after which the sitting ends by itself (null: never)
 * @property {number|null} autoDeleteDays - days with no change after which the table is deleted by itself (null: never)
 * @property {boolean} privateForGuests - private messages and rolls work for guests at this table
 * @property {number} activeAt - the table's last activity (ms): the last time anything of it was stored, a seat leaving included; stored
 * @property {Command[]} commands - the retained commands: ids `snapshot.uptoId + 1` and up, in order
 * @property {number[]} commandSizes - JSON length of each retained command, same order as `commands`
 * @property {number[]} commandCosts - cost of each retained command, same order as `commands`
 * @property {number} lastId - the id of the last command accepted; ids are never reused
 * @property {{ snapshot: SessionRecord['snapshot'], upto: number, files: Set<string> }} [boardFiles] - the files the board names, read as far as `upto` (`boardFiles`)
 * @property {number} [bound] - what `logBytes` may reach when it is not `maxLogBytes`: a board stored over it (`restore`)
 * @property {number} logBytes - what `maxLogBytes` limits: the snapshot's cost, the retained commands' cost and a charge for every ownership entry as of the last compaction, plus the cost of each command accepted since
 * @property {{ uptoId: number, elements: Record<string, any>[], sizes: number[] }|null} snapshot - the canvas as it stood after command `uptoId`
 * @property {{ socket: import('socket.io').Socket, uptoId: number, clientId: string, count: number, elements: Record<string, any>[], sizes: number[], ids: Set<string>, cost: number }|null} upload - the snapshot being uploaded
 * @property {Map<string, { owner: string, live: boolean }>} elements - every element id seen
 * @property {{ op: Record<string, any>, size: number }[]} fog - the fog operations in order, with each one's JSON length
 * @property {number} fogBytes - JSON length of the list: the operations' sizes plus a comma for each
 * @property {ReturnType<typeof setTimeout>|null} emptyTimer
 * @property {boolean} wanted - a refused command made the session want a snapshot; the next snapshot clears it
 * @property {string} [address] - the client address that created the session (see `limits.address`); absent for a session made some other way, which counts for no address
 */

/**
 * A board set aside (`boardOf`, scenes.js): the last snapshot's elements, who owns each element id seen, the seats' tokens with the
 * incarnation each seat had, the commands after the snapshot, and the fog.
 * @typedef {{ elements: Record<string, any>[], owners: [string, string, boolean][], tokens: Record<string, string>, seats: Record<string, number>, commands: Command[], fog: Record<string, any>[] }} SceneBoard
 */

/**
 * A scene of a table.
 * @typedef {{ id: string, name: string, notes: string, board: SceneBoard|null, cost: number }} Scene - `notes`: what only the host is shown; `board`: null for the one on the table (and for
 *   one with nothing on it yet); `cost`: what `board` counts for, 0 without one
 */

/**
 * @typedef {{ op: 'add'|'erase'|'transform', ids: string[], kinds: string[], moves?: boolean }} Effect - `moves`: a player's
 *   transform that only moves, neither turning nor sizing
 */

/**
 * A rule set's dice: pure functions the hub calls on every roll at a table that plays by it (docs/rulesets.md).
 * @typedef {Object} DiceRules
 * @property {(asked: string, state: any, who: { host: boolean }) => { expression: string, note?: string }} resolve
 * @property {(result: string) => { name: string, dice: number[], kept: number, picked: boolean, outcome?: string, description?: string }} read
 * @property {(summary: any, state: any, who: { host: boolean }) => any} after
 * @property {(state: any) => string} label
 */

/**
 * Where sessions are kept so they survive a restart (see docs/server-example.md). `meta` is everything
 * about a session but its canvas; `snapshot` also carries the ownership map as it stood when the
 * snapshot was installed (`owners`, `ownersUptoId`, `tokens`); `commands` are the accepted commands.
 * @typedef {Object} Storage
 * @property {(sessionId: string) => Promise<{ meta: Record<string, any>, snapshot: Record<string, any>|null, commands: Command[] }|null>} load
 * @property {(sessionId: string) => Promise<Record<string, any>|null>} loadMeta - the metadata's small fields, no part (docs/configuration.md)
 * @property {(sessionId: string, meta: Record<string, any>, durable?: boolean) => Promise<void>} saveMeta - the small fields, and only the parts that changed (all in a whole write); the storage keeps the last value of each part; `durable`: kept through a power loss once it resolves (docs/configuration.md)
 * @property {(sessionId: string, command: Command) => Promise<void>} appendCommand
 * @property {(sessionId: string, snapshot: Record<string, any>) => Promise<void>} saveSnapshot - replaces the snapshot; stored commands with ids up to `snapshot.uptoId` may go
 * @property {(sessionId: string) => Promise<void>} remove
 */

export {};
