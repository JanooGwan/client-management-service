-- Separate snapshots so a new note does not interrupt a profile or consent edit.
ALTER TABLE customers
  ADD COLUMN profile_version uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN consent_version uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN deletion_version uuid NOT NULL DEFAULT gen_random_uuid();

CREATE FUNCTION rotate_customer_versions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.name, NEW.phone, NEW.email, NEW.merge_version)
     IS DISTINCT FROM (OLD.name, OLD.phone, OLD.email, OLD.merge_version) THEN
    NEW.profile_version := gen_random_uuid();
  END IF;
  IF (NEW.phone, NEW.marketing_consent, NEW.marketing_consent_method,
      NEW.marketing_consent_confirmed_at, NEW.merge_version)
     IS DISTINCT FROM (OLD.phone, OLD.marketing_consent, OLD.marketing_consent_method,
      OLD.marketing_consent_confirmed_at, OLD.merge_version) THEN
    NEW.consent_version := gen_random_uuid();
  END IF;
  IF (NEW.profile_version, NEW.consent_version)
     IS DISTINCT FROM (OLD.profile_version, OLD.consent_version) THEN
    NEW.deletion_version := gen_random_uuid();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER customer_versions BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION rotate_customer_versions();

-- Invalidate the preview in the same transaction, even if the counts stay the same.
CREATE FUNCTION invalidate_deletion_preview() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.customer_id <> NEW.customer_id) THEN
    UPDATE customers SET deletion_version = gen_random_uuid()
      WHERE account_id = OLD.account_id AND id = OLD.customer_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE customers SET deletion_version = gen_random_uuid()
      WHERE account_id = NEW.account_id AND id = NEW.customer_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER notes_preview AFTER INSERT OR UPDATE OR DELETE ON notes
  FOR EACH ROW EXECUTE FUNCTION invalidate_deletion_preview();
CREATE TRIGGER tasks_preview AFTER INSERT OR UPDATE OR DELETE ON tasks
  FOR EACH ROW EXECUTE FUNCTION invalidate_deletion_preview();
CREATE TRIGGER events_preview AFTER INSERT OR UPDATE OR DELETE ON events
  FOR EACH ROW EXECUTE FUNCTION invalidate_deletion_preview();
CREATE TRIGGER contracts_preview AFTER INSERT OR UPDATE OR DELETE ON customer_contracts
  FOR EACH ROW EXECUTE FUNCTION invalidate_deletion_preview();
CREATE TRIGGER labels_preview AFTER INSERT OR UPDATE OR DELETE ON customer_labels
  FOR EACH ROW EXECUTE FUNCTION invalidate_deletion_preview();
