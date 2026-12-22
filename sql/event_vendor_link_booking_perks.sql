-- Partner-link booking perks (vendor shares only).
-- 1) Optionally waive service + platform fees for attributed vendor-link bookings.
-- 2) Optional flat USD discount for those bookings only.
-- Discount mode (per booking vs per seat) is added in event_vendor_link_flat_discount_type.sql.
ALTER TABLE events
  ADD COLUMN vendor_link_waive_fees TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN vendor_link_flat_discount DECIMAL(10,2) NOT NULL DEFAULT 0.00;
