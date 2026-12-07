# 22: Docker image and compose file (closes #22)

Read `../developer-rules.md` first, then the issue. This item needs item 13 merged, for the data
directory.

## Goal

Someone can self-host the portal with one command, and their sessions survive a restart of the
container.

## Contract

- A `Dockerfile` with two stages on a small official Node 22 image.
  - Build stage: `npm ci`, then `npx vite build`. Not `npm run build`: that also builds the npm
    package, which the image does not need.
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
  variables that `server.js` actually reads, each with a comment. Declare nothing the server
  does not read.
- A "Run with Docker" section in the README.
- **A CI job** that builds the image, starts a container, waits for it to report healthy, checks
  `/healthz` and the front page, and runs one create-and-join through the hub with a small Node
  script. The agent sandbox may not have a working Docker daemon; CI is then the only proof the
  image builds.

## Acceptance

- If Docker works in your sandbox: build the image, run it, show the health status, create and
  join a session against it, restart the container and show the session is still there. Report
  the image size.
- If it does not: say so plainly, and do not claim the image builds. The CI job is the proof,
  and it can only run once a pull request exists.
- `/healthz` has a hub-less unit or end-to-end check that runs everywhere.
- The compose file passes `docker compose config` where Docker is available.

## Traps

- The Docker files on the branch of closed pull request #9 cannot be used as they are: that
  build used the Azure adapter, nothing attached the hub outside the dev server, and its compose
  file declared a volume and variables nothing read. The issue lists this.
- `adapter-node` keeps packages listed in `dependencies` external, so the run stage needs
  `node_modules`.
- The container must stop promptly on `SIGTERM`; `server.js` already handles it. Use the exec
  form of `CMD` so the signal reaches Node.
- Behind a reverse proxy the hub needs WebSocket upgrades passed through, and the per-address
  limits need `ADDRESS_HEADER` (item 15). Put both in the README section.

## Out of scope

Publishing the image to a registry. Kubernetes manifests. TLS termination.

## Spec

Section 6: `/healthz` and the image.
