#!/usr/bin/env bash
set -euo pipefail
umask 077
db=${MEETLY_DB_CONTAINER:-meetly-prod-db-1}
dir=${MEETLY_BACKUP_DIR:-/var/backups/meetly}
pub=${MEETLY_BACKUP_PUBLIC_KEY:-/etc/meetly/backup.pub}
[[ "$db" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]+$ && "$dir" == /* && ! -L "$dir" ]]
recipient=$(cat "$pub")
[[ "$recipient" =~ ^age1[a-z0-9]+$ ]] || { echo "Expected one age public recipient" >&2; exit 1; }
mkdir -p "$dir"
[[ $(stat -c %u:%a "$dir") == "$(id -u):700" ]]
exec 9>"$dir/.lock"
flock -n 9
# A successful dump of the wrong database must not advance the retention window.
docker exec "$db" sh -ec '
  exec psql -Xw -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:?}" \
    -c "SELECT 1 FROM public.schema_migrations, public.customers, public.sessions, public.monthly_schedules LIMIT 0"
' >/dev/null 2>&1 || { echo 'Backup database check failed' >&2; exit 1; }
tmp=$(mktemp "$dir/.partial.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
docker exec "$db" sh -ec '
  exec pg_dump -w -Fc -Z 3 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:?}" \
    --exclude-table-data=public.sessions --exclude-table-data=public.remembered_logins --exclude-table-data=public.email_codes \
    --exclude-table-data=public.push_devices --exclude-table-data=public.push_deliveries --no-privileges
' 2>/dev/null | age -r "$recipient" > "$tmp" || {
  echo "Database dump or encryption failed" >&2
  exit 1
}
[[ -s "$tmp" ]]
# Link only a complete file. Never overwrite another backup.
ln "$tmp" "$dir/meetly-$(date -u +%Y%m%dT%H%M%S%NZ).dump.age"
find "$dir" -maxdepth 1 -regextype posix-extended -type f \
  -regex '.*/meetly-[0-9]{8}T[0-9]{15}Z\.dump\.age' -mmin +20160 -delete
echo "Encrypted database backup complete"
