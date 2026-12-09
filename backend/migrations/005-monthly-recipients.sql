-- Only accepted monthly submissions retain customer IDs. Older attempts have no recipient snapshot.
ALTER TABLE message_attempts ADD COLUMN recipient_ids uuid[];
