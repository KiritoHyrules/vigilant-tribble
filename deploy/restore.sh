#!/usr/bin/env bash
# Restore drill: restores a logical backup into an already-created empty target
# database and reports the restored table count. Requires PostgreSQL 17 client
# tools. Never point this at the production database without an explicit
# rollback plan; the scratch confirmation guard exists for that reason.
#
# usage: TRASU_RESTORE_CONFIRM=restore-into-scratch ./deploy/restore.sh <dump> <target-db>
set -euo pipefail

dump="${1:-}"
target_db="${2:-}"
if [ -z "$dump" ] || [ -z "$target_db" ]; then
  printf 'usage: restore.sh <dump> <target-db>\n' >&2
  exit 2
fi
if [ "${TRASU_RESTORE_CONFIRM:-}" != 'restore-into-scratch' ]; then
  printf 'Set TRASU_RESTORE_CONFIRM=restore-into-scratch to restore into %s.\n' "$target_db" >&2
  exit 2
fi
[ -f "$dump" ] || { printf 'dump not found: %s\n' "$dump" >&2; exit 2; }
[ "$target_db" != "${POSTGRES_DB:-}" ] || { printf 'Restore target must differ from POSTGRES_DB.\n' >&2; exit 2; }

command -v pg_restore >/dev/null || { printf 'pg_restore 17 is required\n' >&2; exit 2; }
major="$(pg_restore --version | sed -n 's/.*PostgreSQL) \([0-9][0-9]*\).*/\1/p')"
[ "${major:-0}" -ge 17 ] || { printf 'pg_restore must be 17 or newer (found %s)\n' "${major:-unknown}" >&2; exit 2; }

for required in POSTGRES_HOST POSTGRES_PORT POSTGRES_USER POSTGRES_PASSWORD; do
  [ -n "${!required:-}" ] || { printf '%s is required\n' "$required" >&2; exit 2; }
done

export PGPASSWORD="$POSTGRES_PASSWORD"
pg_restore \
  --exit-on-error \
  --no-owner \
  --no-privileges \
  --host "$POSTGRES_HOST" \
  --port "$POSTGRES_PORT" \
  --username "$POSTGRES_USER" \
  --dbname "$target_db" \
  "$dump"

tables="$(psql \
  --no-psqlrc --tuples-only --no-align \
  --host "$POSTGRES_HOST" --port "$POSTGRES_PORT" \
  --username "$POSTGRES_USER" --dbname "$target_db" \
  --command "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';")"

printf 'restored into %s: %s public tables\n' "$target_db" "$tables"
[ "$tables" -ge 14 ] || { printf 'Unexpected table count; inspect the restore before trusting it.\n' >&2; exit 1; }
