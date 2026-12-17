-- An edit or deletion must name the version it was based on, so it cannot undo a newer change.
ALTER TABLE notes ADD COLUMN version uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE tasks ADD COLUMN version uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE events ADD COLUMN version uuid NOT NULL DEFAULT gen_random_uuid();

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
