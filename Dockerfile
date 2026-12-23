# Two stages: the first builds, the second only runs. The test tools stay
# behind in the first; the image that runs has none of them. The native
# modules (better-sqlite3, bcrypt) come ready-made for Alpine in their npm
# package, so no compiler is needed. images.yml starts the image before it
# pushes it, so a module that does not load stops the build there.
#
# Node 26 (2.28.0): security updates until April 2029. The same major
# version the tests run on (images.yml, test-app).

# ---- build ----
FROM node:26-alpine AS build

WORKDIR /app

# Next.js otherwise sends anonymous usage data to Vercel while building.
ENV NEXT_TELEMETRY_DISABLED=1

# Copy package files (.npmrc: the lockfile was resolved with
# legacy-peer-deps, and `npm ci` has to use the same setting).
# --ignore-scripts: npm otherwise compiles better-sqlite3 although its
# package holds the module for Alpine, and there is no compiler here.
COPY package*.json .npmrc ./
RUN npm ci --ignore-scripts

COPY . .

# The sub-folder the app runs under, e.g. /achterwacht (lib/basePath.ts).
# Empty: the root of its address. Fixed at build time - Next.js writes it
# into the pages.
ARG BASE_PATH=""
ENV NEXT_PUBLIC_BASE_PATH=$BASE_PATH

RUN npm run build

# Only what runs is kept: the test tools (vitest, playwright, eslint, ...)
# have no business in a running installation. tsx stays - it is a
# dependency, and docker-entrypoint.sh runs scripts/seed.ts with it. The
# build's own cache goes too.
RUN npm prune --omit=dev --ignore-scripts \
  && rm -rf .next/cache \
  && chmod +x docker-entrypoint.sh

# ---- run ----
FROM node:26-alpine

WORKDIR /app

# su-exec: docker-entrypoint.sh drops from root to the unprivileged `node`
# user with it after fixing DATA_DIR's ownership (see the USER note below).
RUN apk add --no-cache su-exec

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1

ARG BASE_PATH=""
# Kept for the healthcheck below (the pages have it built in already).
ENV NEXT_PUBLIC_BASE_PATH=$BASE_PATH

# Owned by root, so the app - running as `node` - cannot change its own
# code. Only two places are writable: /data (the bind mount, fixed at
# runtime by the entrypoint) and Next.js's own cache.
COPY --from=build /app /app
# What the IT department needs to install without GitHub: the compose file
# (the Caddyfile is in it) and docs/installatie-it.md, the very ones of this version
# (extract: docs/installatie-it.md).
COPY docker-compose.yml docs/installatie-it.md /app/installatie/
RUN mkdir -p /data /app/.next/cache && chown node:node /app/.next/cache

EXPOSE 3000

# Health check endpoint. Uses 127.0.0.1, not localhost: Node 18+ resolves
# "localhost" to ::1 first on Alpine/musl, and next start only binds the
# IPv4 wildcard - the healthcheck would hang against the unreachable IPv6
# loopback until it times out, reporting the container unhealthy even
# though the server is up and answering on IPv4.
#
# It exits as soon as the status is in. Waiting for the process to end on
# its own did not work: the response was never read, so Node held the
# connection open until the server's keep-alive timeout, about 6 seconds -
# past the 5-second timeout, so every check failed and the container was
# always "unhealthy" while the app ran fine.
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=20s \
  CMD node -e "require('http').get('http://127.0.0.1:3000' + (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

# No USER here (deliberately) - the container starts as root so
# docker-entrypoint.sh can chown DATA_DIR's bind mount before dropping to
# the unprivileged `node` user via su-exec for everything the app itself
# does. A Docker-managed named volume gets its ownership from the image
# automatically on first use; a bind-mounted host directory (what this
# compose file uses, so the data is a plain folder a NAS's file manager
# can browse) does not - Docker just creates it as root:root if it doesn't
# already exist, which `node` (uid 1000) can't write into.

# Runs the optional seed (SEED_ON_START) before starting Next.js.
ENTRYPOINT ["./docker-entrypoint.sh"]
