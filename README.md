# Dimm City Portal VTT

<!-- ALL-CONTRIBUTORS-BADGE:START - Do not remove or modify this section -->
[![All Contributors](https://img.shields.io/badge/all_contributors-2-orange.svg?style=flat-square)](#contributors-)
<!-- ALL-CONTRIBUTORS-BADGE:END -->

Welcome to the repository of our open-source project, **Dimm City Portal**. This platform is designed for enthusiasts and players of tabletop roleplaying games (TTRPGs), allowing them to create, manage, and play their TTRPG experiences directly in their web browser without the need for complicated setup, or yet another subscription.

![A table in play, as its host sees it: a map with tokens, and the chat beside it](docs/dc-portal-screenshot.png)

Check out the demo: [https://demo.dimm.city](https://demo.dimm.city)

## Features

- **Web-Based:** Play your favorite TTRPGs right in your web browser without the need for additional software or installations.
- **Multiplayer Support:** Invite friends to join your TTRPG session with a link. The Dream Master (the host) and players share one canvas in real time.
- **Stays with you:** Reloading the page, or losing your connection for a moment, puts you back in your seat. The host stays the host and the canvas comes back as everyone left it.
- **Maps and drawing:** The host puts a map on the scene, says how many squares it is across, and draws, writes and erases on top of it. The map lies fast until the host takes it up. Players pan and zoom, and move their own token.
- **Point and measure:** Everyone can press the board to point at a place, or drag to measure in squares. The others see it, with the name of who did, for a few seconds.
- **Tokens:** Every player gets one token with their name under it, and can choose a picture for it, which the browser remembers. The host adds as many more as the scene needs, named and with a picture or without. On a map with squares a token fills one square, or as many as the host makes it, and moves from square to square.
- **3D dice:** Pick a roll in the dice tray. Everyone sees who rolled what, and the rolls stay in the chat. A secret roll goes to the host alone. Each person picks how their own dice look, a ready-made look or their own colours, and everyone sees them roll that way. The dice offered are configurable. A table can play by an installed rule set ([docs/rulesets.md](docs/rulesets.md)) that applies a game's rules to rolls and to characters' tracked values; the standalone servers install the Dimm City rule set: the Triumph to Catastrophe ladder, and Lucid and Surreal carrying over to a player's next check after a natural 20 or 1.
- **Turn order:** The host starts one with the players in it, adds the others, and writes what each rolled. Everyone sees on the board whose turn it is and who is next.
- **Characters:** At a table with a rule set the players write their own characters, and the host any of them: hit points and the other tracked values, abilities and gear. Using an ability takes its cost, and what happened to a character is told in the chat to those who may see it.
- **Handouts:** Letters, pictures and clues the host writes, shows to everyone or to some of the players, and takes back.
- **Chat:** Everyone in a session can type to each other in the Chat panel, or to one person alone. Its button counts what came in while the chat was closed, and a player who joins late or reloads sees the recent messages (the last 100). People can delete what they wrote, and the host anything they can read.
- **Fog of war:** The host can cover the map and reveal it room by room with the Fog of war tool. The host sees the fog half transparent and can keep working under it; players see it solid. Fog hides things on screen only: every player's browser still receives the whole canvas, so a player who opens developer tools can see under it.
- **Scenes:** The host prepares a board for each place, with its own map, drawings, fog and background colour, alone, and shows it to everyone with a press when it is ready. Each scene keeps what was drawn on it and where the tokens stood. A scene can be saved to a file and opened at another table.
- **Simple to Use:** A simple and intuitive interface that makes it easy for users to focus on the fun and not the tech.
- **Easy Configuration:** See the [Portal Configuration and Styling](docs/configuration.md) for more information on how to customize your portal's settings and appearance.

## Usage

To create a table:

1. Enter your name and a name for the table, and choose a rule set if you play by one.
1. Press `Create table`.
1. Press `Invite players`, on the empty board or in the Players panel, and send your friends the link it copies.

To join a table:

1. Open the invite link you were given.
1. Enter your name.
1. Press `Join table`.

There are no passwords. Anyone with the invite link can join, so only share it with the people you want at the table. If you reload the page you return to your seat, as the same player. A player who leaves keeps their seat, and the link takes them back to it. The host can remove a player in the Players panel. A signed-in player stays out until the host lets them back in; a guest can come back by the link unless the host locks the table, which lets nobody new join while everyone seated can still return.

A table's scenes are in the button at the upper left of the host's board, which names the one the host sees: press it to open another or make a new one, or to rename or delete one from the menu beside its name. Only the host sees a scene they open, until they press `Show to players`. `Save this scene to a file` downloads the board and the fog, and `Open a scene file` brings them back at any table: on an empty scene it fills it, on one in use it becomes a scene of its own. Tables themselves are kept only when the server has a `DATA_DIR`, see below.

## Current Status

This project is just starting and is under active development. We have a few major goals we are working towards currently.

- Basic features to run a TTRPG session.
- NPM packages for both the Portal Client and the Portal Server.
- Simple or automated deployment options.

Once these goals are met we will release a stable v1 release. For now, expect a lot of code changes, bugs, and missing features.

## Run Your own Portal

### Host a game from home

Run the Portal with Docker and open a table. **Settings** is in the header. You can share the Portal with players or invite a friend to host so they can run their own tables. See [Host a game from home](docs/home.md).

### Development

1. Clone this repository to your local machine using `git clone https://github.com/dimm-city/dimm-city-portal.git`.
2. Navigate to the project directory using `cd dimm-city-portal`.
3. Install dependencies with `npm install`.
4. Start the development server with `npm run dev`. The hub runs inside the dev server.
5. Open your web browser and visit `http://localhost:5173` to access the application.

### Production

```sh
npm ci
npm run build
npm start
```

`npm start` runs `server.js`, which serves the app and the hub together on one port, so no other configuration is needed. It reads these environment variables:

- `PORT`: the port to listen on. Defaults to `3000`.
- `HOST`: the address to bind to. Defaults to `0.0.0.0`.
- `CORS_ORIGIN`: an origin allowed to make cross-origin requests to the hub. Only needed when the client is served from somewhere else. Without it no CORS headers are sent. This does not stop other origins from opening WebSocket connections.
- `ALLOWED_ORIGINS`: comma separated exact origins, for example `https://dimm.city`. When set, the hub refuses a connection whose request carries an `Origin` header that is not listed; a request with no `Origin` header (a same-origin page) is accepted, and JSONP polling is refused. An entry must be exactly what the browser sends (scheme, host, port; no trailing slash; never with a default port, because a browser sends `https://dimm.city`, not `https://dimm.city:443`). Without it no check is made. Embedding sites with user accounts can also pass an `authenticate` hook: see [docs/server-example.md](docs/server-example.md).
- `ADDRESS_HEADER`: the request header that carries the client's address when a proxy sits in front of the server, for example `X-Forwarded-For`. The hub counts connections, sessions created and joins per address, and behind a proxy every connection has the proxy's address, so without this the whole site shares one limit. The last comma separated value of the header is used (the one your nearest proxy added). Unset, or the header absent: the connection's own address. Set it only when a proxy you control always sets the header; a client can send any header it likes. The limits themselves are in [docs/server-example.md](docs/server-example.md).
- `PORTAL_TABLE_CREATION`: `invite` (the default) lets administrators and people with a host invitation create tables in the browser. `signed-in` allows any signed-in user, `public` allows guests too, and `disabled` limits browser creation to administrators. Site integrations use their own API permissions. See [Accounts](docs/accounts.md).
- `DATA_DIR`: a directory where sessions are kept, so a restart or a deploy does not end them. Unset, nothing is kept. Tables nobody has changed for 180 days are deleted. See [docs/server-example.md](docs/server-example.md).
- `PORTAL_AUTH_SECRET`: a secret shared with your site's server, for signed-in users. When set, a connection whose handshake carries `auth.token`, a token made with `createPortalToken` from `dimm-city-portal/token` and the same secret, is that user (the hub uses the name in the token and keeps the seat for the user); a connection with no token is a guest who types a name; a connection with a token that fails (expired, damaged, made with another secret) is refused with "Authentication failed", so a signed-in person is not turned into a guest. Unset, empty or only white space, nobody is signed in. `dimm-city-portal/token` also exports `portalTokenAuth(secret)`, the hook `server.js` uses, for a site with its own hub, and `portalName(name)`, the name the hub accepts made from any string. `createPortalServer(io, { guestsCanCreate: false })` keeps guests from creating sessions. See [docs/server-example.md](docs/server-example.md). Keep the secret on servers only.
- `PORTAL_TUNNELS`: `on` enables the built-in tunnel controls in Settings. It requires `DATA_DIR`.
- `PORTAL_LOCAL_ADMIN`: the trusted direct TCP peer address or hostname for opening Settings without a key. Use it with a localhost-only listener or Docker port binding, as in the home setup. Tunnel and proxy requests still use credentials.
- `PUBLIC_PORTAL_HUB_URL`: the address of the hub that the standalone client connects to. Leave it unset when the hub is on the same server as the page (the default). Set it when the page is served from one place and the hub runs somewhere else, and set `CORS_ORIGIN` on the hub to match. It is read from the environment of the running server.

`npm ci` comes first because the build needs the dev dependencies; `npm ci --omit=dev` is for a runtime image that only runs `server.js` (see Docker below).

See [Adding Dimm City Portal Server to Your Site](docs/server-example.md) for other ways to run the hub.

On upgrade from v0.1.0, keep the data volume and use the home setup to carry forward local Settings access and any existing tunnel. Translate `WHO_MAY_OPEN` values `anyone`, `people` and `sites` to `public`, `signed-in` and `disabled`, respectively, if you want that browser policy at every address. A home instance can use the default `invite` policy.

### Run with Docker

```sh
docker compose up -d
```

builds the image and serves the app and the hub on `http://localhost:3000`. [compose.yaml](compose.yaml) lists the environment variables the server reads (the ones above, apart from `PUBLIC_PORTAL_HUB_URL`, which a page served together with its hub does not need), the port mapping and a named volume, `portal-data`, mounted on `/data`. `DATA_DIR` is `/data`, so sessions survive `docker compose restart` and a rebuilt image. Without Compose:

```sh
docker build -t dimm-city-portal .
docker run -d -p 3000:3000 -v portal-data:/data dimm-city-portal
```

- The container runs as the non-root user `node`. A new named volume takes the owner of `/data` from the image and is writable. A bind mount (`-v /srv/portal:/data`) keeps the owner of the host directory: make it writable by uid 1000 (`chown 1000 /srv/portal`).
- The image has a `HEALTHCHECK` that calls `/healthz`, which answers `200` with `ok` from the server itself, or `503` when the hub's storage or keys failed to become ready (a `DATA_DIR` it cannot write, say). `docker ps` shows the state.
- Behind a reverse proxy, pass WebSocket upgrades on `/portal-hub` through (for nginx: `proxy_http_version 1.1`, `proxy_set_header Upgrade $http_upgrade` and `proxy_set_header Connection "upgrade"`), and set `ADDRESS_HEADER` to the header your proxy sets to the client's address (for example `X-Forwarded-For`); otherwise every client shares the proxy's address and one set of per-address limits. Terminating TLS is the proxy's job.
- `docker stop` sends `SIGTERM`; the server finishes writing sessions and exits within seconds.

### Install the package

Each [release](https://github.com/dimm-city/dimm-city-portal/releases) has the npm package attached. Install it by its address, with the release's version in both places:

```sh
npm install https://github.com/dimm-city/dimm-city-portal/releases/download/v<version>/dimm-city-portal-<version>.tgz
```

No GitHub account or token is needed. `git` is: npm fetches the peer dependency `@dimm-city/ui` from its repository. To upgrade, install the new version's address.

### Use the client in your own site

Another Svelte or SvelteKit site can render `<Portal>` from this package and gets the canvas, dice, toasts, styles and icons with it. See [Embedding the client in another site](docs/configuration.md#embedding-the-client-in-another-site) for the asset copy step, the `assetsBase` setting and what the portal does to your page.

### Releasing

Set the version with `npm version <version> --no-git-tag-version`, and the same version in `src/lib/server/limits.js` (`VERSION`; a test compares them). Merge that to `main`.

A version on `main` that has no tag yet is released once every other CI job has passed: the `publish` job in [ci.yml](.github/workflows/ci.yml) pushes the Docker image to `ghcr.io/dimm-city/dimm-city-portal` (as `latest` and `v<version>`) and creates the GitHub Release, with its tag and the npm package. A version like `0.2.0-beta.1` is not released.

### Things to know

- Without `DATA_DIR`, sessions live in the server's memory. They end when the server restarts, and a session that has had nobody connected for two hours is deleted. Players who reconnect within that time return to their seats. With `DATA_DIR`, sessions survive a restart and are kept for 180 days after their last change.
- There is no database. A scene file saved by the host is how a Dream Master keeps their prep between sessions.
- The hub stops cleanly on `SIGTERM` and `SIGINT`.

## Contributing

We welcome contributions from the open-source community to help improve and expand this project. If you'd like to contribute, please follow these steps:

1. Fork this repository using the "Fork" button at the top of the page.
2. Create a new branch for your feature or bug fix using `git checkout -b feature/your-feature-name` or `git checkout -b bugfix/issue-number`.
3. Make your changes and commit them with clear, descriptive messages.
4. Push your changes to your forked repository using `git push origin feature/your-feature-name`.
5. Create a pull request (PR) from your branch to the main repository's `main` branch.
6. Wait for the project maintainers to review and merge your PR.

## License

Dimm City Portal is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.

## Contributors ✨

Thanks goes to these wonderful people ([emoji key](https://allcontributors.org/docs/en/emoji-key)):

<!-- ALL-CONTRIBUTORS-LIST:START - Do not remove or modify this section -->
<!-- prettier-ignore-start -->
<!-- markdownlint-disable -->
<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/itlackey"><img src="https://avatars.githubusercontent.com/u/6414031?v=4?s=100" width="100px;" alt="IT Lackey"/><br /><sub><b>IT Lackey</b></sub></a><br /><a href="https://github.com/dimm-city/dimm-city-portal/commits?author=itlackey" title="Code">💻</a> <a href="https://github.com/dimm-city/dimm-city-portal/commits?author=itlackey" title="Documentation">📖</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/Scotto1980"><img src="https://avatars.githubusercontent.com/u/99844122?v=4?s=100" width="100px;" alt="Scotto1980"/><br /><sub><b>Scotto1980</b></sub></a><br /><a href="#design-Scotto1980" title="Design">🎨</a></td>
    </tr>
  </tbody>
</table>

<!-- markdownlint-restore -->
<!-- prettier-ignore-end -->

<!-- ALL-CONTRIBUTORS-LIST:END -->

This project follows the [all-contributors](https://github.com/all-contributors/all-contributors) specification. Contributions of any kind welcome!

