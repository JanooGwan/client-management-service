-- Only the fact that a notification was read is stored, never a copy of its content.
CREATE TABLE notification_reads (
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  key text NOT NULL,
  event_id uuid REFERENCES events ON DELETE CASCADE,
  contract_id uuid REFERENCES customer_contracts ON DELETE CASCADE,
  schedule_id uuid REFERENCES monthly_schedules ON DELETE CASCADE,
  PRIMARY KEY (account_id, key),
  CHECK (num_nonnulls(event_id,contract_id,schedule_id)=1)
);
CREATE INDEX event_reads ON notification_reads(event_id) WHERE event_id IS NOT NULL;
CREATE INDEX contract_reads ON notification_reads(contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX schedule_reads ON notification_reads(schedule_id) WHERE schedule_id IS NOT NULL;
