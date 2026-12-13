CREATE TABLE message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('notice','promotion')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 50),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id,purpose,name)
);
