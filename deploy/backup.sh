#!/usr/bin/env bash
# Nightly backup of TradeMall's self-hosted Supabase (run as root by
# trademall-backup.timer, or by hand:  sudo trademall-backup).
#
# Makes one folder per run in /var/backups/trademall/<UTC time>/ with:
#   db.dump       full pg_dump (custom format) of the "postgres" database
#   config.tgz    /opt/supabase-trademall/.env, /etc/trademall/*.env and the
#                 compose override: the keys needed to restore with the same
#                 API keys and logins
#   SHA256SUMS
# then checks the dump is readable, uploads the folder to a PRIVATE R2 bucket
# and prunes old copies (7 days on the server, 30 in R2 by default).
#
# Settings: /etc/trademall/backup.env (see backup.env.example).
set -euo pipefail
umask 077

CONF=/etc/trademall/backup.env
[ -r "$CONF" ] || { echo "Missing $CONF (copy deploy/backup.env.example)." >&2; exit 1; }
set -a; . "$CONF"; set +a

STACK="${SUPABASE_DIR:-/opt/supabase-trademall}"
DB_CONTAINER="${DB_CONTAINER:-trademall-db}"
LOCAL_DIR="${BACKUP_DIR:-/var/backups/trademall}"
KEEP_LOCAL_DAYS="${KEEP_LOCAL_DAYS:-7}"
KEEP_REMOTE_DAYS="${KEEP_REMOTE_DAYS:-30}"
BUCKET="${BACKUP_R2_BUCKET:-}"

OUT=""
fail() {
  echo "BACKUP FAILED: $*" >&2
  # Keep what was made for inspection, but never let it pass for a good backup.
  [ -n "$OUT" ] && [ -d "$OUT" ] && mv "$OUT" "$OUT.failed" 2>/dev/null
  exit 1
}

# Never write backups (password hashes, customer data) to the public creatives bucket.
if [ -n "$BUCKET" ] && [ "$BUCKET" = "${R2_PUBLIC_BUCKET:-trademall}" ]; then
  fail "BACKUP_R2_BUCKET must be a private bucket, not the public '$BUCKET' bucket."
fi

PGPW="$(grep -m1 '^POSTGRES_PASSWORD=' "$STACK/.env" | cut -d= -f2-)"
[ -n "$PGPW" ] || fail "POSTGRES_PASSWORD not found in $STACK/.env"
docker inspect -f '{{.State.Health.Status}}' "$DB_CONTAINER" 2>/dev/null | grep -q healthy \
  || fail "$DB_CONTAINER is not running and healthy"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$LOCAL_DIR/$STAMP"
mkdir -p "$OUT"

echo "==> Database dump"
# supabase_admin owns Supabase's own schemas; fall back to postgres if it can't log in.
DUMP_USER=""
for u in supabase_admin postgres; do
  if docker exec -e PGPASSWORD="$PGPW" "$DB_CONTAINER" \
       psql -h 127.0.0.1 -U "$u" -d postgres -tAc "select 1" >/dev/null 2>&1; then
    DUMP_USER="$u"; break
  fi
done
[ -n "$DUMP_USER" ] || fail "could not log in to $DB_CONTAINER as supabase_admin or postgres"
docker exec -e PGPASSWORD="$PGPW" "$DB_CONTAINER" \
  pg_dump -h 127.0.0.1 -U "$DUMP_USER" -d postgres -Fc -Z 6 > "$OUT/db.dump" \
  || fail "pg_dump exited with an error"

echo "==> Checking the dump"
SIZE="$(stat -c %s "$OUT/db.dump")"
[ "$SIZE" -gt 100000 ] || fail "dump is only $SIZE bytes"
LIST="$(docker exec -i "$DB_CONTAINER" pg_restore --list < "$OUT/db.dump")" \
  || fail "pg_restore cannot read the dump"
q() { docker exec -e PGPASSWORD="$PGPW" "$DB_CONTAINER" psql -h 127.0.0.1 -U "$DUMP_USER" -d postgres -tAc "$1"; }
# Names of every table whose data is in the dump, as "schema.table".
# (Here-strings, not "echo | grep -q": with pipefail, grep -q exiting early
# makes echo die of SIGPIPE and the check fail at random.)
IN_DUMP="$(awk '$4=="TABLE" && $5=="DATA" {print $6"."$7}' <<< "$LIST" | sort -u)"
grep -qx "auth.users" <<< "$IN_DUMP" || fail "dump has no data for auth.users"
# Every real table in public (not views) must have its data in the dump.
TABLES="$(q "select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
             where n.nspname='public' and c.relkind in ('r','p') order by 1")"
N_TABLES="$(printf '%s\n' "$TABLES" | grep -c . || true)"
[ "$N_TABLES" -gt 0 ] || fail "the database has no tables in public"
MISSING=""
while read -r t; do
  [ -n "$t" ] || continue
  grep -qx "public.$t" <<< "$IN_DUMP" || MISSING="$MISSING $t"
done <<< "$TABLES"
[ -z "$MISSING" ] || fail "dump has no data for:$MISSING"
USERS="$(q "select count(*) from auth.users")"

echo "==> Settings"
tar -czf "$OUT/config.tgz" --ignore-failed-read \
  "$STACK/.env" "$STACK/docker-compose.override.yml" /etc/trademall/*.env 2>/dev/null || true
( cd "$OUT" && sha256sum db.dump config.tgz > SHA256SUMS )
printf 'time=%s\nusers=%s\npublic_tables=%s\ndump_user=%s\ndump_bytes=%s\n' "$STAMP" "$USERS" "$N_TABLES" "$DUMP_USER" "$SIZE" > "$OUT/INFO"

if [ -n "$BUCKET" ]; then
  echo "==> Upload to R2 bucket $BUCKET"
  command -v rclone >/dev/null || fail "rclone is not installed (apt-get install -y rclone)"
  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
         RCLONE_CONFIG_R2_ACCESS_KEY_ID="${BACKUP_R2_ACCESS_KEY_ID:?}" \
         RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${BACKUP_R2_SECRET_ACCESS_KEY:?}" \
         RCLONE_CONFIG_R2_ENDPOINT="https://${BACKUP_R2_ACCOUNT_ID:?}.r2.cloudflarestorage.com" \
         RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  rclone copy "$OUT" "r2:$BUCKET/$STAMP" --s3-no-check-bucket --checksum \
    || fail "upload to R2 failed (the local copy is kept in $OUT)"
  rclone check "$OUT" "r2:$BUCKET/$STAMP" --one-way >/dev/null 2>&1 \
    || fail "uploaded copy in R2 doesn't match the local one"
  rclone delete "r2:$BUCKET" --min-age "${KEEP_REMOTE_DAYS}d" --rmdirs >/dev/null 2>&1 || true
else
  echo "    BACKUP_R2_BUCKET not set: keeping the backup on this server only."
fi

echo "==> Pruning local copies older than $KEEP_LOCAL_DAYS days"
find "$LOCAL_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_LOCAL_DAYS" -exec rm -rf {} +

echo "Backup $STAMP done: $USERS users, $N_TABLES tables, $(numfmt --to=iec "$SIZE") dump, in $OUT${BUCKET:+ and r2:$BUCKET/$STAMP}."
