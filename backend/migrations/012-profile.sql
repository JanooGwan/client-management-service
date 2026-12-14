-- Public identifiers never expose bearer tokens or their hashes.
ALTER TABLE sessions ADD COLUMN public_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  ADD COLUMN device text NOT NULL DEFAULT '기존 로그인';
ALTER TABLE remembered_logins ADD COLUMN device text NOT NULL DEFAULT '기존 로그인';
CREATE INDEX sessions_owner ON sessions(account_id);
