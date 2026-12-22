# Dimm City Portal

**A lightweight online tabletop for your next game night.** Open a table, send the link, play. A shared board for
maps and tokens, fog of war, dice the server rolls, chat, items you reveal when the moment comes, and character
sheets. It works with any tabletop RPG. It is free and open source (MIT), and you can run it yourself.

<!-- screenshot needed -->

## Why it's nice at the table

- **Nobody needs an account.** Type a name, open a table and share the link. The link is the invite.
- **A reload doesn't end anyone's game.** If you refresh the page or drop your connection for a moment, you're back in your seat. The host is still the host and the board looks as everyone left it.
- **The server rolls every die.** You pick a roll and everyone watches the 3D dice land. The browser applies no rules and can't change a result.
- **Each seat sees what it should.** The host shows a note to everyone, to one player or to nobody, and players see only what they have been shown.
- **It fits a phone.** The form, toolbar, chat and roll list all work on a 375px-wide screen.
- **Any RPG.** A table with no rule set rolls plain dice. A rule set is a plug-in that brings a game's dice, the values it tracks and its sheet views. The Dimm City rule set comes installed as an example ([write your own](docs/rulesets.md)).

## Start a table in a minute

With Docker:

```sh
git clone https://github.com/dimm-city/dimm-city-portal.git
cd dimm-city-portal
docker compose up -d
```

Open `http://localhost:3000`, enter your name and a name for the table, and press **Create**. Share the address bar
with your players. Tables are saved in the `portal-data` volume and survive a restart. [compose.yaml](compose.yaml) lists
the settings you can change.

Without Docker:

```sh
npm ci && npm run build && npm start   # http://localhost:3000
npm install && npm run dev             # for development: http://localhost:5173
```

The app and its hub run as a single process. Set `DATA_DIR` to keep tables in files on disk. Without it they live in
memory and are lost when the server stops.

## What's inside

- **The board.** Pan and zoom over a grid. The host pastes or inserts a map image and draws, writes and erases. Each player moves their own token and can pick its picture.
- **Fog of war.** The host covers the map and reveals it with a brush. Fog only hides things on screen: a player who opens the browser's developer tools can still see under it, so keep secrets off the board.
- **Dice.** A dice menu, a toast for each roll and a list of recent rolls. With the Dimm City rule set, a check lands on the Triumph-to-Catastrophe ladder.
- **Chat.** Anyone who joins late or reloads sees the last 100 messages.
- **Items.** The host puts notes on the table and decides who sees each one.
- **Character sheets.** A site or the operator puts sheets on a table. The table's rule set provides their actions, such as spending AP or taking damage in the Dimm City set.
- **Scenes.** The host saves the board and the fog to a file and loads them at the next session.
- **Your tables.** `/tables` lists the tables your browser hosts. Sign-in with Google or itch.io is optional and lets you reach your tables from any device ([accounts](docs/accounts.md)).
- **An operator page** at `/admin` for managing every table, importing tables and issuing site keys.

## Put it in your own site

The package isn't published to npm yet. Install it from GitHub, and it builds itself during the install:

```sh
npm install git+https://github.com/dimm-city/dimm-city-portal.git
```

```svelte
<script>
  import { Portal } from 'dimm-city-portal';
</script>

<Portal config={{ assetsBase: '/portal' }} />
```

Copy the package's dice and icon assets to the folder you serve as `assetsBase`, then run a hub next to your site
with `createPortalServer` from `dimm-city-portal/server`. A site can also open tables, seat its own players and
hand out sheets through the API.

## Read more

- [Configuration, styling and embedding](docs/configuration.md)
- [Running the hub: standalone, in SvelteKit or in your own Node server](docs/server-example.md)
- [Rule sets](docs/rulesets.md) and [accounts](docs/accounts.md)
- [Behaviour reference](docs/spec.md), the full description of what the hub and the client do

## Contributing

Issues and pull requests are welcome. Fork the repository, make a branch and open a pull request against `main`.
Thanks to [IT Lackey](https://github.com/itlackey) (code, docs) and [Scotto1980](https://github.com/Scotto1980) (design).

## License

MIT. See [LICENSE](LICENSE).
