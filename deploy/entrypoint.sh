#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf 'TRASU deployment configuration error: %s\n' "$1" >&2
  exit 1
}

# Protected validation stage: the Basic auth gate depends on this file. The
# guard is removed only in the increment that also removes the gate.
[ -f /etc/secrets/g2.htpasswd ] && [ -r /etc/secrets/g2.htpasswd ] ||
  fail 'The G2 preview requires the g2.htpasswd runtime secret file.'
grep -Eq '^[A-Za-z0-9._-]+:\$6\$[A-Za-z0-9./]{1,16}\$[A-Za-z0-9./]{86}$' /etc/secrets/g2.htpasswd &&
  ! grep -Evq '^[A-Za-z0-9._-]+:\$6\$[A-Za-z0-9./]{1,16}\$[A-Za-z0-9./]{86}$' /etc/secrets/g2.htpasswd ||
  fail 'Invalid G2 preview credential file; expected SHA-512 crypt entries.'

[ "${TRASU_RUN_MIGRATIONS_ON_START:-0}" = '0' ] ||
  fail 'Automatic migration is prohibited in the G2 preview.'
[ "${POSTGRES_DB:-}" = 'trasu_g2_validation' ] ||
  fail 'The G2 preview requires its isolated database.'
[ "${POSTGRES_SSL:-}" = 'verify-full' ] ||
  fail 'The G2 preview requires verified database TLS.'

[ "${NODE_ENV:-}" = 'production' ] || fail 'NODE_ENV must be production.'

for required in POSTGRES_HOST POSTGRES_PORT POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD; do
  [ -n "${!required:-}" ] || fail "$required is required."
done

secret="${AUTH_LOOPBACK_PROXY_SECRET:-}"
[ -n "$secret" ] || fail 'AUTH_LOOPBACK_PROXY_SECRET is required behind the TLS terminator.'
case "$secret" in
  *[!A-Za-z0-9_-]*) fail 'AUTH_LOOPBACK_PROXY_SECRET must be base64url (A-Z, a-z, 0-9, _, -).' ;;
esac
[ "${#secret}" -eq 43 ] || fail 'AUTH_LOOPBACK_PROXY_SECRET must be 43 characters.'

[ "${AUTH_ALLOW_LOCAL_HTTP:-false}" = 'false' ] || fail 'AUTH_ALLOW_LOCAL_HTTP is development-only.'

case "${POSTGRES_SSL:-disable}" in
  require|verify-full) ;;
  *) fail 'POSTGRES_SSL must be require or verify-full in production.' ;;
esac

origins="${CORS_ORIGINS:-}"
[ -n "$origins" ] || fail 'CORS_ORIGINS must contain the public HTTPS origin; writes are rejected otherwise.'
case "$origins" in
  *https://*) ;;
  *) fail 'CORS_ORIGINS must use HTTPS in production.' ;;
esac
case "$origins" in
  *http://*) fail 'CORS_ORIGINS must not contain HTTP origins in production.' ;;
esac

public_port="${PORT:-10000}"
api_port="${TRASU_API_PORT:-3000}"
case "$public_port" in ''|*[!0-9]*) fail 'PORT must be numeric.' ;; esac
[ "$public_port" -ge 1024 ] || fail 'PORT must be an unprivileged port.'
case "$api_port" in ''|*[!0-9]*) fail 'TRASU_API_PORT must be numeric.' ;; esac
[ "$api_port" -ge 1024 ] || fail 'TRASU_API_PORT must be an unprivileged port.'
[ "$public_port" -ne "$api_port" ] || fail 'PORT and TRASU_API_PORT must differ.'

# The API never leaves loopback; the platform routes to nginx on $PORT.
export PORT="$api_port"
export TRASU_PUBLIC_PORT="$public_port"
export TRASU_API_PORT="$api_port"

mkdir -p /tmp/nginx/client_body /tmp/nginx/proxy /tmp/nginx/fastcgi /tmp/nginx/uwsgi /tmp/nginx/scgi
umask 077
envsubst '${TRASU_PUBLIC_PORT} ${TRASU_API_PORT} ${AUTH_LOOPBACK_PROXY_SECRET}' \
  < /app/deploy/nginx.conf.template > /tmp/nginx/nginx.conf

node /app/backend/dist/main.js &
api_pid=$!

nginx -c /tmp/nginx/nginx.conf -g 'daemon off;' &
nginx_pid=$!

stop() {
  kill -TERM "$nginx_pid" "$api_pid" 2>/dev/null || true
}
trap stop TERM INT

set +e
wait -n "$api_pid" "$nginx_pid"
status=$?
set -e

stop
wait 2>/dev/null || true
exit "$status"
