CREATE TABLE labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('group','tag')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  UNIQUE (account_id,id)
);
CREATE UNIQUE INDEX label_names ON labels(account_id,kind,lower(name));
CREATE TABLE customer_labels (
  account_id uuid NOT NULL,
  label_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  PRIMARY KEY (account_id,label_id,customer_id),
  FOREIGN KEY (account_id,label_id) REFERENCES labels(account_id,id) ON DELETE CASCADE,
  FOREIGN KEY (account_id,customer_id) REFERENCES customers(account_id,id) ON DELETE CASCADE
);
CREATE INDEX customer_labels_by_customer ON customer_labels(account_id,customer_id);
