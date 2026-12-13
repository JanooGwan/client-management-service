#!/usr/bin/env bash
# Only use an isolated, disposable test database created by this script.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
tmp=$(mktemp -d)
db=$(docker run --rm -d --network none -e POSTGRES_DB=fixture -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine -c listen_addresses=)
trap 'docker rm -fv "$db" >/dev/null; rm -rf -- "$tmp"' EXIT
for _ in {1..60}; do
  if docker exec "$db" sh -c 'test "$(cat /proc/1/comm)" = postgres && pg_isready -q -U postgres -d fixture'; then break; fi
  sleep 1
done
sql() { docker exec -i "$db" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d fixture; }
sql <<< 'CREATE TABLE schema_migrations(version int PRIMARY KEY)'
for file in ../../backend/migrations/*.sql; do
  sql < "$file"
  version=$(basename "$file")
  sql <<< "INSERT INTO schema_migrations VALUES (${version%%-*})"
done
sql <<'SQL'
INSERT INTO accounts(email,password_hash) VALUES ('backup-test@example.invalid','synthetic');
INSERT INTO remembered_logins(account_id,secret_hash) SELECT id,'synthetic' FROM accounts;
INSERT INTO sessions(token_hash,account_id,expires_at,login_id)
  SELECT 'fixture',account_id,now()+interval '1 hour',id FROM remembered_logins;
INSERT INTO email_codes(account_id,purpose,code_hash) SELECT id,'verify','synthetic' FROM accounts;
INSERT INTO push_devices(session_hash,token_hash,encrypted_token) VALUES ('fixture','synthetic','synthetic');
INSERT INTO message_templates(account_id,purpose,name,body) SELECT id,'notice','가상 안내','{고객명}님' FROM accounts;
INSERT INTO customers(account_id,name) SELECT id,'가상 복원' FROM accounts;
INSERT INTO notes(account_id,customer_id,body,consulted_at) SELECT account_id,id,'합성 메모',now() FROM customers;
INSERT INTO customer_contracts(account_id,customer_id,product) SELECT account_id,id,'가상 계약' FROM customers;
SQL
age-keygen -o "$tmp/identity" 2>/dev/null
age-keygen -y "$tmp/identity" > "$tmp/pub"
export MEETLY_BACKUP_DIR="$tmp" MEETLY_DB_CONTAINER="$db" MEETLY_BACKUP_PUBLIC_KEY="$tmp/pub"
old="$tmp/meetly-20000101T000000000000000Z.dump.age"
touch -d '15 days ago' "$old" "$tmp/unrelated"
if MEETLY_DB_CONTAINER=missing-"$db" bash backup.sh 2>/dev/null; then exit 1; fi
[[ -f "$old" ]]
bash backup.sh
[[ ! -f "$old" && -f "$tmp/unrelated" ]]
files=("$tmp"/*.dump.age)
[[ ${#files[@]} == 1 && $(stat -c %a "${files[0]}") == 600 ]]
MEETLY_VERIFY_FIXTURE=synthetic bash restore-check.sh "${files[0]}" "$tmp/identity"
head -c -5 "${files[0]}" > "$tmp/bad"
if bash restore-check.sh "$tmp/bad" "$tmp/identity" 2>/dev/null; then exit 1; fi
echo "Corrupt archive rejected. Retention and fixture checks passed."
