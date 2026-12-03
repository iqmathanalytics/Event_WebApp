-- Soft-delete revoked door staff links. Rows stay so the per-event link quota is unchanged.
ALTER TABLE event_check_in_links
  ADD COLUMN deleted_at TIMESTAMP NULL DEFAULT NULL AFTER revoked_at;

ALTER TABLE event_check_in_links
  ADD KEY idx_event_check_in_links_event_deleted (event_id, deleted_at);
