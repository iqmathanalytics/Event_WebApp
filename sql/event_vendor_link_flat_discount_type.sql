-- Partner-link flat discount: per booking vs per seat (percent added later).
ALTER TABLE events
  ADD COLUMN vendor_link_flat_discount_type ENUM('per_booking','per_seat','percent') NOT NULL DEFAULT 'per_booking';
