-- Number of tickets a guest wants when joining the sold-out waitlist (1–10).
ALTER TABLE event_waitlist_entries
  ADD COLUMN tickets_needed TINYINT UNSIGNED NOT NULL DEFAULT 1
  AFTER ticket_level_name;
