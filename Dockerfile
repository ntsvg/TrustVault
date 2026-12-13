# TrustVault production images. Build a target with: docker build --target <api|web|tools> -t trustvault-<target> .
# NOTE: not built in the authoring sandbox (no registry access there); see DEPLOYMENT.md "What was and was not verified".

# ---- build: installs everything from the lockfile and builds both workspaces ----
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
RUN npm ci
COPY server server
COPY web web
RUN npm run build -w server && npm run build -w web

# ---- tools: one-shot migration runner (needs the Prisma CLI, so it keeps dev dependencies) ----
FROM build AS tools
WORKDIR /app/server
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# ---- api: runtime dependencies only, runs as the unprivileged "node" user ----
FROM node:24-bookworm-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
RUN npm ci --omit=dev -w server && npm cache clean --force
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
USER node
WORKDIR /app/server
EXPOSE 3000
# Caddy admin API listens on localhost only inside the container; it answering means Caddy is up and the config loaded.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]

# ---- web: Caddy serves the static app, terminates HTTPS and proxies /api to the api container ----
FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/web/dist /srv
# Caddy admin API listens on localhost only inside the container; it answering means Caddy is up and the config loaded.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:2019/config/ || exit 1
FROM api AS render
