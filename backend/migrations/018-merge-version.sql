-- Rotate only on a merge. A cached pre-merge form has no token and cannot overwrite the survivor.
ALTER TABLE customers ADD COLUMN merge_version uuid;
