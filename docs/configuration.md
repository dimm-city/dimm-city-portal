# Portal Configuration and Styling

This document provides an overview of configuring and styling the portal in your application, including information on configuration options and CSS custom properties for creating a unique theme.

## Portal Configuration

The portal configuration defines various settings that control its behavior and appearance. It is a JavaScript object passed to the `Portal` component as its `config` prop. Every field is optional.

- **hubUrl**: A string representing the URL of the portal hub, for example `https://hub.example.com`. An empty or missing value means the hub is on the same origin as the page. See [Adding Dimm City Portal Server to Your Site](server-example.md) for how to host the hub.

- **hubPath**: The Socket.IO path of the hub. Defaults to `/portal-hub`. It must match the `path` the server was created with.

- **portalId**: The ID of a session to join or rejoin. The standalone app fills this in from the `session` parameter of the invite link. When the browser holds saved credentials for that session, the user is put back in their seat; otherwise the form is shown with the ID filled in.

- **backgroundImageUrl**: A URL of an image placed behind the canvas. Empty or missing means no image.

- **diceOptions**: An array of `{ label, value }` objects listed in the toolbar's dice control. `label` is shown to the user. `value` is the dice expression requested from the hub. If the array is empty or missing, a single `1d20` option (the check `1d20{success}`) is offered. See [Dice expressions](#dice-expressions).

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

The hub does not interpret modifiers. The client does, and it implements the Dimm City system (`src/lib/components/dimmCityRules.js`):

- **`{success}`** makes the roll a check: one kept d20 read on this ladder.

  | Kept die | Outcome |
  |---|---|
  | 20 | Triumph |
  | 11 to 19 | Success |
  | 6 to 10 | Hard Choice |
  | 2 to 5 | Failure |
  | 1 | Catastrophe |

- **`{l}`** (Lucid) keeps the higher die of a `2d20`. **`{s}`** (Surreal) keeps the lower. Without either, the roll is the total of its dice.
- **Carry-over, players only.** After a player's check keeps a 20, that player's next check is Lucid; after a 1 it is Surreal. The next check uses the state up, whatever it comes up, and a kept 20 or 1 on it starts another. Lucid and Surreal do not stack: if a player is one and asks for the other, they cancel and the check is a plain `1d20{success}`. The host is not subject to the carry-over.
- The client works the pending state out from the recent rolls (the hub keeps the last 50 and sends them to anyone who joins or rejoins), so nothing extra is stored and a reload keeps it. It also decides the expression sent: a player pressing `1d20{success}` sends `2d20{success}{l}` when Lucid is pending. Expressions other than `1d20{success}` and `2d20{success}{l}` / `2d20{success}{s}` are sent as written.

Other dice and modifiers are rolled and shown, but without an outcome.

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

