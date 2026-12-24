# Include every first-party workspace required by the selected release catalog.
# Changes to implementation files do not invalidate the frozen install layer.
FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS workspace-manifests
WORKDIR /src
COPY packages/ packages/
COPY apps/ apps/
RUN mkdir /manifests && cp --parents packages/*/package.json /manifests/ && \
    cp --parents apps/*/package.json apps/flows/api/package.json apps/flows/app/package.json apps/flows/packages/*/package.json /manifests/

FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS build
WORKDIR /srv
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
COPY --from=workspace-manifests /manifests/apps/ apps/
COPY --from=workspace-manifests /manifests/packages/ packages/
RUN --mount=type=cache,id=savia-pnpm,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY . .
# A private release may be extracted with umask 077. Keep code owned by root
# and make it readable to the unprivileged runtime inside the image only.
RUN mkdir -p solutions && chmod a+r package.json pnpm-workspace.yaml && \
    find apps packages solutions -name node_modules -prune -o \
    \( -type d -o -type f \) -exec chmod a+rX {} +
# Only runtime manifests from the optional solution checkout belong in the image.
RUN mkdir -p /runtime/solutions && for file in solutions/*/manifest.json; do \
    if [ -f "$file" ]; then cp --parents "$file" /runtime/; fi; \
    done
RUN pnpm --filter @savia/admin run build:assets
RUN node scripts/prepare-office-runtime.mjs
RUN mkdir -p apps/admin/dist/office/runtime && cp -R .cache/office-runtime/. apps/admin/dist/office/runtime/
RUN --mount=type=cache,id=savia-pnpm,target=/root/.local/share/pnpm/store CI=true pnpm install --prod --offline --frozen-lockfile

FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9
WORKDIR /srv
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
ENV SAVIA_DATA_DIR=/data SAVIA_ADMIN_DIR=/srv/apps/admin/dist
COPY --from=build /srv/package.json /srv/pnpm-workspace.yaml ./
COPY --from=build /srv/node_modules ./node_modules
COPY --from=build /srv/apps ./apps
COPY --from=build /srv/packages ./packages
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
