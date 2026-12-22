# The programs a Portal at home is shared with (sharing.js, which reads what they print: change a version with its tests).
FROM cloudflare/cloudflared:2026.12.2 AS cloudflared
FROM tailscale/tailscale:v1.104.7 AS tailscale

# On the building machine's own platform: the app and what it depends on are the same files on every platform.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
WORKDIR /app
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/
COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscaled /usr/local/bin/
COPY package.json package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY server.js sharing.js ./
COPY src/lib/server ./src/lib/server
# The one file outside it that the hub reads: the file limits the browser shares.
COPY src/lib/fileLimits.js ./src/lib/fileLimits.js
COPY packages ./packages
COPY --from=build /app/build ./build
# Before VOLUME: a new named volume takes the owner of this directory.
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.js"]
