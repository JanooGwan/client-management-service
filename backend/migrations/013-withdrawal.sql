-- Millisecond precision matches the deadline sent back on explicit cancellation.
ALTER TABLE accounts ADD COLUMN withdrawal_until timestamptz(3);
CREATE INDEX accounts_pending_withdrawal ON accounts(withdrawal_until) WHERE withdrawal_until IS NOT NULL;
