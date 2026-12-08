# 22: Docker image and compose file (closes #22)

Read `../developer-rules.md` first, then the issue. Items 13 (sessions kept in `DATA_DIR`) and 15
(`ADDRESS_HEADER`) are merged on the branch you start from.

## Goal

Someone can self-host the portal with one command, and their sessions survive a restart of the
container.

## Contract

- A `Dockerfile` with two stages on the official `node:22-alpine` image (its Node must satisfy
  `engines.node`, `>=22.17`).
  - Build stage: `npm ci`, then `npm run build` (the issue's shape; the image uses only `build/`).
  - Run stage: `build/`, `server.js`, `src/lib/server/`, `package.json`, `package-lock.json`,
    and production dependencies only (`npm ci --omit=dev`). `server.js` imports the hub from
    `src/lib/server/`, which is why that directory is copied.
  - Runs as a non-root user. `CMD ["node", "server.js"]`. `PORT` and `HOST` from the environment.
  - `DATA_DIR=/data`, declared as a volume and writable by that user.
- A `.dockerignore` that keeps `node_modules`, `build`, `dist`, `.git`, `tests` and `docs` out of
  the build context.
- **`/healthz`** in `server.js`: answers `200` with a short body before the request reaches the
  SvelteKit handler. The image's `HEALTHCHECK` calls it with Node, so the image needs no extra
  tool.
- A `compose.yaml` with the port mapping, a named volume for `/data`, and the environment
  variables that `server.js` actually reads, each with a comment. With items 13 and 15 merged
  those are `PORT`, `HOST`, `CORS_ORIGIN`, `ALLOWED_ORIGINS`, `ADDRESS_HEADER` and `DATA_DIR`;
  check `server.js` as it is when you start. Declare nothing the server does not read.
  `PUBLIC_PORTAL_HUB_URL` (read by the app) is only for a page served apart from its hub; the
  image serves both, so leave it out.
- A "Run with Docker" section in the README.
- **A CI job** in `.github/workflows/ci.yml` that builds the image, starts a container with a
  named volume, waits for it to report healthy, checks `/healthz` and the front page, and runs a
  small Node script (`socket.io-client`) that creates a session and joins it as a player. Then it
  restarts the container, waits for healthy again, and the same script rejoins as the host and as
  the player with the credentials it kept, the way a page does after a reload (spec 4.5). It shows
  the session is still there: the player's seat, and the commands `commandsSince(0)` returns, are
  as before the restart (the join payload carries no commands).

## Acceptance

- **Build and run the image here.** The orchestrator started a Docker daemon in this sandbox
  (`docker info` answers). It has no bridge network, so build and run with `--network host`, and
  the sandbox reaches the npm registry only through its proxy:
  - A local base image that trusts the proxy is already tagged `node:22-alpine` (the
    orchestrator built it), so the committed Dockerfile stays as it is and the CI job builds on
    the real image. `docker image inspect node:22-alpine --format '{{.Config.Env}}'` shows
    `NODE_EXTRA_CA_CERTS=/proxy.crt`. Only if it does not, rebuild it:
    ```
    mkdir -p <your scratch>/base && cp /root/.ccr/ca-bundle.crt <your scratch>/base/proxy.crt
    printf 'FROM node:22-alpine\nCOPY proxy.crt /proxy.crt\nENV NODE_EXTRA_CA_CERTS=/proxy.crt npm_config_cafile=/proxy.crt\n' > <your scratch>/base/Dockerfile
    docker build --network host -t node:22-alpine <your scratch>/base
    ```
  - Build: `docker build --network host --build-arg HTTPS_PROXY --build-arg HTTP_PROXY --build-arg NO_PROXY -t dimm-city-portal .`
  - Run the CI script against a container started with `--network host`, a named volume on
    `/data` and `PORT` set to a free port. Restart the container (`docker restart`), wait for it
    to report healthy, and rejoin. Then `docker compose config` on the compose file.
  - Remove your containers, volumes and the `dimm-city-portal` image when done; leave the base
    image.
  - Paste the exact commands and their output in your report, so the orchestrator can rerun
    them.
- The CI job is the proof on a real runner: it runs when the orchestrator pushes the merge.
- `/healthz` has a hub-less unit or end-to-end check that runs everywhere.
- Normal gates as for every item.

## Traps

- The Docker files on the branch of closed pull request #9 cannot be used as they are: that
  build used the Azure adapter, nothing attached the hub outside the dev server, and its compose
  file declared a volume and variables nothing read. The issue lists this.
- `adapter-node` keeps packages listed in `dependencies` external, so the run stage needs
  `node_modules`.
- Nothing about this sandbox (its proxy, its certificate, `--network host`) goes into a committed
  file.
- The container must stop promptly on `SIGTERM`; `server.js` already handles it, and with
  `DATA_DIR` set it finishes what is still being written before it exits (item 13). Use the exec
  form of `CMD` so the signal reaches Node. Do not shorten the stop grace period.
- Create `/data` in the image and give it to the run user before `VOLUME`: a new named volume
  takes the owner of the image's directory. A bind mount keeps the owner of the host directory;
  say so in the README section.
- Behind a reverse proxy the hub needs WebSocket upgrades passed through, and the per-address
  limits need `ADDRESS_HEADER` (item 15). Put both in the README section.

## Out of scope

Publishing the image to a registry. Kubernetes manifests. TLS termination.

## Spec

Section 6: `/healthz` and the image.
