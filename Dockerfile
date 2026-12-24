# syntax=docker/dockerfile:1

# Build every workspace, then keep only what the server needs at runtime.
FROM node:22-slim AS build
WORKDIR /app

RUN npm install -g pnpm@12.3.4

# Manifests first, so a source-only change does not reinstall dependencies.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY libs/authz/package.json libs/authz/
COPY libs/contracts/package.json libs/contracts/
COPY libs/db/package.json libs/db/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build


FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000

COPY --from=build /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=build /app/node_modules ./node_modules

# pnpm links each workspace package's dependencies here, so these must travel
# with the root node_modules above.
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/libs/authz/node_modules ./libs/authz/node_modules
COPY --from=build /app/libs/contracts/node_modules ./libs/contracts/node_modules
COPY --from=build /app/libs/db/node_modules ./libs/db/node_modules

COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist

COPY --from=build /app/libs/authz/package.json ./libs/authz/package.json
COPY --from=build /app/libs/authz/dist ./libs/authz/dist
COPY --from=build /app/libs/contracts/package.json ./libs/contracts/package.json
COPY --from=build /app/libs/contracts/dist ./libs/contracts/dist
COPY --from=build /app/libs/db/package.json ./libs/db/package.json
COPY --from=build /app/libs/db/dist ./libs/db/dist
COPY --from=build /app/libs/db/drizzle ./libs/db/drizzle

COPY scripts/docker-entrypoint.sh ./scripts/docker-entrypoint.sh

# A local SQLite file (DATABASE_FILE) needs a writable directory; a hosted
# database (TURSO_DATABASE_URL) needs nothing but the network.
RUN mkdir -p data && chmod +x scripts/docker-entrypoint.sh && chown node:node data
USER node

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["./scripts/docker-entrypoint.sh"]
