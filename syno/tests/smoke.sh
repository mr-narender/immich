#!/bin/bash
# smoke.sh <spk> — boot the server a built SPK ships and generate thumbnails with it.
# Debian 12 has the glibc of DSM 7.2 and, in the slim image, none of the libraries the
# SPK must bring. PostgreSQL and Redis are stock images: the bundled ones need DSM.
set -euo pipefail

SPK="${1:?usage: smoke.sh <spk>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT=/var/packages/immich/target
NET=immich-smoke
LIBS="$ROOT/node/lib:$ROOT/postgres/lib" # what start-stop-status exports
W="$(mktemp -d)"

cleanup() {
  status=$?
  [ "$status" = 0 ] || docker logs --tail 200 smoke-immich || true
  docker rm -fv smoke-immich smoke-pg smoke-redis >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -rf "$W"
  exit "$status"
}
trap cleanup EXIT

tar xOf "$SPK" package.tgz | tar xz -C "$W"

docker network create "$NET" >/dev/null
docker run -d --name smoke-pg --network "$NET" \
  -e POSTGRES_USER=immich -e POSTGRES_PASSWORD=immich -e POSTGRES_DB=immich \
  pgvector/pgvector:0.8.0-pg14 >/dev/null
docker run -d --name smoke-redis --network "$NET" redis:7.2-alpine >/dev/null
until docker exec smoke-pg pg_isready -h 127.0.0.1 -U immich >/dev/null 2>&1; do sleep 1; done

# DSM has perl, which exiftool needs.
docker run -d --name smoke-immich --network "$NET" \
  -v "$W:$ROOT:ro" -v "$HERE/smoke.mjs:/smoke.mjs:ro" -v /data \
  -e DB_HOSTNAME=smoke-pg -e DB_PORT=5432 -e REDIS_HOSTNAME=smoke-redis \
  -e UPLOAD_LOCATION=/data \
  debian:bookworm-slim sh -c "apt-get update -qq && apt-get install -yqq perl >/dev/null &&
    export LD_LIBRARY_PATH=$LIBS && exec $ROOT/bin/immich-server" >/dev/null

docker exec -e LD_LIBRARY_PATH="$LIBS" smoke-immich "$ROOT/node/bin/node" /smoke.mjs
