#!/usr/bin/env bash
# Controlled migrations. Run as a one-off task, never concurrently with another
# migration job. Uses the compiled data source inside the runtime image.
set -euo pipefail

action="${1:-run}"
case "$action" in
  run|show|revert) ;;
  *) printf 'usage: migrate.sh [run|show|revert]\n' >&2; exit 2 ;;
esac

cd /app/backend
exec node node_modules/typeorm/cli.js "migration:$action" -d dist/database/data-source.js
