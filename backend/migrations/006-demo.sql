ALTER TABLE accounts
  ADD COLUMN demo_owner uuid UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  ADD CONSTRAINT separate_demo CHECK (demo_owner IS NULL OR demo_owner <> id);
