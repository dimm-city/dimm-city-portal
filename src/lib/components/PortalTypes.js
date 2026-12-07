/**
 * @namespace DC
 */


/**
 * @typedef {Object} DC.PortalToken
 * @property {string} name - The name of the token.
 * @property {string} type - The type of the token.
 * @property {Boolean} playerToken - Does this token represent a player.
 * @property {string|number} id - The ID of the token.
 * @property {number} [x] - The x position of the token.
 * @property {number} [y] - The y position of the token.
 * @property {number} [size] - The size modifier of the token.
 * @property {string} src - The source of the token image.
 */

/**
 * @typedef {Object} DC.PortalPlayer
 * @property {string} id - The id of the player. Should be set by socket.io server.
 * @property {string} name - The name of the dice object.
 * @property {string} diceTheme - The theme of the dice.
 * @property {DC.DiceColorSet} diceThemeConfig - The configuration of the dice theme.
 * @property {Array<number>} diceId - An array containing the ID of the dice.
 * @property {DC.PortalToken | null} token - The token associated with the dice object.
 * @property {boolean} host - A boolean indicating whether the user is the host or not.
 * @property {boolean} [connected] - Whether the hub has a live connection for this player.
 * @property {string | null} [tokenComponentId] - The id of the player's token on the canvas, if placed.
 */

/**
 * @typedef {Object} DC.PortalDreamMaster
 * @property {string} id - The id of the player. Should be set by socket.io server.
 * @property {string} name - The name of the dice object.
 * @property {string} diceTheme - The theme of the dice.
 * @property {DC.DiceColorSet} diceThemeConfig - The configuration of the dice theme.
 * @property {Array<number>} diceId - An array containing the ID of the dice.
 */


/**
 * Represents the state of a portal session.
 * @typedef {Object} DC.PortalState
 * @property {string} sessionId - The unique identifier for the session.
 * @property {string} name - The name of the session.
 * @property {DC.PortalPlayer[]} players - Additional data related to the player.
 * @property {DC.PortalPlayer} player - Current player.
 * @property {DC.PortalPlayer} host - Additional data related to the host.
 */
/**
 * @typedef {object} DC.PortalEditorCommand
 * @property {number} id - The command ID, per session, starting at 1.
 * @property {string} playerId - The player who posted the command.
 * @property {string} clientId - The editor instance that posted the command.
 * @property {number} seq - The poster's own number for the command, per client id.
 * @property {Record<string, any>} data - The serialized js-draw command.
 */

/**
 * Represents the data structure for a session in the portal server.
 * @typedef {Object} DC.PlayersUpdatedData
 * @property {string} sessionId - The unique identifier for the session.
 * @property {DC.PortalPlayer} host - The host.
 * @property {DC.PortalPlayer[]} players - The players of the session, not including the host.
 */

/**
 * Represents the data passed when a portal session ends.
 * @typedef {Object} DC.PortalSessionEndedData
 * @property {string} sessionId - The unique identifier for the session.
 * 
 * */