-- Organizer-generated door staff check-in links (activate / revoke).
-- Co-workers open the link to scan tickets for that event only — no organizer login required.

CREATE TABLE IF NOT EXISTS event_check_in_links (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  event_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  label VARCHAR(120) NOT NULL DEFAULT '',
  token CHAR(64) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  revoked_at TIMESTAMP NULL DEFAULT NULL,
  deleted_at TIMESTAMP NULL DEFAULT NULL,
  last_used_at TIMESTAMP NULL DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_event_check_in_links_token (token),
  KEY idx_event_check_in_links_event (event_id, is_active, revoked_at),
  KEY idx_event_check_in_links_event_deleted (event_id, deleted_at),
  KEY idx_event_check_in_links_owner (owner_user_id),
  CONSTRAINT fk_event_check_in_links_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE,
  CONSTRAINT fk_event_check_in_links_owner FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
