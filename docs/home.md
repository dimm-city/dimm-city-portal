# Host a game from home

You need a computer with [Docker Desktop](https://www.docker.com/products/docker-desktop/) running. Your friends need a browser and nothing else. There is no
router to set up.

## 1. Start the Portal

Open **PowerShell** (Windows) or **Terminal** (Mac), paste this line and press Enter:

```sh
docker run -d --name portal --pull always --restart unless-stopped -p 127.0.0.1:3000:3000 --add-host portal-host:host-gateway -v portal-data:/data -e PORTAL_LOCAL_ADMIN=portal-host -e PORTAL_TUNNELS=on ghcr.io/dimm-city/dimm-city-portal
```

Open <http://localhost:3000>. **Settings** is in the header and opens directly from this computer. The container starts again by itself with Docker.

## 2. Open a table and invite your friends

1. Type your name and a name for the table, and press **Create table**.
2. Press **Invite players**, on the empty board. The first time, the Portal asks how your friends reach it. Pick one:

   | | Quick link | Permanent address |
   | --- | --- | --- |
   | Good for | one evening | a game that goes on |
   | Account | none | a free Tailscale account (the free plan is for personal use) |
   | Set-up | one press, up to a minute | two pages to say yes on, a few minutes, once |
   | The address | changes when the Portal restarts | stays the same |
   | Run by | [Cloudflare](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/), which does not promise it is always up | [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) |

3. Press **Invite players** again (it is in the **Players** panel too): it copies the invite link. Send that (not the address in your own browser's bar: `localhost` leads your friends nowhere). They open it, type their
   name, and are at your table.

Keep playing at `http://localhost:3000` yourself. To change or stop how friends reach you, open **Settings** on the front page.

## Let a friend create tables

Once sharing is on, open **Settings → Table hosts**, enter your friend's name, and choose **Make invitation**. Copy the invitation and send it privately. Your friend opens it and chooses **Sign in**. They can create tables on the front page and manage them under **Your tables**. They can use the same link to sign in again.

**Revoke** ends access through that link, including active sessions. The tables stay on the Portal. Use a permanent address if your friend needs the link to work after a restart.

A quick link works until the Portal restarts. The restart gives a new address: the old links lead nowhere, and your friends' browsers do not know their seats at the new one. Send the new invite link, or give a player their
old seat with a link of their own (**⋯** at the end of the bar over the board, **Manage table**, then **⋯** beside their name, **New link**).

## Is it safe?

- Nothing on your computer or home network is opened but the Portal. Your router stays closed, and the connection is encrypted (`https`).
- Administrators can change sharing settings. By default, administrators and people with a host invitation can create tables. Players can join by table invite.
- Everyone who has a table's invite link can join it, so send it only to the people you play with.
- **Stop sharing** in Settings closes the address at once.

## If something does not work

- **"Cannot be reached right now".** The Portal keeps trying. Check that the computer is online. Some work and school networks block these services.
- **A friend's link opens somebody else's "not found" page.** The address in it leads nowhere: with a quick link, the Portal has restarted since you sent it. Copy the invite link again and send that.
- **A permanent address that stays at "Getting your address…".** A new one can take a few minutes, sometimes ten, the first time.
- **The Portal asks you to sign in to Tailscale again.** Tailscale asks for that every 180 days. To stop it, find `dimm-city-portal` on
  Tailscale's [Machines](https://login.tailscale.com/admin/machines) page and choose **Disable key expiry**.
- **Your friends lose the table when you walk away.** The computer went to sleep: turn sleep off while you play.
- **To get a new version,** run `docker rm -f portal`, then the line from step 1 again. Your tables are kept.

## How it works

For people who run or change the Portal. `PORTAL_TUNNELS=on` enables the tunnel controls and needs `DATA_DIR`. The image holds `cloudflared` and Tailscale; `sharing.js`
runs the one that was picked and starts it again when it ends. A quick link's address is shown, and put in
invite links, once the internet's name servers know it, or after a minute. The choice is kept in `sharing.json`, and Tailscale's sign-in in `tailscale/`, in the data folder.

Shared traffic comes in through a separate listener that records the visitor's address for rate limits. The local administration shortcut applies to direct localhost requests from the configured Docker host. Guests and creators use their own access when they visit the shared address.
