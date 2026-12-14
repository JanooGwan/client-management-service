-- Pending signups have no account yet. Keep their HMACs in the same
-- short-lived table excluded by the existing encrypted backup job.
ALTER TABLE email_codes DROP CONSTRAINT email_codes_pkey,
  DROP CONSTRAINT email_codes_purpose_check;
ALTER TABLE email_codes
  ALTER COLUMN account_id DROP NOT NULL,
  ADD COLUMN signup_hash text UNIQUE,
  ADD UNIQUE (account_id, purpose),
  ADD CHECK (
    (purpose = 'signup' AND signup_hash IS NOT NULL AND account_id IS NULL)
    OR (purpose IN ('verify','reset') AND account_id IS NOT NULL AND signup_hash IS NULL)
  );
