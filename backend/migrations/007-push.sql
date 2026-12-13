-- A subscription cannot outlive its login. Accounts are resolved through sessions.
CREATE TABLE push_devices (
  session_hash text PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  encrypted_token bytea NOT NULL
);
CREATE TABLE push_deliveries (
  session_hash text NOT NULL REFERENCES push_devices ON DELETE CASCADE,
  schedule_id uuid NOT NULL REFERENCES monthly_schedules ON DELETE CASCADE,
  month text NOT NULL,
  kind text NOT NULL,
  attempts smallint NOT NULL DEFAULT 1,
  retry_after timestamptz,
  PRIMARY KEY (session_hash, schedule_id, month, kind)
);
