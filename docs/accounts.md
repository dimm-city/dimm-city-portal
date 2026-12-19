# Accounts on a standalone Portal

This is for the person who runs a Portal on its own, not for a site that runs tables (a site brings its own people with seat tickets).

By default everyone at your Portal is a guest: a host has a host link, a player an invite link, and "Your tables" lists what that one browser holds.
You can let people **sign in** as well, with **Google** or **itch.io**. Then a host finds their tables on any device with no host link, and a
player's seat is theirs wherever they sign in, and nobody else can take it with the same invite link. Nobody has to sign in; guests work as before.

## What you need

- **A data folder.** Start the server with `DATA_DIR` set. Without it the Portal keeps nothing between runs, so it cannot keep providers or people,
  and the operator page says so.
- **The address people reach the Portal at**, the same one `ORIGIN`-style settings and your proxy use. Behind a proxy, let it pass `X-Forwarded-Proto`
  and the `Host` the browser used, so the Portal builds the right redirect address.

## 1. Get a Google client id and secret

1. In the [Google Cloud console](https://console.cloud.google.com/), choose or make a project, then **APIs & Services → OAuth consent screen**
   and fill it in (an external app, with your Portal's name). The scopes the Portal asks for are `openid` and `profile`.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID**, application type **Web application**.
3. Under **Authorized redirect URIs** add the redirect address the operator page shows for Google, which is
   `https://<your portal>/portal-api/accounts/google/callback`.
4. Copy the **client ID** and **client secret** Google shows.

## 2. Get an itch.io client id

1. At itch.io open **Settings → OAuth applications** (`https://itch.io/user/settings/oauth-apps`) and make a new application.
2. Add the redirect address the operator page shows for itch.io as an allowed redirect URI:
   `https://<your portal>/portal-api/accounts/itch/callback`.
3. Copy the **client ID**. itch.io's sign-in used here has no client secret.

## 3. Turn a provider on

Sign in at `/admin` with the operator key, find **Sign-in providers**, enter the client id (and for Google the client secret) and press **Turn on**.
The page shows the redirect address to register with each provider. From then on `/tables` and `/account` offer "Sign in with Google" or "Sign in with
itch.io". To change what you entered press **Replace**: for Google, leave the secret empty to keep the one saved. **Turn off** forgets what the provider
issued; sign-ins already under way at that provider are refused, and people already signed in stay signed in until they sign out or 12 hours pass.

A saved secret is never shown again: the page says only that one is set. Settings are never read from environment variables.

## What is stored

In the data folder, next to `admin.json`:

| File | What it holds |
| --- | --- |
| `providers.json` | The client ids, and Google's client secret. Readable by its owner only (mode 0600); written in one step. The only place the secret is kept. |
| `people.json` | One row for each person: an id the Portal made, the provider, the provider's id for the account, and the display name; and which tables they have a seat at. No email address, no provider token. Mode 0600. |

Sessions (the cookie a signed-in person holds, 12 hours) are kept in memory, as a hash: a restart signs everyone out, and they sign in again. A
table's own files hold, for a seat that belongs to a person, that person's id; the room export holds no person.

Nobody is matched by email or name: signing in with Google and with itch.io makes two people. A person can change their display name on `/account`.

## Who may open a table

`WHO_MAY_OPEN` is `anyone` (the default), `sites`, or `people`: only signed-in people open tables on the front page; a guest is told to sign in. Sites and
the operator open tables through the API as before. Guests can still join a table by its link.

## What a signed-in person gets

- A table they open is theirs: listed under **Your tables** wherever they sign in, and hosted from `/tables/<table>` without the host link.
- A seat they take by an invite link is bound to them: they return to it from any device, and a guest or another person holding the same link is refused.
- A guest who signs in keeps what their browser holds: the Portal asks the browser for each table's seat secret and binds only the seats it can prove. Nothing is
  granted at a table the browser held no secret for.
- A site's tables are never listed for, opened by or hosted by a person. The operator's key and a site's key work as before.
