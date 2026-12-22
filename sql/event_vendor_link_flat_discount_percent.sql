-- Partner-link discount: allow percent in addition to flat per booking / per seat.
ALTER TABLE events
  MODIFY COLUMN vendor_link_flat_discount_type ENUM('per_booking','per_seat','percent') NOT NULL DEFAULT 'per_booking';
