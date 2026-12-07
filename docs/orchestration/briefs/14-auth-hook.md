# 14: Authentication hook, stable seats, allowed origins (closes #14)

Read `../developer-rules.md` first, then spec sections 4.1, 4.3 and 4.5, and the comment on the
issue (a note from reviewing an older pull request).

## Goal

A site with user accounts can embed the portal and tell the hub who each connection is. A
signed-in user has one seat per session from any browser, and keeps it, with their dice state and
token, when they leave and come back. The hub can refuse connections from origins the site did
not list. With neither option set, the hub behaves exactly as it does today.

## Contract

### Options on `createPortalServer`

- `allowedOrigins`: an array of exact origins, for example `['https://dimm.city']`.
  - Not set: no check, as today.
  - Set: a connection whose handshake request carries an `Origin` header is accepted only if the
    header equals an entry. **A request with no `Origin` header is accepted.** Browsers send no
    `Origin` on a same-origin GET, which is what Socket.IO's first polling request is, and they
    always send one on a cross-origin request and on every WebSocket handshake. The check exists
    to stop another website using a visitor's ambient credentials; a client that is not a
    browser can send any header it likes and was never what this stops.
  - An empty array therefore refuses every cross-origin browser and every WebSocket from a
    browser. That is a valid, strict setting, not an error.
- `authenticate(handshake)`: called once per connection with the socket's handshake
  (`{ headers, auth, query, address }`), not the socket. It may be async. It returns
  `{ id, name, canCreate }`, or a falsy value to refuse.
  - `id`: the site's stable user id, a string of 1 to 128 characters.
  - `name`: the display name, valid by the hub's existing name rule (1 to 60 characters after
    trimming).
  - `canCreate`: optional, default `true`. `false` means this user may join sessions and may not
    create one.
  - A falsy result, an invalid result, a throw or a rejection refuses the connection. It never
    takes the hub down.
- Both run in one `io.use` middleware registered by `createPortalServer`, origin first. A refused
  connection gets Socket.IO's `connect_error` with a short message.

### Seats when `authenticate` is set

- A seat records the user id it belongs to. The user id is **never sent to any client**: the
  public `player.id` stays a random UUID as today.
- `createSession`: refused with `error` when `canCreate` is `false`. The host's name is the
  hook's name.
- `joinSession`: if this user already has a seat in that session, the socket is bound to it and
  gets `sessionJoined` with `rejoined: true`. Otherwise a seat is created. Either way the name is
  the hook's; a name in the payload is ignored.
- Whenever a socket is bound to an existing seat (through `joinSession` or the handshake), the
  seat takes the hook's current name, so the roster follows a name changed on the site.
- A handshake that carries `auth.sessionId`: the seat is looked up by user id in that session.
  Found: bound, as a rejoin. Not found: `rejoinFailed`. A rejoin never creates a seat.
  `auth.playerId` and `auth.secret` are ignored in this mode.
- `leaveSession` from a non-host: every socket of that user in the session is unbound (other
  tabs get `rejoinFailed`, as today, so they return to the form), and **the seat stays**, with
  its token and dice state, shown as not connected. Coming back through `joinSession` returns
  them to it. A host who leaves ends the session, as today.
- Seats still carry a secret and the join payload still sends it, so the client's credential
  handling does not fork. In this mode the hub ignores it.

### Client

- `config.auth`: an object, or a function returning an object or a promise of one. Its fields
  are merged into the Socket.IO handshake `auth` on every connect and reconnect. The hub's own
  fields (`sessionId`, `playerId`, `secret`) win on a name clash.
- When `config.auth` is set, the session form does not ask for a name: the site already knows
  who the user is.
- **A refused connection is shown as refused.** When the hub's middleware refuses, the client
  gets `connect_error` and socket.io-client does not try again (`socket.active` is `false`; see
  the `CONNECT_ERROR` case in `node_modules/socket.io-client/build/esm/socket.js`). Today every
  `connect_error` makes the form say "Cannot reach the portal hub. Retrying...", which would be
  untrue here. For a refusal the form says the hub refused the connection and gives the hub's
  short message. The existing text stays for a hub that cannot be reached, which is retried.
- Cookie sessions on the same origin need nothing: the browser sends the cookie with the
  handshake and the hook reads `handshake.headers.cookie`. Cross-origin cookies are out of
  scope; a cross-origin site passes a token through `config.auth`.

### Standalone server

`server.js` reads `ALLOWED_ORIGINS` (comma separated) into `allowedOrigins`. It sets no
`authenticate`.

## Where

`createPortalServer` options, `bind`, `tryRejoin`, `newPlayer`, and the `createSession`,
`joinSession` and `leaveSession` handlers in `src/lib/server/PortalServer.js`; `connectPortal`
and `currentAuth` in `PortalStore.js`; `SessionManager.svelte`; `src/lib/types.js`; `server.js`;
`docs/server-example.md` and `docs/configuration.md`.

## Acceptance

- **Every existing hub test passes unmodified.** With neither option set nothing may differ.
- Hub tests for origins: listed origin accepted; unlisted refused; no `Origin` header accepted;
  empty list refuses any `Origin`.
- Hub tests for the hook: falsy, invalid, throwing and rejecting hooks each refuse the
  connection and the hub keeps serving others; `canCreate: false` cannot create; the same user
  on two sockets has one seat; a user who leaves and joins again has the same `player.id`, the
  same dice state and the same token; a handshake rejoin for a session where the user has no
  seat gets `rejoinFailed`; the user id appears in no payload sent to any client.
- End-to-end, with the harness given an `authenticate` hook that reads a token from
  `handshake.auth`: two browser contexts with the same token share a seat; a third with another
  token is a different player; the form shows no name field.
- End-to-end for origins. The harness (`tests/e2e/helpers/server.js`) learns its port only when
  it listens, and an allowed origin includes the port, so `startApp` is extended to build the hub
  options from the app's URL when a spec asks for that. Keep the extension to what these tests
  need. With `allowedOrigins` set to the app's own `http://127.0.0.1:<port>` origin:
  - the app opened at that origin, with Socket.IO's default transports, connects and works
    (create, join, draw). Its first request is a same-origin GET that carries no `Origin`
    header, which is the case the "no header is accepted" rule exists for: the test must fail
    when a missing header is refused;
  - a page on another origin is refused, and its user is told the hub refused the connection.
    `localhost` and `127.0.0.1` are different origins for the same server. Open the app as
    `http://localhost:<port>` with its `hubUrl` pointing at the `127.0.0.1` origin (the
    standalone page takes `hubUrl` from `PUBLIC_PORTAL_HUB_URL`, which SvelteKit reads from the
    process environment when Vite starts). The harness's Socket.IO server sends permissive CORS
    headers, so what refuses is the hub's check and not the browser: the test must fail when the
    check is removed.
  - The app opened as `http://localhost:<port>` with no `hubUrl` is same-origin to its hub, sends
    no `Origin` on the handshake and connects, although `localhost` is not in the list. That
    follows from the rule above. Say so in `docs/configuration.md`; do not try to close it.
- `docs/server-example.md` shows a site passing both options. The first embedder, dimm.city,
  signs its users in with Google, so the worked example is that case: the page hands the hub a
  Google ID token through `config.auth`, and the hook verifies it and returns the Google account
  id (`sub`) as `id` and the profile name as `name`. Next to it, two or three lines for a site
  that keeps its own session cookie instead (same origin: the hook reads
  `handshake.headers.cookie`). The example is documentation only: no Google library is added to
  this repository's dependencies, and no test talks to Google.

## Traps

- Session and player still come from `socket.data` only, and `bind` stays the one place that
  decides who a socket is.
- The middleware runs before the `connection` handler, so the rule "the rejoin is handled
  before any event handler can run" still holds. Keep it that way.
- An `authenticate` that never settles leaves the connection waiting until Socket.IO's own
  connect timeout. Do not add a timer of your own.
- Two hubs in one process must stay independent: the middleware belongs to the `io` it was
  given.
- Do not log handshake headers or auth values. They are credentials.

## Out of scope

Roles beyond `canCreate`. Removing a seat ("kick"). Importing characters or tokens from the
site's profile. Rate limits (item 15).

## Spec

Sections 4 (options), 4.1, 4.3, 4.5, 5.1 and 5.4.
