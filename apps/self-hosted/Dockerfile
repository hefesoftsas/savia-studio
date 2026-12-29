# Include every first-party workspace required by the selected release catalog.
# Changes to implementation files do not invalidate the frozen install layer.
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
RUN --mount=type=cache,id=savia-bun,target=/root/.bun/install/cache bun install --frozen-lockfile
COPY . .
# Only runtime manifests from the optional solution checkout belong in the image.
RUN mkdir -p /runtime/solutions && for file in solutions/*/manifest.json; do \
    if [ -f "$file" ]; then cp --parents "$file" /runtime/; fi; \
    done && chmod -R a+rX /runtime/solutions
RUN bun run --cwd apps/admin build:assets
RUN node scripts/prepare-office-runtime.mjs
RUN mkdir -p apps/admin/dist/office/runtime && cp -R .cache/office-runtime/. apps/admin/dist/office/runtime/
# Copy production dependencies from a clean install. Re-installing in the
# build directory would retain packages previously linked for development.
FROM dependencies AS production
RUN --mount=type=cache,id=savia-bun,target=/root/.bun/install/cache bun install --production --frozen-lockfile
COPY apps/ apps/
COPY packages/ packages/
COPY --from=build /srv/apps/admin/dist apps/admin/dist
# Keep extracted source readable by the unprivileged runtime even with umask 077.
RUN chmod a+r package.json bunfig.toml && find apps packages -name node_modules -prune -o \
    \( -type d -o -type f \) -exec chmod a+rX {} +

FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9
WORKDIR /srv
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
ENV SAVIA_DATA_DIR=/data SAVIA_ADMIN_DIR=/srv/apps/admin/dist
COPY --from=production /srv/package.json /srv/bunfig.toml ./
COPY --from=production /srv/node_modules ./node_modules
COPY --from=production /srv/apps ./apps
COPY --from=production /srv/packages ./packages
COPY --from=build /runtime/solutions ./solutions
ARG SAVIA_DOCKER_REVISION
# A provider must serve the tested revision before an update is considered live.
RUN if [ -n "$SAVIA_DOCKER_REVISION" ]; then \
      test "${#SAVIA_DOCKER_REVISION}" -eq 40 && \
      printf '%s\n' "$SAVIA_DOCKER_REVISION" | grep -Eq '^[a-f0-9]{40}$' && \
      printf '%s\n' "$SAVIA_DOCKER_REVISION" > apps/admin/dist/savia-docker-revision.txt; \
    fi
RUN mkdir -p /data && chown node:node /data
USER node
RUN test -r apps/self-hosted/node_modules/tsx/dist/loader.mjs && \
    test -r apps/self-hosted/src/storage-init.ts && \
    test ! -w apps/self-hosted/src/index.ts
EXPOSE 8080
CMD ["node", "--import", "./apps/self-hosted/node_modules/tsx/dist/loader.mjs", "apps/self-hosted/src/index.ts"]
