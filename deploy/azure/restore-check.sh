#!/usr/bin/env bash
# No existing DB target is accepted. Restore only into this disposable container.
set -euo pipefail
umask 077
[[ $# == 2 && -s "$1" && -s "$2" ]] || { echo "Usage: restore-check.sh DUMP.age IDENTITY" >&2; exit 2; }
db=$(docker run --rm -d --network none --log-driver none \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=restore_check \
  postgres:17-alpine -c listen_addresses= -c log_min_error_statement=panic)
trap 'docker rm -fv "$db" >/dev/null' EXIT
for _ in {1..60}; do
  # During initdb a temporary postmaster also answers pg_isready.
  if docker exec "$db" sh -c 'test "$(cat /proc/1/comm)" = postgres && pg_isready -q -U postgres -d restore_check'; then
    break
  fi
  sleep 1
done
age -d -i "$2" "$1" | docker exec -i "$db" pg_restore -U postgres -d restore_check \
  --single-transaction --exit-on-error --no-owner --no-privileges 2>/dev/null || {
  echo "Backup authentication or restore failed" >&2
  exit 1
}
docker exec -i "$db" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d restore_check <<'SQL'
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.sessions) OR NOT EXISTS (SELECT FROM schema_migrations WHERE version=5) THEN
    RAISE EXCEPTION 'Unexpected sessions or migration state';
  END IF;
  PERFORM 1 FROM accounts,customers,notes,tasks,events,customer_contracts,
    messaging_senders,message_campaigns,message_attempts,monthly_schedules,monthly_occurrences LIMIT 0;
END $$;
SQL
if [[ ${MEETLY_VERIFY_FIXTURE:-} == synthetic ]]; then
  docker exec -i "$db" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d restore_check <<'SQL'
DO $$
BEGIN
  IF EXISTS (SELECT FROM remembered_logins) OR EXISTS (SELECT FROM email_codes)
      OR EXISTS (SELECT FROM push_devices) OR EXISTS (SELECT FROM push_deliveries) THEN
    RAISE EXCEPTION 'Unexpected temporary credentials in backup';
  END IF;
  IF (SELECT count(*) FROM accounts a JOIN customers c ON c.account_id=a.id
      JOIN message_templates m ON m.account_id=a.id AND m.body='{고객명}님'
      JOIN notes n ON (n.account_id,n.customer_id)=(a.id,c.id)
      JOIN customer_contracts k ON (k.account_id,k.customer_id)=(a.id,c.id)
      WHERE a.email='backup-test@example.invalid' AND c.name='가상 복원'
        AND n.body='합성 메모' AND k.product='가상 계약') <> 1 THEN
    RAISE EXCEPTION 'Fixture did not survive restore';
  END IF;
END $$;
SQL
fi
echo "Isolated restore verified. Session rows excluded."
