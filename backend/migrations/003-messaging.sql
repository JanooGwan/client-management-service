-- Provisioned by the operator after verifying ownership and provider registration.
CREATE TABLE messaging_senders (
  account_id uuid PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
  number text NOT NULL UNIQUE CHECK (number ~ '^010[0-9]{8}$'),
  brand text CHECK (brand = btrim(brand) AND length(brand) BETWEEN 1 AND 16 AND brand !~ '[[:cntrl:]]'),
  opt_out_number text CHECK (opt_out_number = '0805004233')
);

CREATE TABLE message_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  request_id uuid NOT NULL,
  payload_hash text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('notice', 'promotion')),
  product text,
  source text NOT NULL CHECK (source IN ('manual', 'monthly')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, request_id)
);
CREATE INDEX campaigns_by_account ON message_campaigns(account_id, created_at DESC, id);

-- Discard the actual phone numbers and body once dispatch finishes.
CREATE TABLE message_attempts (
  campaign_id uuid NOT NULL REFERENCES message_campaigns ON DELETE CASCADE,
  ordinal integer NOT NULL,
  outcome text NOT NULL DEFAULT 'uncertain' CHECK (outcome IN ('accepted', 'failed', 'uncertain', 'skipped')),
  provider_id text,
  PRIMARY KEY (campaign_id, ordinal)
);
