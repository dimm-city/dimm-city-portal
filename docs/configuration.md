# Portal Configuration and Styling

This document provides an overview of configuring and styling the portal in your application, including information on configuration options and CSS custom properties for creating a unique theme.

## Portal Configuration

The portal configuration defines various settings that control its behavior and appearance. It is a JavaScript object passed to the `Portal` component as its `config` prop. Every field is optional.

- **hubUrl**: A string representing the URL of the portal hub, for example `https://hub.example.com`. An empty or missing value means the hub is on the same origin as the page. See [Adding Dimm City Portal Server to Your Site](server-example.md) for how to host the hub.

- **mode**: `'join'` opens the session form in join mode (a Portal ID field and Connect); anything else, or no value, is create mode. A `portalId` means join mode whatever `mode` says. The standalone page passes the `mode` query parameter.

- **hubPath**: The Socket.IO path of the hub. Defaults to `/portal-hub`. It must match the `path` the server was created with.

- **auth**: An object, or a function returning an object or a promise of one. Its fields are merged into the Socket.IO handshake `auth` on every connect and reconnect, for the hub's `authenticate` hook (for example `{ idToken }`); the hub's own names (`sessionId`, `playerId`, `secret`) are never sent from it. When it is set the session form does not ask for a name, because the site already knows who the user is, and the hub uses the hook's name. Set it for a signed-in user only; leave it unset for a guest, and the form asks for a name. Use the function form (`() => ({ token })`) so each connection gets a fresh credential. If the function throws or rejects, no connection is made for that attempt: the client warns "config.auth failed" in the console, the hub's hook is not called, the page behaves as for a hub it cannot reach ("Cannot reach the portal hub. Retrying...", a person in a session stays in it) and the attempt is repeated on socket.io-client's own schedule, calling the function again, until it works; then the person is back in the same seat with nothing pressed. So let a failed request reject, and return the empty token (which the hub refuses) only for an answer that means "not signed in". A hook should answer guest only for a connection with no credential and refuse one that fails; if it answers guest for a page that has `config.auth`, the page leaves the session and shows the create form with no name field, and Create makes a session as a guest under the name the page still holds. If the hub refuses the connection (an origin it does not allow, or the hook says no) the form says the hub refused the connection and shows the hub's short message, also when the refusal comes in the middle of a session (the page returns to the form); it does not try again by itself, and the user's next Create or Connect does. While a seat from before the refusal is kept, that next connection takes the seat back whatever was asked for (the user is told); if the seat is gone, what they asked for is sent. See [server-example.md](server-example.md).

- **portalId**: The ID of a session to join or rejoin. The standalone app fills this in from the `session` parameter of the invite link. When the browser holds saved credentials for that session, the user is put back in their seat; otherwise the form is shown with the ID filled in.

- **backgroundImageUrl**: A URL of an image placed behind the canvas. Empty or missing means no image.

- **assetsBase**: Where the files the portal needs are served (the icon sprite, the heading font, the token placeholder image and the dice textures and sounds), as a path or URL without a trailing slash. It is put in front of every asset path the portal uses: `/assets/...` and `/dice/...`. The default, an empty string, is the root of the site, which is where the standalone app serves them. The icon sprite is loaded with an SVG `<use>`, which browsers only allow from the page's own origin, so `assetsBase` should point at your own site. See [Embedding the client in another site](#embedding-the-client-in-another-site).

- **diceOptions**: An array of `{ label, value }` objects listed in the toolbar's dice control. `label` is shown to the user. `value` is the dice expression requested from the hub. If the array is empty or missing, a single plain `1d20` option is offered, and the exported `requestDiceRoll(expression)` defaults to `1d20` and returns `true` when the request was sent and `false` when it was not (the player is offline, or one of their own rolls is still in progress). The standalone app configures the Dimm City options (`1d20{success}` labelled `1d20`, a plain `2d20`, Lucid and Surreal). A table playing another system passes its own `diceOptions` (for example `[{ label: 'd20', value: '1d20' }, { label: '2d6', value: '2d6' }]`). See [Dice expressions](#dice-expressions).

- **allowHubSwitching**: Not implemented yet. It is part of the config object, but nothing reads it.

- **diceThemes**: Not implemented yet. It is part of the config object, but nothing reads it.

Here is an example configuration:

```javascript
const portalConfig = {
  hubUrl: '', // empty: the hub is on the same origin as the page
  hubPath: '/portal-hub',
  backgroundImageUrl: '',
  assetsBase: '', // empty: assets are served at /assets/... and /dice/...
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

The portal is styled with CSS custom properties, all set on `.portal-container`, the portal's root element. They are defined in [/src/lib/components/theme.css](/src/lib/components/theme.css) as aliases of the roles of the Dimm City core, `@dimm-city/ui/tokens.css` (`--color-primary` is `var(--dc-surface-page)`, `--color-accent-one` is `var(--dc-accent)`, and so on). The portal's root carries `data-dc-theme="system"`, so the colours are the core's light look (`paper`), or its dark look (`neon`) where the device asks for a dark one. The page must load `tokens.css` before the portal's styles: the standalone app imports it in `src/routes/+layout.svelte`, and a site that embeds the portal imports it, or defines the same `--dc-*` roles, itself. `theme-map.css` (next to it) maps them onto the properties of the toast library, and `styles.css` imports both. The main ones:

- **Fonts:** `--font-header` (the lixdu heading font), `--font-main`, `--spacing-letter` and `--line-height-header`. `--line-height-header` takes a length or a percentage (`2rem`, `150%`), not a bare number or `normal`: headings use the larger of it and 1.1em, and `max()` is not valid with those.
- **Colours of surfaces and text:** `--color-primary` and `--color-secondary` with their `-overlay` and `-muted` variants, `--color-bg-primary`, `--color-bg-secondary`, `--color-bg-transparent`, `--color-bg-secondary-transparent`, `--color-primary-text` and `--color-primary-text-muted`.
- **Accents:** `--color-accent-one` and `--color-accent-two`, and `--color-accent-one-text`, the first accent's colour for text.
- **Alerts:** `--color-alert-bg`, `--color-alert-text`, `--color-alert-accent`, `--color-warning-accent` and `--color-error-accent`, with the matching `--shadow-alert`, `--shadow-warning` and `--shadow-error`.
- **Borders, shadows and motion:** `--outline-width`, `--border-width`, `--border-radius`, `--shadow-default`, `--shadow-primary`, `--shadow-accent-one`, `--shadow-accent-two`, `--transition-speed` and `--filter-backdrop`.
- **Toasts:** `--toastContainerTop` and the other `--toast...` properties in `theme-map.css`.

The editor's own colours (`--background-color-1` and so on, from js-draw) are set from these in `src/lib/components/editor/Editor.css`, so changing the properties above themes the toolbar too.

To create your own theme, override the properties with your preferred values. For example, in Svelte:

```css
<style>
  :global(body .portal-container) {
    --color-primary: #08000f;
    --color-secondary: #f3f3f3cc;
    --color-primary-text: #ffffffe6;
    --color-accent-one: #e6ff00;
    --color-accent-two: #c643ff;
  }
</style>
```

Override them on `.portal-container` (as above) or on an element inside it; setting them on `body` has no effect. A property you override keeps your value in both looks. Properties that are built from others (`--color-bg-primary` takes `--color-primary`) follow the ones they are built from.

## Embedding the client in another site

A Svelte or SvelteKit site installs the package, renders `<Portal>` and gets the whole client: the canvas, the 3D dice, the toasts, the styles and the icons. Run a hub as described in [server-example.md](server-example.md).

```sh
npm install /path/to/dimm-city-portal-<version>.tgz   # the package is not published yet: build the tarball as described in server-example.md
# or, built on install: npm install git+https://github.com/dimm-city/dimm-city-portal.git
```

The package entry exports `Portal` (the component), the `player` store, the read-only `sessionId` and `invitedPortalId` stores and `requestDiceRoll`. `createPortalServer` is exported from `dimm-city-portal/server`.

### 1. Copy the assets

The package ships the files the client loads at run time in its `static` folder. Copy them to a folder your site serves, and pass that folder's address as `assetsBase`:

```sh
# from your project root; static/portal is served at /portal
mkdir -p static/portal
cp -r node_modules/dimm-city-portal/static/assets node_modules/dimm-city-portal/static/dice static/portal/
```

(`static/` is SvelteKit's folder for served files. Any folder your site serves works.)

```svelte
<script>
  import { Portal } from 'dimm-city-portal';
  const config = { assetsBase: '/portal', hubUrl: '' };
</script>

<Portal {config} />
```

The next section adds what a site needs to make invite links work.

With the default `assetsBase` of `''` the files must be at `/assets/...` and `/dice/...`, as in the standalone app. The files are `assets/bootstrap-icons.svg` (every icon), `assets/lixdu.woff` (the heading font), `assets/titillium-web-*.woff2` (the body font, Titillium Web, in weights 400, 600 and 700, subsets `latin` and `latin-ext`) with its licence `assets/titillium-web-LICENSE.txt` (SIL Open Font License 1.1), `assets/missing-image.png` (the token placeholder) and everything under `dice/`.

### 2. Invite links and returning after a reload

The portal builds an invite link as `<page>?mode=join&session=<id>`. A site that wants invite links to work passes the `session` query parameter on as `config.portalId` and the `mode` parameter as `config.mode`: the form then opens in join mode with the id filled in, and reloading that address returns a player who has already joined to their seat. Someone who created or joined without a link returns after a reload only if the id is in the address, so keep it there while `sessionId` is set. This is what the standalone page (`src/routes/+page.svelte`) does, using only what the package exports; in SvelteKit:

```svelte
<script>
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { Portal, invitedPortalId, sessionId } from 'dimm-city-portal';

  const config = {
    assetsBase: '/portal',
    portalId: page.url.searchParams.get('session'),
    mode: page.url.searchParams.get('mode')
  };

  // Keep the address bar in step with the session: the invite link while in one, the bare path otherwise.
  let ready = $state(false);
  // replaceState throws until the router is up, which is after the first paint.
  onMount(() => {
    const timer = setTimeout(() => (ready = true), 0);
    return () => clearTimeout(timer);
  });
  let wasInSession = false;
  $effect(() => {
    if (!ready) return;
    const id = $sessionId;
    const invited = $invitedPortalId;
    // page.url does not follow replaceState, so read the real address.
    const current = window.location.pathname + window.location.search;
    let target = current;
    if (id) {
      target = `${page.url.pathname}?mode=join&session=${id}`;
      wasInSession = true;
    } else if (wasInSession && !invited) {
      target = page.url.pathname; // left or ended: back to the bare path
      wasInSession = false;
    }
    if (target !== current) replaceState(target, page.state);
  });
</script>

<Portal {config} />
```

`sessionId` and `invitedPortalId` are read-only stores: a site can subscribe to them, not set them. `invitedPortalId` is the session the form points at: the invite link's id, kept when the hub refuses the connection of a player who is in a session (a cookie that has gone, say), and empty after a leave or an end. The snippet keeps the invite link in the address while it is set, so a reload tries that session again, and goes back to the bare path after a leave.

### 3. What the portal does and does not do to your page

- **Server-side rendering is safe.** Importing the package and rendering `Portal` on the server does not throw. On the server `Portal` renders a "Loading the portal..." placeholder; the canvas and the 3D dice are loaded in the browser when it mounts. You do not need `ssr = false` for the page.
- **Toasts do not collide with yours.** The portal renders its own toast container (from `@zerodevx/svelte-toast`) with the target `dimm-city-portal`, and every portal toast is pushed to that target. A `SvelteToast` of your own, with the default target or any other, does not show the portal's toasts, and the portal's container does not show yours. The container sits inside the portal's own box, so your page's fixed headers outside it do not cover it. It stays in the window while the portal's top is scrolled out of view, 4.5rem (`--toastContainerTop`) below the top of the window. A sticky or fixed header of your own can still cover it once the portal's top is scrolled under that header; to move the toasts down, set the property on the portal's root, with a selector that outranks the theme's, for example `body .portal-container { --toastContainerTop: 9rem; }`. The toasts follow the window only while no element around the portal has an `overflow` other than `visible`; inside such a wrapper they stay at the portal's top. Both containers share the toast library's one store, so a `toast.pop()` of your own with no argument, or `toast.pop(0)`, also removes the portal's toasts.
- **No global styles.** Everything the portal's stylesheet does applies inside `.portal-container`, the portal's root element. It does not reset `html`, `body` or elements outside it. The portal's text takes the colours and font of its theme (see Portal Styling), not of your page, and the portal paints its own background from that theme inside its own box. A `.portal-container` inside another one paints nothing, so a wrapper of yours that carries the class (as the standalone app's `<body>` does) is painted once and can set its own background. The portal sets its text colour on its root and paints its own background, so it is readable on a host page of any colour. A host rule that names an element type (`label { color: ... }`) also applies inside the portal, because the portal's own element rules do not outrank it.
- **No third-party requests.** Icons come from the bundled sprite, and both fonts, the heading font and the body font (Titillium Web), are registered from `assetsBase`; the portal shows them without your page loading anything. The portal fetches nothing from a CDN. (The standalone app's own layout loads an icon font for its footer; that is not part of the package.)
- **One `Portal` per page.** Its state lives in module-level stores, so a second `Portal` on the same page would share the first one's session. Several portals on one page are not supported.

The standalone app does one thing a host site does not have to: `src/app.html` gives `<body>` the class `portal-container`, so that the theme covers the whole page and not only the portal.

### When the hub says "too many requests"

A hub limits how fast one seat may send commands, rolls and messages, and how many sessions and joins one address may make
(see "Limits" in [server-example.md](server-example.md)). The portal shows what the hub says in a toast. A command that is
refused is taken back from the sender's canvas, like any refused command. A read the hub refuses (catching up, or loading
a snapshot) is asked again after the wait the hub names, so a joining client still ends with the same canvas. An embedding
site behind a proxy sets the hub's `limits.address`, or the standalone server's `ADDRESS_HEADER`, so that each visitor is
counted separately.

### Allowed origins and same-origin pages

A hub started with `allowedOrigins` checks the `Origin` header of a connection when there is one. A page
served from the hub's own origin (no `hubUrl`) sends no `Origin` header on the handshake, because browsers
send none on a same-origin GET, so it connects whatever the list holds. For example, with
`allowedOrigins: ['http://127.0.0.1:3000']`, the app opened as `http://localhost:3000` is the same origin
as its hub and connects, although `localhost` is not in the list. This is a consequence of accepting
requests with no `Origin` header, and is not closed. A page on another origin whose `hubUrl` points at the
hub always sends an `Origin` and must be listed.
