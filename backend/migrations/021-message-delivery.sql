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

INSERT INTO blocked_numbers(account_id, number)
  SELECT DISTINCT account_id, normalize_kr_mobile(phone) FROM customers
  WHERE marketing_consent='opted_out' AND normalize_kr_mobile(phone) IS NOT NULL;

CREATE FUNCTION remember_refusal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_number text;
  new_number text;
  refused text[] := '{}';
BEGIN
  IF TG_OP <> 'INSERT' THEN old_number := normalize_kr_mobile(OLD.phone); END IF;
  IF TG_OP <> 'DELETE' THEN new_number := normalize_kr_mobile(NEW.phone); END IF;

  IF TG_OP <> 'INSERT' THEN
    IF OLD.marketing_consent='opted_out' AND old_number IS DISTINCT FROM new_number THEN
      refused := refused || old_number;
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.marketing_consent='opted_out' THEN
      refused := refused || new_number;
    ELSIF NEW.marketing_consent='consented' THEN
      -- Only a consent confirmed after the refusal lifts it. Merging may copy an older one.
      DELETE FROM blocked_numbers WHERE account_id=NEW.account_id AND number=new_number
        AND created_at < NEW.marketing_consent_confirmed_at;
    END IF;
  END IF;

  -- The account row is already gone when its customers are deleted with it.
  INSERT INTO blocked_numbers(account_id, number)
    SELECT a.id, n FROM unnest(refused) n, accounts a
    WHERE n IS NOT NULL AND a.id = CASE WHEN TG_OP='DELETE' THEN OLD.account_id ELSE NEW.account_id END
    ON CONFLICT (account_id, number) DO UPDATE SET created_at=excluded.created_at;
  RETURN NULL;
END;
$$;

CREATE TRIGGER customer_refusal
  AFTER INSERT OR DELETE OR UPDATE OF phone, marketing_consent, marketing_consent_method, marketing_consent_confirmed_at ON customers
  FOR EACH ROW EXECUTE FUNCTION remember_refusal();
