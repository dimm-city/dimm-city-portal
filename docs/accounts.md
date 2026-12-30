# Accounts on a standalone Portal

This is for the person who runs a Portal on its own, not for a site that runs tables (a site brings its own people with seat tickets).

By default everyone at your Portal is a guest: a host has a host link, a player an invite link, and "Your tables" lists what that one browser holds.
You can let people **sign in** as well, with **Google** or **itch.io**. Then a host finds their tables on any device with no host link, and a
player's seat is theirs wherever they sign in, and nobody else can take it with the same invite link. Nobody has to sign in; guests work as before.

## What you need

- **A data folder.** Start the server with `DATA_DIR` set. Without it the Portal keeps nothing between runs, so it cannot keep providers or people,
  and the Settings page says so.
- **The address people reach the Portal at.** The Portal builds the redirect address from the address the browser used (its `Host`, and https
  where the request came so or a proxy in front says so with `X-Forwarded-Proto`). Behind a proxy, let it
  pass the browser's `Host` and set `X-Forwarded-Proto`; otherwise the provider refuses the sign-in (the address is not one you registered) and
  signed-in people's connections are treated as guests. The provider sends people back only to an address you registered, so a request that
  names another host gets nowhere.

## 1. Get a Google client id and secret

1. In the [Google Cloud console](https://console.cloud.google.com/), choose or make a project, then **APIs & Services → OAuth consent screen**
   and fill it in (an external app, with your Portal's name). The scopes the Portal asks for are `openid` and `profile`.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID**, application type **Web application**.
3. Under **Authorized redirect URIs** add the redirect address
   `https://<your portal>/portal-api/accounts/google/callback`.
4. Copy the **client ID** and **client secret** Google shows.

## 2. Get an itch.io client id

1. At itch.io open **Settings → OAuth applications** (`https://itch.io/user/settings/oauth-apps`) and make a new application.
2. Add the redirect address as an allowed redirect URI:
   `https://<your portal>/portal-api/accounts/itch/callback`.
3. Copy the **client ID**. itch.io's sign-in used here has no client secret.

## 3. Turn a provider on

**On your own computer** (`HOME_SHARING`, [home.md](home.md)), open **Settings** on the front page. Under **Sign-in** press **Set up** at the provider,
enter the client id (and for Google the client secret) and press **Turn on**. The page shows the redirect addresses to register: the one your friends
come by, and your own computer's. A quick link's address changes with every restart, so sign-in needs the permanent address. To change what you entered
press **Change**: for Google, leave the secret empty to keep the one saved.

**On a server**, nobody is the operator in a browser, so say it to the API with the operator key ([configuration.md](configuration.md#running-tables-from-a-site-the-api)):

```sh
curl -X PUT https://<your portal>/portal-api/accounts/providers/google \
  -H "Authorization: Bearer $OPERATOR_KEY" -H 'content-type: application/json' \
  -d '{"clientId":"…","clientSecret":"…"}'
```

For itch.io the path ends in `/itch` and there is no `clientSecret`. Send only a `clientId` to keep the secret saved.

From then on the front page has **Sign in**, which leads to `/account` and its "Sign in with Google" or "Sign in with itch.io". **Turn off**, or a
`DELETE` to the same path, forgets what the provider issued; sign-ins already under way at that provider are refused, and people already signed in stay
signed in until they sign out or 12 hours pass.

A saved secret is never shown again: the page and the API say only that one is set. Settings are never read from environment variables.

## What is stored

In the data folder, next to `admin.json`:

| File | What it holds |
| --- | --- |
| `providers.json` | The client ids, and Google's client secret. Readable by its owner only (mode 0600); written in one step. The only place the secret is kept. |
| `people.json` | One row for each person: an id the Portal made, the provider, the provider's id for the account, and the display name; and which tables they have a seat at. No email address, no provider token. Mode 0600. |

Sessions (the cookie a signed-in person holds, 12 hours) are kept as a hash and an expiry in `signins.json` in the data folder, beside the operator's sign-ins (mode 0600): a restart signs nobody out. Without a data folder they are in memory. A
table's own files hold, for a seat that belongs to a person, that person's id; the room export holds no person.

Nobody is matched by email or name: signing in with Google and with itch.io makes two people. A person can change their display name on `/account`.

## Who may open a table

`WHO_MAY_OPEN` is `anyone` (the default), `sites`, or `people`: only signed-in people open tables on the front page; a guest finds the sign-in links in the form's place. Sites and
the operator open tables through the API as before. Guests can still join a table by its link.

## What a signed-in person gets

- A table they open is theirs: listed under **Your tables** on the front page wherever they sign in, and hosted from `/tables/<table>` without the host link.
- A table they join from its link while signed in gives them a seat that is theirs: they return to it from any device.
- A seat they already sat in as a guest (one an invite link gave them, a table they opened before signing in) stays a guest's seat until they keep
  it: **Your account** (their name in the corner of the page) shows how many tables and seats the browser holds and a button **Keep as <their name>**. Only that press binds them, never a
  sign-in or a return to the table, so a browser signed in to someone else's account by a trick gives that account nothing unasked. Once kept, a seat
  is theirs alone: a guest or another person holding the same link is refused.
- A seat bound to a person acts as that person wherever it is reached from: the signed-in cookie, a socket, or the Portal's own checks on a request made as the person. Nothing else gives anyone that seat: its link is refused to everyone else.
- One person's list holds at most 200 tables. A person whose list is full is told so when they open or join one more; you, the operator, can delete the
  tables they no longer need.
- A site's tables are never listed for, opened by or hosted by a person: there a signed-in person is a guest. The operator's key and a site's key
  work as before.
- A table exported and imported again (to move it, or to another Portal) has no seat bound to anyone: the export holds no person and no secret, so
  nobody comes back to it without a new invite link, and it leaves its people's lists.
- If `people.json` cannot be read, sign-in is off until it is fixed, and the seats bound to people stay bound: an old link opens none of them.

On your own computer you are the operator, signed in as a person or not, so the tables pages there may do everything. A host link opened for one table acts
at that table only, and a signed-in person at their own.
