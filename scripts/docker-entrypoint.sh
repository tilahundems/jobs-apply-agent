#!/bin/sh
# Container entrypoint: bring the database up to date, then run the API, which
# also serves the built web app. Migrations are idempotent, so every start is
# safe, and a fresh Turso database is usable without a manual step.
set -e

node libs/db/dist/migrate.js

# Roles and permissions are not part of the schema: without them every account
# is stuck on "Access pending". This also makes the first account an admin.
node apps/api/dist/bootstrap.js

exec node apps/api/dist/main.js
