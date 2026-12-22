-- Manual sold-out flag plus waitlist entries when an organizer marks the event sold out.
ALTER TABLE events
  ADD COLUMN sold_out TINYINT(1) NOT NULL DEFAULT 0
  AFTER accept_bookings;

CREATE TABLE IF NOT EXISTS event_waitlist_entries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  event_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL,
  ticket_level_id VARCHAR(80) NOT NULL,
  ticket_level_name VARCHAR(120) NOT NULL,
  email_sent TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_event_waitlist_event_email (event_id, email),
  KEY idx_event_waitlist_event_created (event_id, created_at),
  CONSTRAINT fk_event_waitlist_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
