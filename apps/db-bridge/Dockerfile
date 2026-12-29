FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS workspace-manifests
WORKDIR /src
COPY packages/ packages/
COPY apps/ apps/
RUN mkdir /manifests && cp --parents packages/*/package.json /manifests/ && \
    cp --parents apps/*/package.json apps/flows/api/package.json apps/flows/app/package.json apps/flows/packages/*/package.json /manifests/

FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS dependencies
WORKDIR /srv
COPY --from=oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 /usr/local/bin/bun /usr/local/bin/bun
COPY package.json bun.lock bunfig.toml ./
COPY patches/ patches/
COPY --from=workspace-manifests /manifests/apps/ apps/
COPY --from=workspace-manifests /manifests/packages/ packages/

FROM dependencies AS build
RUN --mount=type=cache,id=savia-bun,target=/root/.bun/install/cache bun install --filter @savia/db-bridge --frozen-lockfile
COPY apps/db-bridge/src ./apps/db-bridge/src
COPY apps/db-bridge/tsconfig.json ./apps/db-bridge/tsconfig.json
COPY packages/studio-shared/src ./packages/studio-shared/src
RUN bun run --cwd apps/db-bridge build

FROM dependencies AS production
RUN --mount=type=cache,id=savia-bun,target=/root/.bun/install/cache bun install --production --filter @savia/db-bridge --frozen-lockfile

FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9
WORKDIR /srv/apps/db-bridge
ENV NODE_ENV=production
ENV DB_BRIDGE_HOST=0.0.0.0
COPY --from=build /srv/apps/db-bridge/dist ./dist
COPY --from=build /srv/apps/db-bridge/package.json ./
COPY --from=production /srv/apps/db-bridge/node_modules ./node_modules
COPY --from=production /srv/node_modules /srv/node_modules
EXPOSE 8791
CMD ["node", "dist/index.js"]
