ALTER TABLE customer_contracts ADD COLUMN expires_on date;
CREATE INDEX active_contract_expiries ON customer_contracts(account_id, expires_on)
  WHERE status = 'active' AND expires_on IS NOT NULL;
