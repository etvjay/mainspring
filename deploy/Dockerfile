# syntax=docker/dockerfile:1.7
#
# Mainspring protocol service. Build from the repository root:
#   docker build -f deploy/Dockerfile -t mainspring-api .
#
# Three stages: build (compile shared + backend), package (`pnpm deploy` produces a self-contained
# production tree for the backend alone — workspace deps copied in, dev deps dropped), runtime (non-root,
# no compilers, no sources, no secrets). Every credential arrives at run time as an env var or a mounted
# file; nothing secret is ever baked into a layer.

ARG NODE_VERSION=24.22.0
ARG PNPM_VERSION=12.11.2

FROM node:${NODE_VERSION}-alpine AS base
RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /app
ENV CI=1

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.check.json ./
COPY backend/package.json backend/
# The lockfile carries every workspace importer, so the site's manifest has to exist for a frozen
# install; the filter keeps its Astro toolchain out of this image.
COPY web/package.json web/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @mainspring/backend...
COPY packages/shared packages/shared
COPY backend backend
RUN pnpm --filter @mainspring/shared build \
 && pnpm --filter @mainspring/backend build \
 && test -f backend/dist/index.js && test -f backend/dist/migrate.js
# Self-contained production closure: backend plus @mainspring/shared, no compilers, no test tooling.
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm --filter @mainspring/backend deploy --prod --legacy /out \
 && mkdir -p /out/ops && cp /out/scripts/fund-writer.mjs /out/ops/fund-writer.mjs \
 && rm -rf /out/src /out/test /out/scripts /out/tsconfig.json /out/vitest.config.ts \
 && find /out/dist -name "*.map" -delete \
 && test -f /out/dist/index.js && test -d /out/migrations && test -f /out/ops/fund-writer.mjs && ! ls /out/dist/**/*.map /out/dist/*.map 2>/dev/null

FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    DATA_DIR=/data
RUN apk add --no-cache curl tini
WORKDIR /app
# node:alpine ships an unprivileged `node` user (uid 1000); the service never runs as root.
COPY --from=build --chown=node:node /out /app
COPY --chown=node:node deploy/scripts/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0555 /usr/local/bin/entrypoint.sh && mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 4000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]
