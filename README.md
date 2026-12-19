# Dimm City Portal VTT

<!-- ALL-CONTRIBUTORS-BADGE:START - Do not remove or modify this section -->
[![All Contributors](https://img.shields.io/badge/all_contributors-2-orange.svg?style=flat-square)](#contributors-)
<!-- ALL-CONTRIBUTORS-BADGE:END -->

Welcome to the repository of our open-source project, **Dimm City Portal**. This platform is designed for enthusiasts and players of tabletop roleplaying games (TTRPGs), allowing them to create, manage, and play their TTRPG experiences directly in their web browser without the need for complicated setup, or yet another subscription.

![Portal Creation Screenshot](docs/dc-portal-screenshot.png)

Check out the demo: [https://demo.dimm.city](https://demo.dimm.city)

## Features

- **Web-Based:** Play your favorite TTRPGs right in your web browser without the need for additional software or installations.
- **Multiplayer Support:** Invite friends to join your TTRPG session with a link. The Dream Master (the host) and players share one canvas in real time.
- **Stays with you:** Reloading the page, or losing your connection for a moment, puts you back in your seat. The host stays the host and the canvas comes back as everyone left it.
- **Draw and annotate:** The host draws, writes and erases on a shared canvas. Players can pan and zoom, and move their own token.
- **Tokens:** Every player gets one token. Players can choose their own image for it ("Choose image..." in the toolbar); the choice is remembered in the browser.
- **3D dice:** Pick a roll from the dice control in the toolbar. Everyone sees who rolled what, and the dice control keeps a list of recent rolls. The dice offered are configurable. A table can play by an installed rule set ([docs/rulesets.md](docs/rulesets.md)) that applies a game's rules to rolls and to characters' tracked values; the standalone servers install the Dimm City rule set: the Triumph to Catastrophe ladder, and Lucid and Surreal carrying over to a player's next check after a natural 20 or 1.
- **Chat:** Everyone in a session can type to each other from the chat button in the toolbar. The button is marked when a message arrives while the chat is closed, and a player who joins late or reloads sees the recent messages (the last 100).
- **Fog of war:** The host can cover the map and reveal it room by room with the fog control in the toolbar. The host sees the fog half transparent and can keep working under it; players see it solid. Fog hides things on screen only: every player's browser still receives the whole canvas, so a player who opens developer tools can see under it.
- **Save and load scenes:** The host can save the canvas and the fog to a file and load them again later, so your prep survives between sessions.
- **Simple to Use:** A simple and intuitive interface that makes it easy for users to focus on the fun and not the tech.
- **Easy Configuration:** See the [Portal Configuration and Styling](docs/configuration.md) for more information on how to customize your portal's settings and appearance.

## Usage

To create a new session, follow these steps:

1. Enter your name and a name for the portal.
1. Click `Create` to create a new session.
1. Share the invite link with your friends. It is the address in your browser's address bar, and it is also shown in the session details.

To join an existing session, follow these steps:

1. Open the invite link you were given.
1. Enter your name.
1. Click `Connect` to join the session.

There are no passwords. Anyone with the invite link can join, so only share it with the people you want at the table. If you reload the page you return to your seat, as the same player.

To keep your prep, use `Save scene` (host only) to download the canvas and the fog to a file, and `Load scene` to put them back in a later session (the file's fog replaces the session's; a file without fog leaves it). Sessions themselves are kept only when the server has a `DATA_DIR`, see below.

## Current Status

This project is just starting and is under active development. We have a few major goals we are working towards currently.

- Basic features to run a TTRPG session.
- NPM packages for both the Portal Client and the Portal Server.
- Simple or automated deployment options.

Once these goals are met we will release a stable v1 release. For now, expect a lot of code changes, bugs, and missing features. Check the [TODO](TODO.md) to see a running list of features we are working on.

## Run Your own Portal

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
- `WHO_MAY_OPEN`: `anyone` (the default), `sites` (only sites and the operator open tables) or `people` (only signed-in people, see [docs/accounts.md](docs/accounts.md), open tables on the front page).
- `DATA_DIR`: a directory where sessions are kept, so a restart or a deploy does not end them. Unset, nothing is kept. Sessions nobody has changed for 30 days are deleted. See [docs/server-example.md](docs/server-example.md).
- `PORTAL_AUTH_SECRET`: a secret shared with your site's server, for signed-in users. When set, a connection whose handshake carries `auth.token`, a token made with `createPortalToken` from `dimm-city-portal/token` and the same secret, is that user (the hub uses the name in the token and keeps the seat for the user); a connection with no token is a guest who types a name; a connection with a token that fails (expired, damaged, made with another secret) is refused with "Authentication failed", so a signed-in person is not turned into a guest. Unset, empty or only white space, nobody is signed in. `dimm-city-portal/token` also exports `portalTokenAuth(secret)`, the hook `server.js` uses, for a site with its own hub, and `portalName(name)`, the name the hub accepts made from any string. `createPortalServer(io, { guestsCanCreate: false })` keeps guests from creating sessions. See [docs/server-example.md](docs/server-example.md). Keep the secret on servers only.
- `PUBLIC_PORTAL_HUB_URL`: the address of the hub that the standalone client connects to. Leave it unset when the hub is on the same server as the page (the default). Set it when the page is served from one place and the hub runs somewhere else, and set `CORS_ORIGIN` on the hub to match. It is read from the environment of the running server.

`npm ci` comes first because the build needs the dev dependencies; `npm ci --omit=dev` is for a runtime image that only runs `server.js` (see Docker below).

See [Adding Dimm City Portal Server to Your Site](docs/server-example.md) for other ways to run the hub.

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
- The image has a `HEALTHCHECK` that calls `/healthz`, which answers `200` with `ok` from the server itself. `docker ps` shows the state.
- Behind a reverse proxy, pass WebSocket upgrades on `/portal-hub` through (for nginx: `proxy_http_version 1.1`, `proxy_set_header Upgrade $http_upgrade` and `proxy_set_header Connection "upgrade"`), and set `ADDRESS_HEADER` to the header your proxy sets to the client's address (for example `X-Forwarded-For`); otherwise every client shares the proxy's address and one set of per-address limits. Terminating TLS is the proxy's job.
- `docker stop` sends `SIGTERM`; the server finishes writing sessions and exits within seconds.

### Install the package from a git URL

The package is not published to npm yet, but a site can install it straight from git, for example `npm install git+https://github.com/dimm-city/dimm-city-portal.git`. npm builds `dist` on install (the `prepare` script runs `svelte-kit sync && svelte-package`); it does nothing when the development dependencies or the sources are not there, so `npm ci --omit=dev` and the Docker build are not affected.

### Use the client in your own site

Another Svelte or SvelteKit site can render `<Portal>` from this package and gets the canvas, dice, toasts, styles and icons with it. See [Embedding the client in another site](docs/configuration.md#embedding-the-client-in-another-site) for the asset copy step, the `assetsBase` setting and what the portal does to your page.

### Releasing the package

The package is published by the project owner; nothing here publishes it automatically.

1. Set the version in `package.json`.
2. `npm run package` builds `dist/` with `svelte-package` and checks it with `publint`. It must finish with "All good!".
3. `npm pack --dry-run` lists what the tarball will contain: `dist/`, the licence and readme, and the files the client loads at run time (`static/dice` and three files in `static/assets`, see `files` in `package.json`).
4. `npm pack` makes the tarball. Install it in a scratch SvelteKit app, copy the assets as the docs describe, and check that `<Portal>` renders and works.
5. `npm publish`. It runs `npm run package` first (the `prepublishOnly` script).

### Things to know

- Without `DATA_DIR`, sessions live in the server's memory. They end when the server restarts, and a session that has had nobody connected for two hours is deleted. Players who reconnect within that time return to their seats. With `DATA_DIR`, sessions survive a restart and are kept for 30 days after their last change.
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

<p xmlns:cc="http://creativecommons.org/ns#" xmlns:dct="http://purl.org/dc/terms/"><a property="dct:title" rel="cc:attributionURL" href="https://github.com/dimm-city/dimm-city-portal">Dimm City Portal</a> by <a rel="cc:attributionURL dct:creator" property="cc:attributionName" href="https://github.com/dimm-city/">Dimm City RPG</a> is licensed under <a href="https://creativecommons.org/licenses/by-sa/4.0/?ref=chooser-v1" target="_blank" rel="license noopener noreferrer" style="display:inline-block;">CC BY-SA 4.0<img style="height:22px!important;margin-left:3px;vertical-align:text-bottom;" src="https://mirrors.creativecommons.org/presskit/icons/cc.svg?ref=chooser-v1" alt=""><img style="height:22px!important;margin-left:3px;vertical-align:text-bottom;" src="https://mirrors.creativecommons.org/presskit/icons/by.svg?ref=chooser-v1" alt=""><img style="height:22px!important;margin-left:3px;vertical-align:text-bottom;" src="https://mirrors.creativecommons.org/presskit/icons/sa.svg?ref=chooser-v1" alt=""></a></p>

This means you are free to use, share, and adapt this work as long as you attribute the original authors. See the [LICENSE](LICENSE) file for details.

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

