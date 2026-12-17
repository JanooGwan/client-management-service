-- An edit or deletion must name the version it was based on, so it cannot undo a newer change.
-- A new row starts with its own id as the version, so a repeated first save can tell whether it was edited since.
ALTER TABLE notes ADD COLUMN version uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE tasks ADD COLUMN version uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE events ADD COLUMN version uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE customer_contracts ADD COLUMN version uuid NOT NULL DEFAULT gen_random_uuid();

CREATE FUNCTION rotate_record_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.version := gen_random_uuid();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notes_version BEFORE UPDATE ON notes
  FOR EACH ROW EXECUTE FUNCTION rotate_record_version();
CREATE TRIGGER tasks_version BEFORE UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION rotate_record_version();
CREATE TRIGGER events_version BEFORE UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION rotate_record_version();
CREATE TRIGGER contracts_version BEFORE UPDATE ON customer_contracts
  FOR EACH ROW EXECUTE FUNCTION rotate_record_version();
