/**
 * The person at this page, as the embedding page seeds it: the store owns it from then on.
 * @typedef {Object} Player
 * @property {string} name - The name the session form starts with.
 * @property {{ src: string }} [token] - The person's token picture: an address an `<img>` can load.
 */

/**
 * Represents the configuration for a portal hub, including the URL and available dice options and themes.
 * @typedef {Object} PortalConfig
 * @property {string} [hubUrl] - The URL of the portal hub server. Empty or missing means the same origin as the page.
 * @property {string} [hubPath] - The Socket.IO path of the hub. Defaults to `/portal-hub`.
 * @property {object | (() => object | Promise<object>)} [auth] - Fields merged into the Socket.IO handshake `auth` on every connect and reconnect, for the hub's `authenticate` hook (a token, say). The hub's own fields win a clash. When set, the session form does not ask for a name. When a function throws or rejects, no connection is made for that attempt: the page behaves as for a hub it cannot reach and tries again, calling the function again each time.
 * @property {string | null} [portalId] - The session to join or rejoin, normally taken from the invite link.
 * @property {string | null} [mode] - `'join'` opens the session form in join mode; anything else is create mode. A `portalId` means join mode whatever this says.
 * @property {(table: string) => string} [hostPage] - The address of the host's page for a table, where the page's site serves the Portal's own host page (the standalone app passes one: `/tables/<table>`). The host's toolbar then has Manage table, which opens it, signed in by the host's seat, in a new tab.
 * @property {string} [backgroundImageUrl] - An image placed behind the canvas.
 * @property {string} [assetsBase] - Where the files in the package's `assets` and `dice` folders are served, without a trailing slash. Defaults to `''` (the site root: `/assets/...`, `/dice/...`). The icon sprite has to be on the page's own origin.
 * @property {Array<{ label: string; value: string }>} [diceOptions] - Dice choices offered by the toolbar, each with a 'label' and a 'value' (a dice expression such as `2d20{success}{l}`). Missing or empty: the table's rule set's dice (`views.dice`), else the common dice, d4 to d100, with how many of them (`PLAIN_DICE`).
 * @property {string} [ruleSet] - The name of the rule set a table opened from this page plays by (the hub must have it installed: `createPortalServer(io, { ruleSets })`). Missing: a table with no rule set, which rolls what it is asked.
 * @property {{ name: string, title: string }[]} [ruleSets] - The rule sets a person creating a table on this page picks from, by `title`, each installed in the hub under its `name`. Missing or empty: they are not asked, and `ruleSet` applies.
 * @property {(sitting: { sitting: string|null, generation: string|null, paused: boolean, ended: boolean }) => void} [onSitting] - Called with where the table's sitting stands, as the hub says it: on joining, at a Start and at each Pause, Resume and End. It is not called for a lost connection, so a page tells the two apart.
 */
