CREATE TABLE monthly_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name text NOT NULL,
  day smallint NOT NULL CHECK (day BETWEEN 1 AND 31),
  send_time time(0) NOT NULL,
  mode text NOT NULL CHECK (mode IN ('reminder','automatic')),
  purpose text NOT NULL CHECK (purpose IN ('notice','promotion')),
  product text,
  created_at timestamptz NOT NULL DEFAULT now(),
  dismissed_month text,
  enabled boolean NOT NULL DEFAULT true,
  UNIQUE (account_id,id)
);

CREATE TABLE monthly_occurrences (
  account_id uuid NOT NULL,
  schedule_id uuid NOT NULL,
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  body text NOT NULL,
  approved_at timestamptz NOT NULL,
  request_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','processing','held','review','dispatched')),
  attempted_at timestamptz,
  batch_id uuid REFERENCES message_campaigns ON DELETE CASCADE,
  hold_reason text,
  PRIMARY KEY (account_id,schedule_id,month),
  FOREIGN KEY (account_id,schedule_id) REFERENCES monthly_schedules(account_id,id) ON DELETE CASCADE
);
CREATE INDEX monthly_due_occurrences ON monthly_occurrences(month)
  WHERE status IN ('approved','processing');
