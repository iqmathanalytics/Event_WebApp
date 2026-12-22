-- Pre-sale listings: optional date, multi-city interest form, and saved entries.
ALTER TABLE events
  MODIFY COLUMN event_date DATE NULL;

ALTER TABLE events
  ADD COLUMN pre_sale TINYINT(1) NOT NULL DEFAULT 0
  AFTER sold_out;

ALTER TABLE events
  ADD COLUMN pre_sale_city_ids JSON NULL
  AFTER pre_sale;

CREATE TABLE IF NOT EXISTS event_presale_entries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  event_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL,
  city_id BIGINT UNSIGNED NOT NULL,
  city_name VARCHAR(120) NOT NULL,
  ticket_level_id VARCHAR(80) NOT NULL,
  ticket_level_name VARCHAR(120) NOT NULL,
  email_sent TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_event_presale_event_email (event_id, email),
  KEY idx_event_presale_event_created (event_id, created_at),
  CONSTRAINT fk_event_presale_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
