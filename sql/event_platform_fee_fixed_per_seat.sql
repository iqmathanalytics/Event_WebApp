-- Allow organizers to charge a fixed platform fee per seat (ticket quantity).
-- Existing values: percent | fixed. New value: fixed_per_seat.
ALTER TABLE events
  MODIFY COLUMN platform_fee_type ENUM('percent','fixed','fixed_per_seat') NOT NULL DEFAULT 'percent';
