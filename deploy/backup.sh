#!/usr/bin/env bash
# Logical backup of the TRASU database. Requires PostgreSQL 17 client tools
# (pg_dump/pg_restore) on the operator host; the runtime image intentionally
# does not carry a database client of a possibly older major version.
#
# usage: POSTGRES_* set, then: ./deploy/backup.sh <output-directory>
set -euo pipefail

out="${1:-}"
if [ -z "$out" ]; then
  printf 'usage: backup.sh <output-directory>\n' >&2
  exit 2
fi

for required in POSTGRES_HOST POSTGRES_PORT POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD; do
  [ -n "${!required:-}" ] || { printf '%s is required\n' "$required" >&2; exit 2; }
done

command -v pg_dump >/dev/null || { printf 'pg_dump 17 is required\n' >&2; exit 2; }
major="$(pg_dump --version | sed -n 's/.*PostgreSQL) \([0-9][0-9]*\).*/\1/p')"
[ "${major:-0}" -ge 17 ] || { printf 'pg_dump must be 17 or newer (found %s)\n' "${major:-unknown}" >&2; exit 2; }

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$out"
target="$out/trasu-$stamp.dump"
umask 077

export PGPASSWORD="$POSTGRES_PASSWORD"
pg_dump \
  --format=custom \
  --no-owner \
  --no-privileges \
  --host "$POSTGRES_HOST" \
  --port "$POSTGRES_PORT" \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  --file "$target"

pg_restore --list "$target" > "$target.list"
sha256sum "$target" > "$target.sha256"

printf 'backup written: %s\n' "$target"
printf 'objects in archive: %s\n' "$(grep -vc '^;' "$target.list" || true)"
printf 'checksum: %s\n' "$(cut -d' ' -f1 "$target.sha256")"
