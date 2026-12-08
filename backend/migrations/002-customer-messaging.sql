ALTER TABLE customers
  ADD COLUMN marketing_consent text NOT NULL DEFAULT 'unknown'
    CHECK (marketing_consent IN ('unknown', 'consented', 'opted_out')),
  ADD COLUMN marketing_consent_method text,
  ADD COLUMN marketing_consent_confirmed_at timestamptz,
  ADD CONSTRAINT marketing_consent_evidence CHECK (
    (marketing_consent = 'unknown' AND marketing_consent_method IS NULL AND marketing_consent_confirmed_at IS NULL)
    OR (marketing_consent <> 'unknown' AND marketing_consent_method IS NOT NULL
        AND length(trim(marketing_consent_method)) BETWEEN 1 AND 120 AND marketing_consent_confirmed_at IS NOT NULL)
  );

CREATE TABLE customer_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  product text NOT NULL CHECK (length(trim(product)) BETWEEN 1 AND 160),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  FOREIGN KEY (account_id, customer_id) REFERENCES customers (account_id, id) ON DELETE CASCADE
);
CREATE INDEX contracts_by_customer ON customer_contracts (account_id, customer_id, product, id);

CREATE FUNCTION normalize_kr_mobile(phone text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE
    WHEN compact ~ '^010[0-9]{8}$' THEN compact
    WHEN compact ~ '^([+]82|0082|82)0?10[0-9]{8}$' THEN '0' || right(compact, 10)
  END
  FROM (SELECT regexp_replace(phone, '[[:space:]().-]', '', 'g') AS compact) AS cleaned
$$;
CREATE INDEX customers_by_mobile ON customers (account_id, normalize_kr_mobile(phone));
