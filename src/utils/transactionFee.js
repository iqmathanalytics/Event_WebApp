/** Platform service fee rate applied to ticket bookings (after discounts) when enabled. */
const SERVICE_FEE_RATE = 0.04373;
/** @deprecated Use SERVICE_FEE_RATE — kept for older imports. */
const TRANSACTION_FEE_RATE = SERVICE_FEE_RATE;

function toBoolFlag(raw, defaultValue = false) {
  if (raw === undefined || raw === null) {
    return defaultValue;
  }
  if (typeof raw === "boolean") {
    return raw;
  }
  return Number(raw) !== 0 && String(raw) !== "0" && String(raw).toLowerCase() !== "false";
}

/** Service fee type: percent | fixed (legacy shape; service fee uses fixed rate when enabled). */
function normalizeFeeType(raw) {
  return String(raw || "percent").toLowerCase() === "fixed" ? "fixed" : "percent";
}

/** Platform fee type: percent | fixed (per booking) | fixed_per_seat. */
function normalizePlatformFeeType(raw) {
  const type = String(raw || "percent").toLowerCase();
  if (type === "fixed") {
    return "fixed";
  }
  if (type === "fixed_per_seat") {
    return "fixed_per_seat";
  }
  return "percent";
}

/** Fixed-rate service fee (formerly labeled transaction fee). */
function computeServiceFee(amountAfterDiscount) {
  const base = Math.max(0, Number(amountAfterDiscount) || 0);
  if (base <= 0) {
    return 0;
  }
  return Number((base * SERVICE_FEE_RATE).toFixed(2));
}

/** @deprecated Use computeServiceFee */
function computeTransactionFee(amountAfterDiscount) {
  return computeServiceFee(amountAfterDiscount);
}

/**
 * Configurable platform fee.
 * - percent: value% of amount after discount
 * - fixed: flat USD once per booking
 * - fixed_per_seat: flat USD × ticket/seat quantity
 */
function computeConfigurableFee(amountAfterDiscount, { enabled, type, value, ticketCount = 0 }) {
  if (!enabled) {
    return 0;
  }
  const feeValue = Math.max(0, Number(value) || 0);
  if (feeValue <= 0) {
    return 0;
  }
  const feeType = normalizePlatformFeeType(type);
  if (feeType === "fixed") {
    return Number(feeValue.toFixed(2));
  }
  if (feeType === "fixed_per_seat") {
    const seats = Math.max(0, Math.floor(Number(ticketCount) || 0));
    if (seats <= 0) {
      return 0;
    }
    return Number((feeValue * seats).toFixed(2));
  }
  const base = Math.max(0, Number(amountAfterDiscount) || 0);
  if (base <= 0) {
    return 0;
  }
  return Number(((base * feeValue) / 100).toFixed(2));
}

function feeConfigFromEvent(event = {}) {
  return {
    serviceFeeEnabled: toBoolFlag(event.service_fee_enabled, false),
    platformFeeEnabled: toBoolFlag(event.platform_fee_enabled, false),
    platformFeeType: normalizePlatformFeeType(event.platform_fee_type),
    platformFeeValue: Number(event.platform_fee_value) || 0
  };
}

function applyTransactionFee({ subtotalAmount, discountAmount = 0 }) {
  return applyCheckoutFees({ subtotalAmount, discountAmount });
}

function normalizeVendorLinkFlatDiscountType(raw) {
  const type = String(raw || "flat_per_booking").toLowerCase();
  if (type === "flat_per_seat" || type === "per_seat") {
    return "flat_per_seat";
  }
  // Single percent option; legacy percent_per_seat maps here.
  if (
    type === "percent_per_booking" ||
    type === "percent_per_seat" ||
    type === "percent"
  ) {
    return "percent_per_booking";
  }
  // Legacy event-level "per_booking" / default
  return "flat_per_booking";
}

/**
 * Partner-link discount for attributed bookings only.
 * Caps at the remaining amount after other discounts (e.g. coupons).
 * Types: flat_per_booking | flat_per_seat | percent_per_booking
 * (legacy percent_per_seat normalizes to percent_per_booking).
 */
function computeVendorLinkFlatDiscount(
  amountAfterOtherDiscounts,
  { active = false, flatDiscount = 0, flatDiscountType = "flat_per_booking", ticketCount = 0 } = {}
) {
  if (!active) {
    return 0;
  }
  const unit = Math.max(0, Number(flatDiscount) || 0);
  if (unit <= 0) {
    return 0;
  }
  const base = Math.max(0, Number(amountAfterOtherDiscounts) || 0);
  if (base <= 0) {
    return 0;
  }
  const type = normalizeVendorLinkFlatDiscountType(flatDiscountType);
  const seats = Math.max(0, Math.floor(Number(ticketCount) || 0));

  if (type === "percent_per_booking") {
    const pct = Math.min(100, unit);
    return Number(Math.min(base, (base * pct) / 100).toFixed(2));
  }
  if (type === "flat_per_seat") {
    if (seats < 1) {
      return 0;
    }
    return Number(Math.min(base, unit * seats).toFixed(2));
  }
  // flat_per_booking
  return Number(Math.min(unit, base).toFixed(2));
}

function vendorLinkPerksFromEvent(event = {}) {
  return {
    waiveFees: toBoolFlag(event.vendor_link_waive_fees, false),
    flatDiscount: Math.max(0, Number(event.vendor_link_flat_discount) || 0),
    flatDiscountType: normalizeVendorLinkFlatDiscountType(event.vendor_link_flat_discount_type)
  };
}

/**
 * Fee waiver is event-wide (all partner links).
 * Discount is per partner share when present; otherwise event fallback.
 */
function vendorLinkPerksFromShare(share = null, event = {}) {
  const eventPerks = vendorLinkPerksFromEvent(event);
  if (share && (share.link_discount_type != null || share.link_discount_value != null)) {
    return {
      waiveFees: eventPerks.waiveFees,
      flatDiscount: Math.max(0, Number(share.link_discount_value) || 0),
      flatDiscountType: normalizeVendorLinkFlatDiscountType(share.link_discount_type)
    };
  }
  return eventPerks;
}

/**
 * Checkout totals.
 * Service fee = fixed platform rate when `service_fee_enabled` is on; otherwise 0.
 * Platform fee remains a separate optional fee (percent, fixed/booking, or fixed/seat).
 * Pass waiveFees for complimentary sponsor-only bookings (skips service + platform fees).
 */
function applyCheckoutFees({
  subtotalAmount,
  discountAmount = 0,
  event = null,
  feeConfig = null,
  ticketCount = 0,
  waiveFees = false
}) {
  const subtotal = Number(subtotalAmount) || 0;
  const discount = Math.max(0, Number(discountAmount) || 0);
  const afterDiscount = Number(Math.max(0, subtotal - discount).toFixed(2));
  if (waiveFees) {
    return {
      subtotalAmount: subtotal,
      discountAmount: discount,
      afterDiscountAmount: afterDiscount,
      serviceFeeAmount: 0,
      platformFeeAmount: 0,
      transactionFeeAmount: 0,
      totalAmount: afterDiscount
    };
  }
  const config = feeConfig || (event ? feeConfigFromEvent(event) : {});
  const seats = Math.max(0, Math.floor(Number(ticketCount) || 0));
  const serviceFeeAmount = config.serviceFeeEnabled ? computeServiceFee(afterDiscount) : 0;
  const platformFeeAmount = computeConfigurableFee(afterDiscount, {
    enabled: config.platformFeeEnabled,
    type: config.platformFeeType,
    value: config.platformFeeValue,
    ticketCount: seats
  });
  // Alias for older booking/stripe snapshots that still read transactionFeeAmount.
  const transactionFeeAmount = serviceFeeAmount;
  const totalAmount = Number((afterDiscount + serviceFeeAmount + platformFeeAmount).toFixed(2));
  return {
    subtotalAmount: subtotal,
    discountAmount: discount,
    afterDiscountAmount: afterDiscount,
    serviceFeeAmount,
    platformFeeAmount,
    transactionFeeAmount,
    totalAmount
  };
}

module.exports = {
  SERVICE_FEE_RATE,
  TRANSACTION_FEE_RATE,
  computeServiceFee,
  computeTransactionFee,
  computeConfigurableFee,
  normalizeVendorLinkFlatDiscountType,
  computeVendorLinkFlatDiscount,
  vendorLinkPerksFromEvent,
  vendorLinkPerksFromShare,
  feeConfigFromEvent,
  applyTransactionFee,
  applyCheckoutFees,
  toBoolFlag,
  normalizeFeeType,
  normalizePlatformFeeType
};
