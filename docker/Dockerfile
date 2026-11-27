# syntax=docker/dockerfile:1.7
#
# One Dockerfile for every GIFTY runtime image. Build a target with, for example:
#   docker build -f docker/Dockerfile --target api    -t gifty/api .
#   docker build -f docker/Dockerfile --target worker -t gifty/worker .
#   docker build -f docker/Dockerfile --target next --build-arg APP=merchant -t gifty/merchant .
#
# The build context is the repository root. Nothing from .env* ever enters an image.

ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate
WORKDIR /repo

FROM base AS build
ARG APP
RUN test -n "$APP" || (echo "build-arg APP is required (api|worker|web|merchant|partner|admin)" && exit 1)
COPY . .
RUN pnpm install --frozen-lockfile --filter "@gifty/${APP}..."
ENV NEXT_OUTPUT=standalone
RUN pnpm --filter "@gifty/${APP}..." run build

# --- API / worker: production dependencies only, compiled output on top ---
FROM build AS prune
ARG APP
RUN pnpm install --frozen-lockfile --prod --filter "@gifty/${APP}..." --config.confirmModulesPurge=false \
    && rm -rf /root/.local/share/pnpm /pnpm/store

FROM ${NODE_IMAGE} AS node-runtime
ENV NODE_ENV=production
RUN apt-get update \
    && apt-get install -y --no-install-recommends tini ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
ENTRYPOINT ["/usr/bin/tini", "--"]

FROM node-runtime AS api
COPY --from=prune --chown=node:node /repo /repo
USER node
WORKDIR /repo/apps/api
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
    CMD curl -fsS http://127.0.0.1:${API_PORT:-4000}/health/live || exit 1
CMD ["node", "dist/main.js"]

FROM node-runtime AS worker
COPY --from=prune --chown=node:node /repo /repo
USER node
WORKDIR /repo/apps/worker
EXPOSE 9101
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
    CMD curl -fsS http://127.0.0.1:${WORKER_METRICS_PORT:-9101}/health/live || exit 1
CMD ["node", "dist/main.js"]

# --- Next.js apps (web, merchant, partner, admin): standalone server output ---
FROM node-runtime AS next
ARG APP
ENV APP=${APP} \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /repo/apps/${APP}/.next/standalone /repo
COPY --from=build --chown=node:node /repo/apps/${APP}/.next/static /repo/apps/${APP}/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
    CMD curl -fsS http://127.0.0.1:${PORT:-3000}/api/health || exit 1
CMD ["sh", "-c", "cd /repo/apps/${APP} && exec node server.js"]
