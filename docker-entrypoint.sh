#!/bin/sh
# Seeds a fresh database (SEED_ON_START in .env.example: planner by
# default, true for demo data) and brings an existing one's schema up to
# date. scripts/seed.ts never adds data to a database that already has
# some (unless told --reset), so this is safe on every start: it only
# creates anything the first time a fresh DATA_DIR boots.
set -e

# What the app writes in DATA_DIR (the database, the daily copies, the voorkeuren backups) is for its
# own account only: with the default umask every account on the server could read those files (2.25.2).
# Set before su-exec below, which keeps it for the app.
umask 077

# The image starts this container as root (no USER in the Dockerfile)
# specifically so this can happen first: DATA_DIR is a bind mount (see
# docker-compose.yml), and unlike a Docker-managed named volume, Docker
# does not chown a freshly-created bind-mount host directory to match the
# image's user - a brand new DATA_DIR shows up here owned by root, which
# the app (running as the unprivileged `node` user below) couldn't write
# rooster.db or the preferences CSV backups into. Fixed once per boot,
# then everything else - including the rest of this script - runs as
# `node` via su-exec, never as root.
if [ "$(id -u)" = "0" ]; then
  mkdir -p /data
  # -h: a link the app user left in /data is re-owned itself, not what it points at.
  chown -R -h node:node /data
  # Nobody but the app (and root) gets into the folder, files from before 2.25.2 included.
  chmod 700 /data
  exec su-exec node "$0" "$@"
fi

if [ "$SEED_ON_START" = "planner" ]; then
  # A clean production start: only the planner account, pool, shift types
  # and notice wording, no demo participants or period. Also brings an
  # existing database's schema up to date, like the seed below.
  echo "SEED_ON_START=planner - creating the planner account if needed..."
  npx tsx scripts/seed.ts --alleen-planner || echo "Seed step failed - continuing startup."
elif [ "$SEED_ON_START" = "true" ]; then
  echo "SEED_ON_START=true - running database seed..."
  npm run seed || echo "Seed step exited non-zero (likely: already seeded) - continuing startup."
elif [ -f /data/rooster.db ]; then
  # The seed above is also what adds new tables and columns to an existing
  # database after an update (docker compose pull). Without it, do only
  # that part - no data is added.
  echo "SEED_ON_START is off - bringing the database schema up to date..."
  npx tsx scripts/seed.ts --schema-only || echo "Schema update failed - continuing startup."
fi

# Optional: claim the first account's password from .env instead of the
# interactive /planner/login first-run form - see SEED_PLANNER_PASSWORD in
# .env.example. Idempotent (only ever touches an account with no password
# yet), so safe to leave set across restarts.
if [ -n "$SEED_PLANNER_PASSWORD" ]; then
  # Password comes from the SEED_PLANNER_PASSWORD env var already in this
  # process's environment, not a CLI argument - an argument would be
  # visible to any other process on the host via `ps aux` for as long as
  # this command runs.
  npx tsx scripts/claim-password.ts admin || echo "admin password claim failed - continuing startup."
fi

# Next itself, not `npm start`: npm stays in between as a parent that does not pass SIGTERM on, so
# `docker stop` ended npm and left the server to be killed without finishing its requests.
exec node_modules/.bin/next start
