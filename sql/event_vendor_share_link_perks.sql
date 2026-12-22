-- Per-partner (share) booking perks for vendor links.
-- Discount types: flat or percent, each scoped per booking or per seat.
ALTER TABLE event_vendor_shares
  ADD COLUMN link_waive_fees TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN link_discount_value DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN link_discount_type ENUM(
    'flat_per_booking',
    'flat_per_seat',
    'percent_per_booking',
    'percent_per_seat'
  ) NOT NULL DEFAULT 'flat_per_booking';

-- Seed only shares that still have the unused defaults.
-- Re-running migrations must not overwrite partner-specific discounts.
UPDATE event_vendor_shares s
INNER JOIN events e ON e.id = s.event_id
SET
  s.link_waive_fees = IFNULL(e.vendor_link_waive_fees, 0),
  s.link_discount_value = IFNULL(e.vendor_link_flat_discount, 0),
  s.link_discount_type = CASE
    WHEN LOWER(IFNULL(e.vendor_link_flat_discount_type, '')) = 'per_seat' THEN 'flat_per_seat'
    WHEN LOWER(IFNULL(e.vendor_link_flat_discount_type, '')) = 'percent' THEN 'percent_per_booking'
    WHEN LOWER(IFNULL(e.vendor_link_flat_discount_type, '')) IN ('percent_per_seat', 'percent_per_booking', 'flat_per_seat', 'flat_per_booking')
      THEN LOWER(e.vendor_link_flat_discount_type)
    ELSE 'flat_per_booking'
  END
WHERE IFNULL(s.link_discount_value, 0) = 0
  AND IFNULL(s.link_waive_fees, 0) = 0
  AND IFNULL(s.link_discount_type, 'flat_per_booking') = 'flat_per_booking';
