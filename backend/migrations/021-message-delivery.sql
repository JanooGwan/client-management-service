-- Keep each unfinished recipient so a restart can continue without sending twice.
-- The number and message are erased as soon as a recipient or campaign is finished.
ALTER TABLE message_campaigns
  ADD COLUMN job jsonb,
  ADD COLUMN lease uuid,
  ADD COLUMN leased_until timestamptz;
CREATE INDEX unfinished_campaigns ON message_campaigns(leased_until) WHERE job IS NOT NULL;

ALTER TABLE message_attempts
  ADD COLUMN number text,
  DROP CONSTRAINT message_attempts_outcome_check,
  ADD CONSTRAINT message_attempts_outcome_check
    CHECK (outcome IN ('pending', 'sending', 'accepted', 'failed', 'uncertain', 'skipped'));

-- A refusal belongs to the phone number, so it outlives the customer record it came from.
CREATE TABLE blocked_numbers (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  number text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, number)
);

-- created_at is when the refusal was confirmed, so a later consent on the same number wins.
INSERT INTO blocked_numbers(account_id, number, created_at)
  SELECT account_id, normalize_kr_mobile(phone), max(marketing_consent_confirmed_at) FROM customers
  WHERE marketing_consent='opted_out' AND normalize_kr_mobile(phone) IS NOT NULL
  GROUP BY 1, 2;
DELETE FROM blocked_numbers b USING customers c
  WHERE c.account_id=b.account_id AND normalize_kr_mobile(c.phone)=b.number
    AND c.marketing_consent='consented' AND c.marketing_consent_confirmed_at > b.created_at;

-- The account row is already gone when its customers are deleted with it.
CREATE FUNCTION block_number(owner uuid, refused text, confirmed timestamptz) RETURNS void LANGUAGE sql AS $$
  INSERT INTO blocked_numbers(account_id, number, created_at)
    SELECT id, refused, confirmed FROM accounts
    WHERE id=owner AND refused IS NOT NULL AND NOT EXISTS (
      SELECT FROM customers WHERE account_id=owner AND normalize_kr_mobile(phone)=refused
        AND marketing_consent='consented' AND marketing_consent_confirmed_at > confirmed)
    ON CONFLICT (account_id, number) DO UPDATE
      SET created_at=greatest(blocked_numbers.created_at, excluded.created_at);
$$;

CREATE FUNCTION remember_refusal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_number text;
  new_number text;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_number := normalize_kr_mobile(OLD.phone); END IF;
  IF TG_OP <> 'DELETE' THEN new_number := normalize_kr_mobile(NEW.phone); END IF;

  IF TG_OP <> 'INSERT' THEN
    IF OLD.marketing_consent='opted_out' AND old_number IS DISTINCT FROM new_number THEN
      PERFORM block_number(OLD.account_id, old_number, OLD.marketing_consent_confirmed_at);
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.marketing_consent='opted_out' THEN
      PERFORM block_number(NEW.account_id, new_number, NEW.marketing_consent_confirmed_at);
    ELSIF NEW.marketing_consent='consented' THEN
      -- Only a consent confirmed after the refusal lifts it. Merging may copy an older one.
      DELETE FROM blocked_numbers WHERE account_id=NEW.account_id AND number=new_number
        AND created_at < NEW.marketing_consent_confirmed_at;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER customer_refusal
  AFTER INSERT OR DELETE OR UPDATE OF phone, marketing_consent, marketing_consent_method, marketing_consent_confirmed_at ON customers
  FOR EACH ROW EXECUTE FUNCTION remember_refusal();
