CREATE TABLE remembered_logins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  secret_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days',
  UNIQUE (account_id, id)
);
CREATE INDEX remembered_expiry ON remembered_logins(expires_at);
ALTER TABLE sessions ADD COLUMN login_id uuid,
  ADD FOREIGN KEY (account_id, login_id) REFERENCES remembered_logins(account_id,id) ON DELETE CASCADE;
CREATE INDEX sessions_login ON sessions(login_id);
