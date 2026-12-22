-- Repair partial seats.io booking migration.
-- A combined ALTER can be skipped when selected_seats_json already exists,
-- which leaves seatsio_hold_token missing and breaks booking inserts.
ALTER TABLE event_bookings
  ADD COLUMN seatsio_hold_token VARCHAR(128) NULL;
