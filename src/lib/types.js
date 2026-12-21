/**
 * Represents the configuration for a dice theme.
 * @typedef {Object} DiceThemeConfig
 * @property {string} name - The name of the dice theme.
 * @property {string} foreground - The color or identifier for the foreground of the dice.
 * @property {string} background - The color or identifier for the background of the dice.
 * @property {string} texture - The texture type for the dice.
 * @property {string} description - A description of the dice theme.
 * @property {string} material - The material type for the dice.
 */

/**
 * Represents a character in the game.
 * @typedef {Object} Character
 * @property {string} name - The name of the character.
 * @property {number} id - A unique identifier for the character.
 * @property {string} src - The source URL or path to the character's image or avatar.
 */

/**
 * Represents a token in the game, typically associated with a player or character.
 * @typedef {Object} Token
 * @property {string} type - The type of token (e.g., 'icon', 'image').
 * @property {string} name - The name or identifier of the token.
 * @property {number} id - A unique identifier for the token.
 * @property {string} src - The source URL or path to the token's image.
 */

/**
 * Represents a player in the game.
 * @typedef {Object} Player
 * @property {string} name - The name of the player.
 * @property {Array<number>} diceId - An array containing the IDs of the player's dice.
 * @property {string} diceTheme - The selected dice theme for the player.
 * @property {DiceThemeConfig} diceThemeConfig - The configuration object for the selected dice theme.
 * @property {string} [ruleSet] - The name of the rule set a table opened from this page plays by (the hub must have it installed: `createPortalServer(io, { ruleSets })`). Missing: a table with no rule set, which rolls what it is asked.
 * @property {Array<DiceThemeConfig>} [diceThemes] - An array containing available dice themes that the player can select from.
 * @property {Array<Character>} characters - An array containing character objects associated with the player.
 * @property {Token} token - The token object representing the player's avatar or image in the game.
 * @property {boolean} host - A boolean value indicating whether the player is the session host.
 */

/**
 * Represents the configuration for a portal hub, including the URL and available dice options and themes.
 * @typedef {Object} PortalConfig
 * @property {string} [hubUrl] - The URL of the portal hub server. Empty or missing means the same origin as the page.
 * @property {string} [hubPath] - The Socket.IO path of the hub. Defaults to `/portal-hub`.
 * @property {object | (() => object | Promise<object>)} [auth] - Fields merged into the Socket.IO handshake `auth` on every connect and reconnect, for the hub's `authenticate` hook (a token, say). The hub's own fields win a clash. When set, the session form does not ask for a name. When a function throws or rejects, no connection is made for that attempt: the page behaves as for a hub it cannot reach and tries again, calling the function again each time.
 * @property {string | null} [portalId] - The session to join or rejoin, normally taken from the invite link.
 * @property {string | null} [mode] - `'join'` opens the session form in join mode; anything else is create mode. A `portalId` means join mode whatever this says.
 * @property {string} [backgroundImageUrl] - An image placed behind the canvas.
 * @property {string} [assetsBase] - Where the files in the package's `assets` and `dice` folders are served, without a trailing slash. Defaults to `''` (the site root: `/assets/...`, `/dice/...`). The icon sprite has to be on the page's own origin.
 * @property {boolean} [allowHubSwitching] - A boolean value indicating whether the player can switch between hubs.
 * @property {Array<{ label: string; value: string }>} [diceOptions] - Dice choices offered by the toolbar, each with a 'label' and a 'value' (a dice expression such as `2d20{success}{l}`). Missing or empty: the table's rule set's dice (`views.dice`), else a single plain `1d20`.
 * @property {string} [ruleSet] - The name of the rule set a table opened from this page plays by (the hub must have it installed: `createPortalServer(io, { ruleSets })`). Missing: a table with no rule set, which rolls what it is asked.
 * @property {Array<DiceThemeConfig>} [diceThemes] - An array containing configuration objects for available dice themes.
 * @property {(sitting: { sitting: string|null, generation: string|null, paused: boolean, ended: boolean }) => void} [onSitting] - Called with where the table's sitting stands, as the hub says it: on joining, at a Start and at each Pause, Resume and End. It is not called for a lost connection, so a page tells the two apart.
 */

/**
 * Represents the configuration for a game session, including the session ID, name, and player data.
 * @typedef {Object} SessionConfig
 * @property {number | null} sessionId - A unique identifier for the session, or null if not in a session.
 * @property {string} sessionName - The name of the game session.
 * @property {Player} player - The configuration object representing the current player.
 */
