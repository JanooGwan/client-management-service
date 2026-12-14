ALTER TABLE accounts ADD COLUMN email_verified_at timestamptz;
CREATE TABLE email_codes (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify','reset')),
  code_hash text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id,purpose)
);
CREATE INDEX email_codes_issued ON email_codes(issued_at);
