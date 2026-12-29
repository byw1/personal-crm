# syntax=docker/dockerfile:1
# One image runs everything: migrate, then serve. The server starts its own
# background process for email sync, backups and nightly jobs; there is no
# Redis and no database server (the data is a SQLite file in /data).
# Published as ghcr.io/byw1/personal-crm by release-image.yml.

#
# The build runs once, on the machine's own processor, and its output (plain
# JavaScript) goes into every platform's image. Building under emulation was
# slow, and QEMU sometimes crashed `next build` with an illegal instruction.

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

# ---- Dependencies for the image's platform (cached on manifest changes) ----
# Also installed on this machine's processor: pnpm under QEMU sometimes hung for
# hours. Nothing here runs the target's binaries, it only downloads them.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml .npmrc tsconfig.base.json ./
COPY packages/brand/package.json ./packages/brand/
COPY packages/db/package.json ./packages/db/
COPY packages/core/package.json ./packages/core/
COPY apps/web/package.json ./apps/web/
ARG TARGETARCH
# Install scripts would fetch this machine's binaries, so they are off and
# better-sqlite3, the only one the app needs, fetches the target's by name.
RUN arch="$TARGETARCH"; [ "$arch" = amd64 ] && arch=x64; \
  pnpm install --frozen-lockfile --ignore-scripts --os linux --cpu "$arch" --libc musl \
  && cd packages/db/node_modules/better-sqlite3 \
  && node ../prebuild-install/bin.js --platform linux --arch "$arch" --libc musl --verbose

# ---- Build, on this machine's platform ----
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && apk add --no-cache python3 make g++
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml .npmrc tsconfig.base.json ./
COPY packages/brand/package.json ./packages/brand/
COPY packages/db/package.json ./packages/db/
COPY packages/core/package.json ./packages/core/
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
# Only the output leaves this stage: node_modules has this platform's binaries.
RUN pnpm build && rm -rf apps/web/.next/cache \
  && find . -name node_modules -type d -prune -exec rm -rf {} +

# ---- Runtime ----
FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3100
# The database and its backups. Mount a volume here.
ENV CRM_DATA_DIR=/data
VOLUME /data
# Release builds stamp the tag's version; see packages/db/src/version.ts.
ARG CRM_VERSION=
ENV CRM_VERSION=$CRM_VERSION
COPY --from=deps /app ./
COPY --from=build /app ./
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1
# Plain node rather than pnpm, so starting never needs the network.
CMD ["sh", "-c", "node packages/db/dist/migrate.js && exec node apps/web/node_modules/next/dist/bin/next start apps/web -p \"$PORT\" -H 0.0.0.0"]
