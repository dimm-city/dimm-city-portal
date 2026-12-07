# Portal Configuration and Styling

This document provides an overview of configuring and styling the portal in your application, including information on configuration options and CSS custom properties for creating a unique theme.

## Portal Configuration

The portal configuration defines various settings that control its behavior and appearance. It is a JavaScript object passed to the `Portal` component as its `config` prop. Every field is optional.

- **hubUrl**: A string representing the URL of the portal hub, for example `https://hub.example.com`. An empty or missing value means the hub is on the same origin as the page. See [Adding Dimm City Portal Server to Your Site](server-example.md) for how to host the hub.

- **hubPath**: The Socket.IO path of the hub. Defaults to `/portal-hub`. It must match the `path` the server was created with.

- **auth**: An object, or a function returning an object or a promise of one. Its fields are merged into the Socket.IO handshake `auth` on every connect and reconnect, for the hub's `authenticate` hook (for example `{ idToken }`); the hub's own names (`sessionId`, `playerId`, `secret`) are never sent from it. When it is set the session form does not ask for a name, because the site already knows who the user is, and the hub uses the hook's name. If the hub refuses the connection (an origin it does not allow, or the hook says no) the form says the hub refused the connection and shows the hub's short message, also when the refusal comes in the middle of a session (the page returns to the form); it does not try again by itself, and the user's next Create or Connect does. While a seat from before the refusal is kept, that next connection takes the seat back whatever was asked for (the user is told); if the seat is gone, what they asked for is sent. See [server-example.md](server-example.md).

- **portalId**: The ID of a session to join or rejoin. The standalone app fills this in from the `session` parameter of the invite link. When the browser holds saved credentials for that session, the user is put back in their seat; otherwise the form is shown with the ID filled in.

- **backgroundImageUrl**: A URL of an image placed behind the canvas. Empty or missing means no image.

- **diceOptions**: An array of `{ label, value }` objects listed in the toolbar's dice control. `label` is shown to the user. `value` is the dice expression requested from the hub. If the array is empty or missing, a single plain `1d20` option is offered, and the exported `requestDiceRoll(expression)` defaults to `1d20` and returns `true` when the request was sent and `false` when it was not (the player is offline, or one of their own rolls is still in progress). The standalone app configures the Dimm City options (`1d20{success}` labelled `1d20`, a plain `2d20`, Lucid and Surreal). A table playing another system passes its own `diceOptions` (for example `[{ label: 'd20', value: '1d20' }, { label: '2d6', value: '2d6' }]`). See [Dice expressions](#dice-expressions).

- **allowHubSwitching**: Not implemented yet. It is part of the config object, but nothing reads it.

- **diceThemes**: Not implemented yet. It is part of the config object, but nothing reads it.

Here is an example configuration:

```javascript
const portalConfig = {
  hubUrl: '', // empty: the hub is on the same origin as the page
  hubPath: '/portal-hub',
  backgroundImageUrl: '',
  diceOptions: [
    { label: '1d20', value: '1d20{success}' },
    { label: '2d20', value: '2d20' },
    { label: 'Lucid', value: '2d20{success}{l}' },
    { label: 'Surreal', value: '2d20{success}{s}' }
  ]
};
```

### Dice expressions

The hub only accepts dice expressions of the form `NdS` followed by up to four modifiers in braces, for example `1d20`, `2d20{success}{l}` or `4d6`:

- `N` (the number of dice) is 1 to 50 and `S` (the sides) is 2 to 1000.
- Each modifier is `{` followed by 1 to 16 lowercase letters and `}`.
- Anything else is refused with an error.

What happens to a roll depends on the hub. A hub started without a dice ruleset rolls exactly what it is asked and the client shows each roll's dice and their total, nothing more. A hub started with a ruleset (`createPortalServer(io, { diceRules })`, see [server-example.md](server-example.md)) applies the game's rules itself, and the client only displays what the hub reports: the roll's name, its dice, the kept value, an outcome and its description when there is one, any note, and what the player's next roll will be. The standalone servers use the Dimm City ruleset, `dimmCityDice`:

- **A check** is exactly `1d20{success}`, or `2d20{success}` with `{l}` or `{s}`: one kept d20 read on this ladder.

  | Kept die | Outcome | Description |
  |---|---|---|
  | 20 | Triumph | Best-case outcome, extra impact |
  | 11 to 19 | Success | You do it |
  | 6 to 10 | Hard Choice | You succeed, but it costs you |
  | 2 to 5 | Failure | You don't get what you wanted |
  | 1 | Catastrophe | It goes bad, and then worse |

  The outcome and description are shown in the roll's toast and in the dice control's list, for checks only.

- **`{l}`** (Lucid) keeps the higher die of the `2d20`. **`{s}`** (Surreal) keeps the lower.
- **Carry-over, players only.** After a player's check keeps a 20, that player's next roll is Lucid; after a 1 it is Surreal. The next check uses the state up, whatever it comes up, and a kept 20 or 1 on it starts another. Plain rolls that are not checks neither use it nor change it. Lucid and Surreal do not stack: if a pending state meets a roll that asks for the opposite, they cancel and the check is a plain `1d20{success}`. The host is not subject to the carry-over.
- **The hub decides what the carry-over does.** The client sends what the player picked. The hub combines it with the player's pending state (a player pressing `1d20{success}` gets a Lucid roll when Lucid is pending), rolls, judges the result and updates the state. The state lives with the player's seat on the hub, so it survives a reload or reconnect, does not depend on how many rolls the table has made since, and cannot be raced from two tabs. Players can still ask for Lucid or Surreal themselves at any time, because abilities in the game grant them and the hub cannot know about abilities; asking for the opposite of a pending state cancels both. The only restriction is that a participant's dice buttons are disabled while one of their own rolls is in progress, from the press until its dice have landed and its toast is shown (also when the roll was made in another tab of the same player, and for the host); other participants can roll at the same time, nothing is refused because of what is pending, and the buttons come back when the roll is shown, or after 10 seconds if the hub does not answer. The menu says "Rolling…" while they are disabled. Every roll that differs from what was asked says why in a note shown beside its name ("Lucid carried over", "Surreal carried over" or "Lucid and Surreal cancel"), so the table can see it. A player who leaves and joins again has a new seat, which starts clean (on a hub with an `authenticate` hook a user keeps their seat, and so this state, when they leave).
- **What the player sees.** The dice control says "Your next roll is Lucid." (or Surreal) from the hub's report: the join payload's `player.diceNext`, then the `next` of the player's own latest roll once its dice have landed. A roll that was changed by the carry-over is named by what was rolled ("Lucid") with the note. The toast and the list show the outcome, the kept die ("kept 15 of 15, 6" when it is one of the dice, "from 2, 6" for a total) and its description; "Next roll is Lucid." is added only to a roll that has an outcome. Toasts follow the order the hub rolled the dice, even when a later roll's animation finishes first.
- A roll made while the connection is down is not queued: it is not sent and the user is told.

Any other expression, including other dice with `{success}` (`3d6{success}`, `2d20{success}` without `{l}` or `{s}`, `1d20{success}{l}`), has no outcome and no carry-over, and is shown by its dice and their total. A plain `2d20{l}` or `2d20{s}` shows the higher or lower die as its kept value, and `{l}` with `{s}` together cancel and show the total. A hub without a ruleset shows only the dice and their total for every roll.

### The player prop

`Portal` also takes a `player` prop, an object that seeds the current user. The standalone app builds it in `src/routes/+page.js`. Fields the portal uses:

- **name**: the name filled into the form. The user can still change it.
- **token**: `{ src }` where `src` is an image URL, path or `data:` URI used for the player's token when they have not chosen an image of their own. Anything else falls back to a placeholder image.

Other fields (for example `characters` and the dice theme fields) are kept with the player but nothing acts on them yet. When a session is created or joined, the hub's `id`, `name`, `host` and `tokenComponentId` are merged into this object.

## Portal Styling

You can customize the portal's appearance by modifying its CSS custom properties. These properties control various aspects of the portal's design, such as colors and fonts. Here are some examples of available CSS custom properties:

- **--color-bg-main**: The main background color.
- **--color-bg-secondary**: The secondary background color.
- **--color-text**: The primary text color.
- **--color-muted-text**: The muted text color (used for less important text).
- **--color-muted-dark**: A darker muted color.
- **--color-dark-overlay**: A transparent overlay used on top of dark backgrounds to improve readability.
- **--color-dark**: A pure black color.
- **--color-accent-one** and **--color-accent-two**: Accent colors that can be used for highlighting or branding elements.

To create your own theme, you can override these CSS custom properties with your preferred values. Here's an example of how to modify the CSS custom properties in Svelte:

```css
<style>
  :global(body) {
    /* Colors */
    --color-bg-main: #08000f;
    --color-bg-secondary: #190030;
    --color-text: #ffffffe6;
    --color-muted-text: #c4c0c0;
    --color-muted-dark: #4b4b4b;
    --color-dark-overlay: #11111180;
    --color-dark: #000000f2;

    /* Accent Color Palette */
    --color-accent-one: #e6ff00;
    --color-accent-two: #c643ff;
  }
</style>
```

You can find all available theme properties in the [/src/lib/components/styles.css](/src/lib/components/styles.css) file.

## Embedding the client in another site

What a host site can do today: the package exports `Portal` (the component), the `player` store, `requestDiceRoll` and `diceRoller` from its main entry (`dimm-city-portal`), and `createPortalServer` from `dimm-city-portal/server`. Render `<Portal config={...} player={...} />` and run a hub as described in [server-example.md](server-example.md).

`Portal` must be rendered on the client only. It opens its connection when it mounts, so turn off server-side rendering for the page that contains it (the standalone app does this with `export const ssr = false`).

The standalone page also supplies things around `<Portal>` that the package does not export yet. A host site has to provide its own equivalent for now:

- The `DiceRoller` component, which draws the 3D dice. It is not exported and is bound by the page to the dice store.
- The toast container (`SvelteToast` from `@zerodevx/svelte-toast`) that shows messages and roll results.
- The base stylesheet (`src/lib/components/styles.css`) and the CSS custom properties described below.
- The Bootstrap Icons font used for toolbar and dialog icons, loaded by the standalone layout from a CDN.
- The dice assets in `static/dice` (served at `/dice/`).

Closing these gaps is planned separately. Note that the `diceRoller` value exported from the main entry is read once when the module loads, so it is not kept up to date.

### Allowed origins and same-origin pages

A hub started with `allowedOrigins` checks the `Origin` header of a connection when there is one. A page
served from the hub's own origin (no `hubUrl`) sends no `Origin` header on the handshake, because browsers
send none on a same-origin GET, so it connects whatever the list holds. For example, with
`allowedOrigins: ['http://127.0.0.1:3000']`, the app opened as `http://localhost:3000` is the same origin
as its hub and connects, although `localhost` is not in the list. This is a consequence of accepting
requests with no `Origin` header, and is not closed. A page on another origin whose `hubUrl` points at the
hub always sends an `Origin` and must be listed.
