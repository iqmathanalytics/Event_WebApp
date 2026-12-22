-- Number of tickets a guest wants when joining the pre-sale list (1–10).
ALTER TABLE event_presale_entries
  ADD COLUMN tickets_needed TINYINT UNSIGNED NOT NULL DEFAULT 1
  AFTER ticket_level_name;
