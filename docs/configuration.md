# Portal Configuration and Styling

This document provides an overview of configuring and styling the portal in your application, including information on configuration options and CSS custom properties for creating a unique theme.

## Portal Configuration

The portal configuration defines various settings that control its behavior and appearance. It is a JavaScript object passed to the `Portal` component as its `config` prop. Every field is optional.

- **hubUrl**: A string representing the URL of the portal hub, for example `https://hub.example.com`. An empty or missing value means the hub is on the same origin as the page. See [Adding Dimm City Portal Server to Your Site](server-example.md) for how to host the hub.

- **hubPath**: The Socket.IO path of the hub. Defaults to `/portal-hub`. It must match the `path` the server was created with.

- **portalId**: The ID of a session to join or rejoin. The standalone app fills this in from the `session` parameter of the invite link. When the browser holds saved credentials for that session, the user is put back in their seat; otherwise the form is shown with the ID filled in.

- **authToken**: A token that tells the hub which signed-in user this is. A site that embeds the portal makes it on its server with `createPortalToken` and passes it here; the client sends it in the connection handshake as `auth.token`, next to the seat credentials. Missing or empty means a guest, which is what the standalone app always is. `Portal` keeps the `config` object it was given when it mounted and reads `authToken` from it each time the client connects or reconnects. To change the token of a portal that is already on the page (a token lasts 12 hours unless you choose otherwise), assign `authToken` on that same object; a new `config` object passed to a mounted `Portal` is not read. See [Signed-in users](server-example.md#signed-in-users).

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
- **The hub decides what the carry-over does.** The client sends what the player picked. The hub combines it with the player's pending state (a player pressing `1d20{success}` gets a Lucid roll when Lucid is pending), rolls, judges the result and updates the state. The state lives with the player's seat on the hub, so it survives a reload or reconnect, does not depend on how many rolls the table has made since, and cannot be raced from two tabs. Players can still ask for Lucid or Surreal themselves at any time, because abilities in the game grant them and the hub cannot know about abilities; asking for the opposite of a pending state cancels both. The only restriction is that a participant's dice buttons are disabled while one of their own rolls is in progress, from the press until its dice have landed and its toast is shown (also when the roll was made in another tab of the same player, and for the host); other participants can roll at the same time, nothing is refused because of what is pending, and the buttons come back when the roll is shown, or after 10 seconds if the hub does not answer. The menu says "Rolling…" while they are disabled. Every roll that differs from what was asked says why in a note shown beside its name ("Lucid carried over", "Surreal carried over" or "Lucid and Surreal cancel"), so the table can see it. A player who leaves and joins again has a new seat, which starts clean.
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

- **--color-bg-primary**: The main background color.
- **--color-bg-secondary**: The secondary background color.
- **--color-primary-text**: The primary text color.
- **--color-primary-text-muted**: The muted text color (used for less important text).
- **--color-accent-one** and **--color-accent-two**: Accent colors that can be used for highlighting or branding elements.

To create your own theme, you can override these CSS custom properties with your preferred values. Here's an example of how to modify the CSS custom properties in Svelte:

```css
<style>
  :global(body) {
    /* Colors */
    --color-bg-primary: #08000f;
    --color-bg-secondary: #190030;
    --color-primary-text: #ffffffe6;
    --color-primary-text-muted: #c4c0c0;

    /* Accent Color Palette */
    --color-accent-one: #e6ff00;
    --color-accent-two: #c643ff;
  }
</style>
```

You can find all available theme properties in the [/src/lib/components/theme.css](/src/lib/components/theme.css) file.

## Embedding the client in another site

The package is made to be shown inside another site. The site renders one component, imports one stylesheet, serves the dice assets and runs a hub.

### What the package exports

| Import | What it gives |
|---|---|
| `dimm-city-portal` | `Portal` (the component), `requestDiceRoll`, `diceRoller`, and the stores `player`, `inSession`, `sessionId`, `invitedPortalId` and `sessionMode` |
| `dimm-city-portal/styles.css` | The portal's global stylesheet and theme |
| `dimm-city-portal/server` | `createPortalServer`, `attachPortalHub` and `dimmCityDice`, see [server-example.md](server-example.md) |
| `dimm-city-portal/token` | `createPortalToken` and `verifyPortalToken`, see [Signed-in users](server-example.md#signed-in-users) |

It needs Svelte 5.46.4 or later and Node.js 22.19 or later (or 24 or later). The examples are for SvelteKit 3; the package itself does not use SvelteKit.

Install it from npm once it is published, and from GitHub until then (the package builds itself when it is installed from git):

```sh
npm install github:dimm-city/dimm-city-portal
```

### The page

A SvelteKit page that shows the portal at `/portal`:

`src/routes/portal/+page.js`
```js
// The portal needs the browser: it opens its connection when it mounts.
export const ssr = false;
```

`src/routes/portal/+page.svelte`
```svelte
<script>
	import { Portal, sessionId } from 'dimm-city-portal';
	import 'dimm-city-portal/styles.css';
	import { goto } from '$app/navigation';

	const config = {
		hubUrl: '', // empty: the hub is on the same origin as the page
		// The invite link is this page's address with ?mode=join&session=<id>.
		portalId: new URLSearchParams(window.location.search).get('session')
	};
	// Your user. The name is filled into the form; token.src is their token image.
	const player = { name: 'Ari', token: { src: '/avatars/ari.png' } };

	// Keep the invite link in the address bar while in a session, so that a reload returns to
	// the seat, and take it out again when the session is left or ends.
	let wasInSession = false;
	$effect(() => {
		const { pathname, search } = window.location;
		const id = $sessionId;
		const target = id ? `${pathname}?mode=join&session=${id}` : pathname;
		if ((id || wasInSession) && target !== pathname + search)
			goto(target, { shallow: true, replace: true });
		wasInSession = !!id;
	});
</script>

<Portal {config} {player} />
```

`<Portal config={...} player={...} />` is everything the page renders. `Portal` mounts the 3D dice roller and the message (toast) container itself, and it brings its icon font (Bootstrap Icons), its header font and its placeholder token image with it: they are imported by the package, so the site's bundler serves them and nothing is loaded from a CDN for them. The body font, Titillium Web, is still loaded from Google Fonts by the theme.

### What the site has to do

- **Render it on the client only.** Turn off server-side rendering for the page that contains `Portal` (`export const ssr = false`), and do not import `dimm-city-portal` from code that also runs on the server: the canvas it is built on needs `window` as soon as it is loaded. A layout may import the stores when server-side rendering is off for it too. `dimm-city-portal/server` and `dimm-city-portal/token` are the two entries for server code.
- **Import the stylesheet** (`dimm-city-portal/styles.css`) on that page. It is a global stylesheet: it resets margins and padding on every element and styles `body`, headings, links and inputs, and it sets the CSS custom properties described under [Portal Styling](#portal-styling). Load it only on pages that show the portal, and make the way to and from the rest of your site a full page load so it does not stay behind.
- **Serve the dice assets at `/dice/`.** Copy the `public` folder of `@3d-dice/dice-box-threejs` (it is installed with the package) to where your site serves static files, for a SvelteKit site `static/dice`:

  ```sh
  cp -r node_modules/@3d-dice/dice-box-threejs/public static/dice
  ```

- **Run a hub** and, when it is not on the page's own origin, give its address as `config.hubUrl`. See [server-example.md](server-example.md).
- **Give the dice room.** The dice layer is absolutely positioned and fills the nearest positioned ancestor of `<Portal>`, or the first screen of the page when there is none, which is what the standalone app does. At rest it sits behind the page content (`z-index: -10`), so it shows through only where nothing opaque is in front of it; while dice are rolling it comes in front of the portal. The simplest arrangement is a page with nothing positioned around `<Portal>`.
- **Give it the screen.** In a session the portal is as tall as the screen (`100dvh`) and as wide as its container, so anything the page shows above or below it makes the page scroll.

### Invite links and the session stores

The invite link the portal shows and copies is the address of the page it is on, with `?mode=join&session=<id>` added. The page reads `session` from its own address and passes it as `config.portalId`, as in the example above.

The page also puts that link in its own address while a session is running, which is what the `$effect` in the example does. The portal never changes the address itself, and after a reload it only tries the saved seat of the session named in `config.portalId`. Without that step, a reload sends the person who created the session, and anyone who joined by typing its ID, back to the form; they keep their seat, but get to it only by opening the invite link or entering the ID again. The example does it with a shallow `goto`, which in SvelteKit 3 takes the place of the deprecated `replaceState`; unlike `replaceState`, it runs the site's navigation callbacks (`beforeNavigate`, `onNavigate`, `afterNavigate`). A site that is not built with SvelteKit calls `history.replaceState(null, '', target)` instead.

The stores let the page follow what the portal is doing: `inSession` is true while the user is in a session, `sessionId` is that session's ID (or `null`), `invitedPortalId` is the ID from the invite link while it is still of use, and `sessionMode` is `'create'` or `'join'`, the form the user sees (set it before `Portal` mounts to choose the form). The standalone page (`src/routes/+page.svelte`) uses them the same way, to keep the address bar showing the invite link while a session is running, and to hide its heading during one.

### Signed-in users

Without anything more, everyone is a guest: a seat belongs to the browser that took it. A site with its own sign-in can pass its user on, so that a signed-in person gets their seat back on any device: make a token on your server with `createPortalToken`, pass it as `config.authToken`, and start the hub with the same secret. See [Signed-in users](server-example.md#signed-in-users).

Note that the `diceRoller` value exported from the main entry is read once when the module loads, so it is not kept up to date.
