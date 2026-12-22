const ApiError = require("../utils/ApiError");
const { pool } = require("../config/db");
const { findEventById } = require("../models/eventModel");
const { findUserById } = require("../models/userModel");
const { getEventAvailableDates, normalizeDateList } = require("../utils/eventSchedule");
const { requiresStripePayment } = require("../utils/money");
const couponService = require("./couponService");
const seatsioService = require("./seatsioService");
const { isReservedSeating } = require("../utils/seatingMode");
const {
  createBooking,
  listBookingsByOrganizer,
  findBookingById,
  listBookingsForAdmin,
  listBookingsByUser,
  countReservedSeatsForEvent,
  markBookingEmailStatus,
  findBookingByPaymentIntentId,
  updateBookingEmailById
} = require("../models/bookingModel");
const { assertSeatsAvailableForBooking } = require("../utils/eventSeats");
const { attachTicketLevelAvailability } = require("../utils/eventTicketLevelAvailability");
const {
  resolveBookingCart,
  computeCartSubtotal
} = require("../utils/eventTicketLevels");
const {
  withSponsorTicketLevelForViewer,
  canBookSponsorTickets,
  cartHasSponsorTickets,
  cartIsSponsorOnly,
  buildSponsorTicketLevel
} = require("../utils/sponsorTickets");
const {
  applyCheckoutFees,
  computeVendorLinkFlatDiscount,
  vendorLinkPerksFromShare
} = require("../utils/transactionFee");
const { ensureGuestUserAccount } = require("./guestAccountService");
const { publicBookingQrImageUrl } = require("../utils/bookingQr");
const { sendTransactionalEmail } = require("../utils/emailIntegrations");
const { assertCanViewEventAnalytics } = require("./eventAnalyticsService");
const { listAcceptedShareEmailsForEvent } = require("../models/eventAnalyticsShareModel");
const {
  buildBookingConfirmationEmail,
  buildOrganizerBookingNotificationEmail,
  buildWelcomeEmail,
  ticketBlocksFromCart
} = require("../utils/transactionalEmailTemplates");
const { isExclusiveDealEvent } = require("../utils/exclusiveDealEvent");
const { formatSelectedSeatsLabel, parseSelectedSeatsJson } = require("../utils/bookingSeats");

function amountPaidForExport(row) {
  if (row.amount_paid_cents != null && row.amount_paid_cents !== "") {
    return Number((Number(row.amount_paid_cents) / 100).toFixed(2));
  }
  return row.total_amount ?? "";
}

function toCsv(rows) {
  const headers = [
    "Event",
    "Guest",
    "User",
    "Email",
    "Phone",
    "Attendee Count",
    "Seats",
    "Event Dates",
    "Booked On",
    "Total Days",
    "Subtotal",
    "Discount",
    "Coupon Code",
    "Vendor Code",
    "Total Amount",
    "Payment Status",
    "Amount Paid",
    "Currency",
    "Paid At",
    "Stripe Payment Intent",
    "Stripe Charge"
  ];
  const lines = [headers.join(",")];
  rows.forEach((row) => {
    const selectedDates = Array.isArray(row.selected_dates) ? row.selected_dates.join(" | ") : "";
    const seatsLabel =
      row.selected_seats_label ||
      formatSelectedSeatsLabel(row.selected_seats) ||
      "";
    const values = [
      row.event_title || "",
      row.name || "",
      row.email || "",
      row.phone || "",
      row.attendee_count || 0,
      seatsLabel,
      selectedDates,
      row.created_at ? String(row.created_at).slice(0, 10) : "",
      row.total_days || 0,
      row.subtotal_amount ?? row.total_amount ?? "",
      row.discount_amount ?? 0,
      row.coupon_code || "",
      row.vendor_code || "",
      row.total_amount || 0,
      row.payment_status || "paid",
      amountPaidForExport(row),
      row.currency || "usd",
      row.paid_at || "",
      row.stripe_payment_intent_id || "",
      row.stripe_charge_id || ""
    ].map((value) => `"${String(value).replace(/"/g, '""')}"`);
    lines.push(values.join(","));
  });
  return lines.join("\n");
}

function parseSelectedDates(value) {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value);
    return normalizeDateList(Array.isArray(parsed) ? parsed : []);
  } catch (_err) {
    return normalizeDateList(String(value).split(",").map((item) => item.trim()));
  }
}

function parseTicketItemsJson(value) {
  if (!value) {
    return [];
  }
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch (_err) {
      return [];
    }
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed
    .map((row) => ({
      level_id: String(row?.level_id || row?.levelId || "").trim(),
      level_name: String(row?.level_name || row?.levelName || "Ticket").trim(),
      unit_price: Number(row?.unit_price ?? row?.unitPrice) || 0,
      quantity: Math.max(0, Number(row?.quantity) || 0)
    }))
    .filter((row) => row.quantity > 0);
}

function mapBookingRow(row) {
  const ticket_items = parseTicketItemsJson(row.ticket_items_json);
  let selected_seats = parseSelectedSeatsJson(row.selected_seats_json);
  if (!selected_seats.length) {
    // Older Stripe bookings stored seats nested under ticket_items_json[].seats
    try {
      const raw = row.ticket_items_json;
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed)) {
        selected_seats = parseSelectedSeatsJson(
          parsed.flatMap((item) => (Array.isArray(item?.seats) ? item.seats : []))
        );
      }
    } catch (_err) {
      /* ignore malformed json */
    }
  }
  const selected_seats_label = formatSelectedSeatsLabel(selected_seats);
  const isGuest =
    row.is_guest_booking === 1 ||
    row.is_guest_booking === true ||
    String(row.is_guest_booking || "") === "1" ||
    row.user_id == null;
  const paymentStatus = String(row.payment_status || "").toLowerCase();
  const hasTicketQr =
    Boolean(row.check_in_code) && (paymentStatus === "paid" || paymentStatus === "free");

  return {
    ...row,
    is_guest_booking: isGuest ? 1 : 0,
    guest_label: isGuest ? "Guest" : "Registered",
    has_ticket_qr: hasTicketQr,
    checked_in: Boolean(row.checked_in_at),
    selected_dates: parseSelectedDates(row.selected_dates_json),
    selected_seats,
    selected_seats_label,
    ticket_items: ticket_items.length
      ? ticket_items
      : Number(row.attendee_count) > 0
        ? [
            {
              level_id: "general",
              level_name: "General Admission",
              unit_price: Number(row.subtotal_amount || row.total_amount) / Math.max(1, Number(row.attendee_count)),
              quantity: Number(row.attendee_count)
            }
          ]
        : []
  };
}

function viewerIsEventOrganizer(event, userId, user) {
  const viewerId = Number(userId ?? user?.id ?? user?.userId);
  const organizerId = Number(event?.organizer_id);
  return (
    Number.isFinite(viewerId) &&
    viewerId > 0 &&
    Number.isFinite(organizerId) &&
    organizerId > 0 &&
    viewerId === organizerId
  );
}

function assertPlatformEventForBooking(event, { allowOrganizerSoldOutBooking = false } = {}) {
  if (!event || event.status !== "approved") {
    throw new ApiError(404, "Event not found");
  }
  const ticketSalesMode = event.ticket_sales_mode || "external";
  if (ticketSalesMode !== "platform") {
    throw new ApiError(
      400,
      "This event sells tickets through an external link. Use the organizer’s ticket page to reserve."
    );
  }
  const acceptBookings =
    event.accept_bookings === undefined || event.accept_bookings === null
      ? true
      : event.accept_bookings !== false &&
        event.accept_bookings !== 0 &&
        String(event.accept_bookings) !== "false" &&
        String(event.accept_bookings) !== "0";
  if (!acceptBookings) {
    throw new ApiError(
      400,
      "Ticket sales are paused for this event right now. Please check back later or contact the organizer."
    );
  }
  const soldOut =
    event.sold_out === true ||
    event.sold_out === 1 ||
    String(event.sold_out || "") === "1";
  if (soldOut && !allowOrganizerSoldOutBooking) {
    throw new ApiError(
      400,
      "This event is sold out. Join the waitlist on the event page and we’ll email you if seats open up."
    );
  }
  const preSale =
    event.pre_sale === true ||
    event.pre_sale === 1 ||
    String(event.pre_sale || "") === "1";
  if (preSale) {
    throw new ApiError(
      400,
      "This event is on pre-sale. Join the interest list on the event page — tickets are not on sale yet."
    );
  }
}

const { assertBookingContactNames } = require("../utils/bookingContact");

function requireGuestContactFields(payload) {
  const asserted = assertBookingContactNames(payload);
  if (!asserted.ok) {
    throw new ApiError(400, asserted.message);
  }
  const email = String(payload.email || "")
    .trim()
    .toLowerCase();
  const phone = String(payload.phone || "").trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, "A valid email address is required for guest checkout.");
  }
  return { name: asserted.name, email, phone };
}

function resolveSignedInContactFields(payload, user) {
  const asserted = assertBookingContactNames(payload);
  const typedPhone = String(payload.phone || "").trim();
  if (asserted.ok) {
    return {
      name: asserted.name,
      email: payload.email?.trim()?.toLowerCase() || user.email,
      phone: typedPhone
    };
  }
  const fallbackName = String(user?.name || "").trim();
  if (fallbackName.length >= 2) {
    return {
      name: fallbackName,
      email: payload.email?.trim()?.toLowerCase() || user.email,
      phone: typedPhone
    };
  }
  throw new ApiError(400, asserted.message);
}

async function resolveEventBookingPricingCore({ event, payload, userId, user, isGuest }) {
  // Sold-out bypass is decided only from the authenticated organizer id, never from guest checkout.
  const allowOrganizerSoldOutBooking = !isGuest && viewerIsEventOrganizer(event, userId, user);
  assertPlatformEventForBooking(event, { allowOrganizerSoldOutBooking });

  let eventWithLevels = await attachTicketLevelAvailability(event, {
    excludeHoldToken: payload.coupon_hold_token || null
  });
  // Inject virtual sponsor tier for the owning organizer only (never for guests).
  if (!isGuest && user) {
    eventWithLevels = withSponsorTicketLevelForViewer(eventWithLevels, user);
  }

  if (isGuest) {
    if (isExclusiveDealEvent(event)) {
      throw new ApiError(
        403,
        "Exclusive deal events require an account. Please sign in or register to book."
      );
    }
  }

  const availableDates = getEventAvailableDates(eventWithLevels);
  if (!availableDates.length) {
    throw new ApiError(400, "This event has no available booking dates.");
  }

  let selectedDates = normalizeDateList(payload.selected_dates || []);
  if (!selectedDates.length) {
    const fallbackDate = payload.booking_date || availableDates[0];
    selectedDates = normalizeDateList([fallbackDate]);
  }
  const invalidDate = selectedDates.find((date) => !availableDates.includes(date));
  if (invalidDate) {
    throw new ApiError(400, `Selected date ${invalidDate} is not available for this event.`);
  }

  const bookingDate = selectedDates[0];
  const totalDays = selectedDates.length;
  let cart;
  let guests;
  const reservedSeating = isReservedSeating(eventWithLevels);
  const holdTokenRaw = String(payload.seatsio_hold_token || "").trim();
  const selectedSeatsRaw = Array.isArray(payload.selected_seats) ? payload.selected_seats : [];
  const bookAsSponsor =
    payload.book_as_sponsor === true ||
    payload.book_as_sponsor === 1 ||
    String(payload.book_as_sponsor || "") === "1";

  if (reservedSeating) {
    // Reserved seating always requires chart selection — including complimentary sponsor comps.
    if (!holdTokenRaw || !selectedSeatsRaw.length) {
      throw new ApiError(400, "Select seats on the seating chart to continue.");
    }
    if (!eventWithLevels.seatsio_event_key) {
      throw new ApiError(400, "Seating chart is not configured for this event.");
    }
    const chartMeta = await seatsioService.getChartSeatingMetaForEvent(eventWithLevels);
    const built = seatsioService.buildCartFromSelectedSeats(
      selectedSeatsRaw,
      eventWithLevels.ticket_levels || [],
      totalDays,
      chartMeta.chartCategoryKeys,
      chartMeta.chartPricing
    );
    cart = built.cart;
    guests = built.attendeeCount;
    payload._seatsio_hold_token = holdTokenRaw;
    payload._selected_seats = selectedSeatsRaw;

    if (bookAsSponsor) {
      if (isGuest || !canBookSponsorTickets(eventWithLevels, user)) {
        throw new ApiError(403, "Sponsor tickets are only available to the event organizer.");
      }
      if (!guests) {
        throw new ApiError(400, "Select seats on the seating chart to continue.");
      }
      const sponsorLevel = buildSponsorTicketLevel();
      cart = [
        {
          level_id: sponsorLevel.id,
          level_name: sponsorLevel.name,
          unit_price: 0,
          quantity: guests,
          seats: selectedSeatsRaw.map((seat) => ({
            label: seat.label,
            category: seat.category,
            category_label: seat.category_label || null
          }))
        }
      ];
    } else if (!cart.length) {
      throw new ApiError(400, "Selected seats could not be matched to ticket types.");
    }
  } else {
    if (bookAsSponsor) {
      throw new ApiError(
        400,
        "Use the Sponsor ticket tier for complimentary general-admission bookings."
      );
    }
    try {
      ({ cart, attendeeCount: guests } = resolveBookingCart(eventWithLevels, payload));
    } catch (err) {
      throw new ApiError(400, err.message || "Invalid ticket selection.");
    }
    if (cartHasSponsorTickets(cart)) {
      if (isGuest || !canBookSponsorTickets(eventWithLevels, user)) {
        throw new ApiError(403, "Sponsor tickets are only available to the event organizer.");
      }
      if (!cartIsSponsorOnly(cart)) {
        throw new ApiError(
          400,
          "Sponsor complimentary tickets must be booked separately from paid ticket types."
        );
      }
    }
    const reservedSeats = await countReservedSeatsForEvent(payload.event_id, {
      excludeHoldToken: payload.coupon_hold_token || null
    });
    assertSeatsAvailableForBooking(eventWithLevels, guests, reservedSeats);
  }

  if (cartHasSponsorTickets(cart) && !cartIsSponsorOnly(cart)) {
    throw new ApiError(
      400,
      "Sponsor complimentary tickets must be booked separately from paid ticket types."
    );
  }
  if (cartHasSponsorTickets(cart) && (isGuest || !canBookSponsorTickets(eventWithLevels, user))) {
    throw new ApiError(403, "Sponsor tickets are only available to the event organizer.");
  }

  let subtotalAmount = computeCartSubtotal(cart, totalDays);
  let discountAmount = 0;
  let totalAmount = subtotalAmount;
  let couponId = null;
  let couponCode = null;
  const holdToken = payload.coupon_hold_token || null;

  if (holdToken && cartHasSponsorTickets(cart)) {
    throw new ApiError(400, "Coupons cannot be applied to complimentary sponsor tickets.");
  }

  if (holdToken) {
    const applied = await couponService.consumeHoldForBooking({
      userId: isGuest ? null : userId,
      guestEmail: isGuest ? payload.email : null,
      holdToken,
      eventId: payload.event_id,
      attendeeCount: guests,
      selectedDates,
      ticketItems: cart
    });
    subtotalAmount = applied.subtotal;
    discountAmount = applied.discount;
    totalAmount = applied.total;
    couponId = applied.coupon.id;
    couponCode = applied.coupon.code;
    selectedDates = applied.selectedDates;
  }

  const vendorEnabled = !(
    eventWithLevels.vendor_code_enabled === false ||
    Number(eventWithLevels.vendor_code_enabled) === 0
  );
  let vendorCode = null;
  let vendorShare = null;
  if (vendorEnabled) {
    const rawVendor = String(payload.vendor_code || "").trim().toUpperCase();
    if (rawVendor) {
      if (!/^[A-Za-z0-9]{3,40}$/.test(rawVendor)) {
        throw new ApiError(400, "Vendor referral code is invalid.");
      }
      // Link-based attribution only — ignore free-typed codes that are not a partner share.
      const vendorShareModel = require("../models/eventVendorShareModel");
      const share = await vendorShareModel.findShareByCode(payload.event_id, rawVendor);
      if (share && !share.revoked_at) {
        vendorShare = share;
        vendorCode = vendorShareModel.normalizeVendorCode(rawVendor);
      }
    }
  }

  const sponsorOnly = cartIsSponsorOnly(cart);
  const vendorPerks = vendorLinkPerksFromShare(vendorShare, eventWithLevels);
  let vendorLinkDiscountAmount = 0;
  if (vendorCode && !sponsorOnly) {
    const afterCoupon = Number(Math.max(0, subtotalAmount - discountAmount).toFixed(2));
    vendorLinkDiscountAmount = computeVendorLinkFlatDiscount(afterCoupon, {
      active: true,
      flatDiscount: vendorPerks.flatDiscount,
      flatDiscountType: vendorPerks.flatDiscountType,
      ticketCount: guests
    });
    discountAmount = Number((discountAmount + vendorLinkDiscountAmount).toFixed(2));
  }

  const feeBreakdown = applyCheckoutFees({
    subtotalAmount,
    discountAmount,
    event: eventWithLevels,
    ticketCount: guests,
    // Complimentary sponsor comps, or partner-link fee waiver when a valid vendor share applies.
    waiveFees: sponsorOnly || (Boolean(vendorCode) && vendorPerks.waiveFees && !sponsorOnly)
  });
  subtotalAmount = feeBreakdown.subtotalAmount;
  discountAmount = feeBreakdown.discountAmount;
  const serviceFeeAmount = feeBreakdown.serviceFeeAmount;
  const platformFeeAmount = feeBreakdown.platformFeeAmount;
  const transactionFeeAmount = feeBreakdown.transactionFeeAmount;
  totalAmount = feeBreakdown.totalAmount;

  const contact = isGuest ? requireGuestContactFields(payload) : resolveSignedInContactFields(payload, user);

  return {
    event: eventWithLevels,
    user,
    isGuest,
    organizerId: eventWithLevels.organizer_id,
    userName: contact.name,
    userEmail: contact.email,
    userPhone: contact.phone,
    selectedDates,
    bookingDate,
    totalDays,
    attendeeCount: guests,
    ticketCart: cart,
    subtotalAmount,
    discountAmount,
    vendorLinkDiscountAmount,
    serviceFeeAmount,
    platformFeeAmount,
    transactionFeeAmount,
    totalAmount,
    couponId,
    couponCode,
    vendorCode,
    holdToken,
    seatsioHoldToken: payload._seatsio_hold_token || null,
    selectedSeats: payload._selected_seats || null
  };
}

/** Shared validation and pricing for signed-in bookings and Stripe checkout. */
async function resolveEventBookingPricing({ userId, payload }) {
  const event = await findEventById(payload.event_id);
  const user = await findUserById(userId);
  if (!user || !user.is_active) {
    throw new ApiError(403, "Active user account required");
  }
  return resolveEventBookingPricingCore({ event, payload, userId, user, isGuest: false });
}

/** Guest checkout — no account; exclusive deal events blocked. */
async function resolveGuestEventBookingPricing({ payload }) {
  const event = await findEventById(payload.event_id);
  return resolveEventBookingPricingCore({
    event,
    payload,
    userId: null,
    user: null,
    isGuest: true
  });
}

function bookingEmailContext({ bookingId, checkInCode, payload, pricing, paymentStatus }) {
  const event = pricing.event;
  const guestName = payload.name?.trim() || pricing.userName;
  const guestEmail = String(payload.email?.trim() || pricing.userEmail || pricing.user?.email || "").trim();
  const guestPhone = String(pricing.userPhone || payload.phone || "").trim();
  const status = String(paymentStatus || "paid").toLowerCase();
  let qrImageUrl = null;
  if (checkInCode && (status === "paid" || status === "free")) {
    qrImageUrl = publicBookingQrImageUrl(checkInCode);
  }
  const selectedSeats = Array.isArray(pricing.selectedSeats) ? pricing.selectedSeats : [];
  const selectedSeatsLabel = formatSelectedSeatsLabel(selectedSeats);
  const ticketBlocks = ticketBlocksFromCart(pricing.ticketCart, pricing.totalDays, selectedSeats);
  return {
    event,
    guestName,
    guestEmail,
    guestPhone,
    qrImageUrl,
    ticketBlocks,
    selectedSeats,
    selectedSeatsLabel,
    paymentStatus: paymentStatus || "paid"
  };
}

async function dispatchBookingConfirmationEmail(ctx) {
  const { event, guestName, guestEmail, qrImageUrl, ticketBlocks, paymentStatus, selectedSeatsLabel } =
    ctx;
  if (!guestEmail || !ctx.bookingId || !event) {
    return { sent: false, skipped: true };
  }

  const mail = buildBookingConfirmationEmail({
    guestName,
    eventTitle: event.title,
    event,
    bookingId: ctx.bookingId,
    selectedDates: ctx.pricing.selectedDates,
    totalDays: ctx.pricing.totalDays,
    attendeeCount: ctx.pricing.attendeeCount,
    selectedSeatsLabel,
    ticketBlocks,
    subtotalAmount: ctx.pricing.subtotalAmount,
    discountAmount: ctx.pricing.discountAmount,
    totalAmount: ctx.pricing.totalAmount,
    couponCode: ctx.pricing.couponCode,
    paymentStatus,
    qrImageUrl,
    isGuestBooking: Boolean(ctx.pricing.isGuest)
  });

  try {
    const result = await sendTransactionalEmail({
      to: guestEmail,
      subject: mail.subject,
      text: mail.text,
      html: mail.html
    });
    if (result?.sent) {
      await markBookingEmailStatus(ctx.bookingId, { guestSent: true });
    } else if (result?.error) {
      await markBookingEmailStatus(ctx.bookingId, { error: result.error });
    }
    return result || { sent: false };
  } catch (err) {
    await markBookingEmailStatus(ctx.bookingId, {
      error: err?.message || "Guest confirmation email failed"
    });
    return { sent: false, error: err?.message || "Guest confirmation email failed" };
  }
}

async function dispatchGuestWelcomeEmail({ guestAccount, guestName }) {
  if (!guestAccount?.created || !guestAccount.email || !guestAccount.temporaryPassword) {
    return { sent: false, skipped: true };
  }
  const firstName = String(guestName || "there").trim().split(/\s+/)[0] || "there";
  const mail = buildWelcomeEmail({
    firstName,
    guestCheckout: true,
    loginEmail: guestAccount.email,
    temporaryPassword: guestAccount.temporaryPassword
  });
  try {
    return await sendTransactionalEmail({
      to: guestAccount.email,
      subject: mail.subject,
      text: mail.text,
      html: mail.html
    });
  } catch (err) {
    return { sent: false, error: err?.message || "Welcome email failed" };
  }
}

async function dispatchOrganizerBookingNotificationEmail(ctx) {
  const { event, guestName, guestEmail, guestPhone, ticketBlocks, paymentStatus, selectedSeatsLabel } =
    ctx;
  const organizerId = ctx.pricing.organizerId;
  if (!organizerId || !ctx.bookingId || !event) {
    return { sent: false, skipped: true };
  }
  const organizer = await findUserById(organizerId);
  const organizerEmail = String(organizer?.email || "").trim();
  if (!organizerEmail) {
    return { sent: false, skipped: true };
  }

  const mail = buildOrganizerBookingNotificationEmail({
    organizerName: organizer.name,
    eventTitle: event.title,
    event,
    bookingId: ctx.bookingId,
    guestName,
    guestEmail,
    guestPhone,
    selectedDates: ctx.pricing.selectedDates,
    totalDays: ctx.pricing.totalDays,
    attendeeCount: ctx.pricing.attendeeCount,
    selectedSeatsLabel,
    ticketBlocks,
    subtotalAmount: ctx.pricing.subtotalAmount,
    discountAmount: ctx.pricing.discountAmount,
    totalAmount: ctx.pricing.totalAmount,
    couponCode: ctx.pricing.couponCode,
    paymentStatus,
    isGuestBooking: Boolean(ctx.pricing.isGuest)
  });

  let cc = [];
  try {
    cc = await listAcceptedShareEmailsForEvent(event.id, organizerId);
  } catch (_err) {
    cc = [];
  }

  try {
    const result = await sendTransactionalEmail({
      to: organizerEmail,
      cc,
      subject: mail.subject,
      text: mail.text,
      html: mail.html
    });
    if (result?.sent) {
      await markBookingEmailStatus(ctx.bookingId, { organizerSent: true });
    } else if (result?.error) {
      await markBookingEmailStatus(ctx.bookingId, { error: result.error });
    }
    return result || { sent: false };
  } catch (err) {
    await markBookingEmailStatus(ctx.bookingId, {
      error: err?.message || "Organizer notification email failed"
    });
    return { sent: false, error: err?.message || "Organizer notification email failed" };
  }
}

async function dispatchBookingEmails({
  bookingId,
  checkInCode,
  payload,
  pricing,
  paymentStatus,
  guestAccount = null,
  force = false
}) {
  const ctx = {
    bookingId,
    checkInCode,
    payload,
    pricing,
    ...bookingEmailContext({ bookingId, checkInCode, payload, pricing, paymentStatus })
  };

  const existing = force ? null : await findBookingById(bookingId).catch(() => null);
  const guestAlreadySent = Boolean(existing?.guest_confirmation_email_sent_at);
  const organizerAlreadySent = Boolean(existing?.organizer_notification_email_sent_at);

  if (!guestAlreadySent) {
    await dispatchBookingConfirmationEmail(ctx);
  }
  await dispatchGuestWelcomeEmail({
    guestAccount,
    guestName: ctx.guestName
  });
  if (!organizerAlreadySent) {
    await dispatchOrganizerBookingNotificationEmail(ctx);
  }
}

/**
 * After an idempotent Stripe confirm/webhook, resend any booking emails that were never accepted.
 */
async function retryUnsentBookingEmailsForPaymentIntent(paymentIntentId) {
  const row = await findBookingByPaymentIntentId(paymentIntentId);
  if (!row?.id) {
    return { retried: false, reason: "no_booking" };
  }
  const guestMissing = !row.guest_confirmation_email_sent_at;
  const organizerMissing = !row.organizer_notification_email_sent_at;
  if (!guestMissing && !organizerMissing) {
    return { retried: false, reason: "already_sent", bookingId: row.id };
  }

  const event = await findEventById(row.event_id);
  if (!event) {
    return { retried: false, reason: "no_event", bookingId: row.id };
  }

  const mapped = typeof mapBookingRow === "function" ? mapBookingRow(row) : row;
  const selectedDates = mapped.selected_dates || [];
  const selectedSeats = mapped.selected_seats || [];
  const ticketCart = mapped.ticket_items || [];
  const totalDays = Number(row.total_days) || Math.max(1, selectedDates.length || 1);
  const paymentStatus = String(row.payment_status || "paid");

  await dispatchBookingEmails({
    bookingId: row.id,
    checkInCode: row.check_in_code,
    payload: {
      name: row.name,
      email: row.email,
      phone: row.phone,
      event_id: row.event_id
    },
    pricing: {
      event,
      organizerId: row.organizer_id,
      userName: row.name,
      userEmail: row.email,
      userPhone: row.phone,
      selectedDates,
      totalDays,
      attendeeCount: Number(row.attendee_count) || 0,
      ticketCart,
      selectedSeats,
      subtotalAmount: row.subtotal_amount,
      discountAmount: row.discount_amount,
      totalAmount: row.total_amount,
      couponCode: row.coupon_code,
      isGuest: row.is_guest_booking === 1 || row.user_id == null
    },
    paymentStatus,
    guestAccount: null
  });

  return {
    retried: true,
    bookingId: row.id,
    guestMissing,
    organizerMissing
  };
}

async function insertBookingFromPricing({ userId, payload, pricing, paymentMeta }) {
  const user = pricing.user;
  const isGuest = Boolean(pricing.isGuest);
  const holdToken = pricing.holdToken;
  const payment_status = paymentMeta?.payment_status || "paid";
  let guestAccount = null;
  let effectiveUserId = userId;

  if (isGuest) {
    const phone = String(pricing.userPhone || payload.phone || "").trim();
    guestAccount = await ensureGuestUserAccount({
      name: pricing.userName,
      email: pricing.userEmail,
      phone
    });
    if (guestAccount?.userId) {
      effectiveUserId = guestAccount.userId;
    }
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const phone = String(pricing.userPhone || payload.phone || "").trim();

    const created = await createBooking(
      {
        event_id: payload.event_id,
        organizer_id: pricing.organizerId,
        user_id: isGuest ? effectiveUserId : userId,
        is_guest_booking: isGuest,
        name: pricing.userName,
        email: pricing.userEmail,
        phone: phone || "",
        attendee_count: pricing.attendeeCount,
        ticket_items_json: pricing.ticketCart?.length
          ? JSON.stringify(pricing.ticketCart)
          : null,
        booking_date: pricing.bookingDate,
        selected_dates_json: JSON.stringify(pricing.selectedDates),
        total_days: pricing.totalDays,
        total_amount: pricing.totalAmount,
        coupon_id: pricing.couponId,
        subtotal_amount: pricing.subtotalAmount,
        discount_amount: pricing.discountAmount,
        coupon_code: pricing.couponCode,
        vendor_code: pricing.vendorCode,
        payment_status,
        stripe_payment_intent_id: paymentMeta?.stripe_payment_intent_id || null,
        stripe_charge_id: paymentMeta?.stripe_charge_id || null,
        amount_paid_cents: paymentMeta?.amount_paid_cents ?? null,
        currency: paymentMeta?.currency || "usd",
        paid_at: paymentMeta?.paid_at || new Date(),
        seatsio_hold_token: pricing.seatsioHoldToken || null,
        selected_seats_json: pricing.selectedSeats || null
      },
      conn
    );
    const bookingId = created.id;

    if (pricing.seatsioHoldToken && pricing.selectedSeats?.length) {
      await seatsioService.bookSeatsForCheckout({
        event: pricing.event,
        holdToken: pricing.seatsioHoldToken,
        selectedSeats: pricing.selectedSeats,
        bookingId
      });
    }
    const checkInCode = created.check_in_code;

    // Guests may lack a user id until account provisioning; still clear hold + count redemption.
    if (holdToken && pricing.couponId) {
      await couponService.finalizeCouponRedemption(
        {
          couponId: pricing.couponId,
          userId: effectiveUserId || userId || null,
          bookingId,
          holdToken
        },
        conn
      );
    }

    await conn.commit();

    await dispatchBookingEmails({
      bookingId,
      checkInCode,
      payload,
      pricing,
      paymentStatus: payment_status,
      guestAccount: guestAccount?.created ? guestAccount : null
    }).catch(() => {});

    return {
      bookingId,
      checkInCode,
      selectedDates: pricing.selectedDates,
      totalDays: pricing.totalDays,
      subtotalAmount: pricing.subtotalAmount,
      discountAmount: pricing.discountAmount,
      serviceFeeAmount: pricing.serviceFeeAmount ?? 0,
      platformFeeAmount: pricing.platformFeeAmount ?? 0,
      transactionFeeAmount: pricing.transactionFeeAmount,
      totalAmount: pricing.totalAmount,
      couponCode: pricing.couponCode,
      vendorCode: pricing.vendorCode,
      paymentStatus: payment_status
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Free or sub-minimum bookings (no Stripe). */
async function createEventBooking({ userId, payload }) {
  const pricing = await resolveEventBookingPricing({ userId, payload });

  if (requiresStripePayment(pricing.totalAmount)) {
    throw new ApiError(
      400,
      "This booking requires card payment. Use the payment checkout flow."
    );
  }

  const payment_status = pricing.totalAmount <= 0 ? "free" : "free";
  return insertBookingFromPricing({
    userId,
    payload,
    pricing,
    paymentMeta: {
      payment_status,
      amount_paid_cents: 0,
      paid_at: new Date()
    }
  });
}

async function createGuestEventBooking({ payload }) {
  const pricing = await resolveGuestEventBookingPricing({ payload });

  if (requiresStripePayment(pricing.totalAmount)) {
    throw new ApiError(
      400,
      "This booking requires card payment. Use the payment checkout flow."
    );
  }

  return insertBookingFromPricing({
    userId: null,
    payload,
    pricing,
    paymentMeta: {
      payment_status: "free",
      amount_paid_cents: 0,
      paid_at: new Date()
    }
  });
}

async function fetchOrganizerBookings({ organizerId, query }) {
  const eventId = query.event_id ? Number(query.event_id) : null;
  const date = query.date || null;
  let scopeOrganizerId = organizerId;

  // When an event is specified, allow owners and accepted share recipients.
  // Shared viewers query that event via the owner's organizer_id (still scoped to event_id).
  if (eventId) {
    const { event } = await assertCanViewEventAnalytics(eventId, organizerId);
    scopeOrganizerId = Number(event.organizer_id);
  }

  const rows = await listBookingsByOrganizer({
    organizerId: scopeOrganizerId,
    eventId,
    date
  });
  return rows.map(mapBookingRow);
}

async function fetchAdminBookings(query) {
  const rows = await listBookingsForAdmin({
    eventId: query.event_id ? Number(query.event_id) : null,
    organizerId: query.organizer_id ? Number(query.organizer_id) : null,
    cityId: query.city ? Number(query.city) : null,
    date: query.date || null
  });
  return rows.map(mapBookingRow);
}

async function getOrganizerBookingsExport({ organizerId, query }) {
  const rows = await fetchOrganizerBookings({ organizerId, query });
  return {
    rows,
    csv: toCsv(rows)
  };
}

async function getAdminBookingsExport(query) {
  const rows = await fetchAdminBookings(query);
  return {
    rows,
    csv: toCsv(rows)
  };
}

async function fetchUserBookings({ userId }) {
  const rows = await listBookingsByUser({ userId });
  return rows.map(mapBookingRow);
}

/**
 * Resend ticket confirmation email for a booking owned by the signed-in customer.
 * Does not re-notify the organizer.
 */
async function resendUserBookingConfirmationEmail({ userId, userEmail, bookingId }) {
  const row = await findBookingById(bookingId);
  if (!row) {
    throw new ApiError(404, "Booking not found");
  }

  const ownsByUserId = row.user_id != null && Number(row.user_id) === Number(userId);
  const bookingEmail = String(row.email || "").trim().toLowerCase();
  const accountEmail = String(userEmail || "").trim().toLowerCase();
  const ownsByEmail = Boolean(bookingEmail && accountEmail && bookingEmail === accountEmail);
  if (!ownsByUserId && !ownsByEmail) {
    throw new ApiError(403, "This booking does not belong to your account.");
  }

  const event = await findEventById(row.event_id);
  if (!event) {
    throw new ApiError(404, "Event not found");
  }

  const mapped = mapBookingRow(row);
  const selectedDates = mapped.selected_dates || [];
  const selectedSeats = mapped.selected_seats || [];
  const selectedSeatsLabel = mapped.selected_seats_label || "";
  const ticketCart = mapped.ticket_items || [];
  const totalDays = Number(row.total_days) || Math.max(1, selectedDates.length || 1);
  const attendeeCount = Number(row.attendee_count) || 0;
  const paymentStatus = String(row.payment_status || "paid");
  const isGuest =
    mapped.is_guest_booking === 1 ||
    row.user_id == null;

  const pricing = {
    event,
    organizerId: row.organizer_id,
    userName: row.name,
    userEmail: row.email,
    userPhone: row.phone,
    selectedDates,
    totalDays,
    attendeeCount,
    ticketCart,
    selectedSeats,
    subtotalAmount: row.subtotal_amount,
    discountAmount: row.discount_amount,
    totalAmount: row.total_amount,
    couponCode: row.coupon_code,
    isGuest
  };

  const ctx = {
    bookingId: row.id,
    checkInCode: row.check_in_code,
    pricing,
    ...bookingEmailContext({
      bookingId: row.id,
      checkInCode: row.check_in_code,
      payload: {
        name: row.name,
        email: row.email,
        phone: row.phone,
        event_id: row.event_id
      },
      pricing,
      paymentStatus
    })
  };
  ctx.pricing = pricing;

  const result = await dispatchBookingConfirmationEmail(ctx);
  if (!result?.sent) {
    const detail = result?.error || (result?.skipped ? "Email provider is not configured" : "Email provider rejected the send");
    throw new ApiError(502, `Could not send confirmation email. ${detail}`);
  }

  return {
    bookingId: row.id,
    guestEmail: row.email,
    seats: selectedSeatsLabel || null,
    eventTitle: event.title || row.event_title
  };
}

/**
 * Organizer correction: update booking contact email only, optionally resend tickets.
 * Does not change users.email, payment, seats, or ownership (user_id).
 */
async function updateOrganizerBookingEmail({ organizerId, bookingId, email, resend = false }) {
  const row = await findBookingById(bookingId);
  if (!row) {
    throw new ApiError(404, "Booking not found");
  }
  if (Number(row.organizer_id) !== Number(organizerId)) {
    throw new ApiError(403, "This booking does not belong to your organizer account.");
  }

  const nextEmail = String(email || "")
    .trim()
    .toLowerCase();
  if (!nextEmail) {
    throw new ApiError(400, "A valid email is required");
  }

  const previousEmail = String(row.email || "")
    .trim()
    .toLowerCase();
  let emailChanged = previousEmail !== nextEmail;

  if (emailChanged) {
    await updateBookingEmailById(bookingId, nextEmail);
  }

  let resent = false;
  if (resend) {
    await resendOrganizerBookingEmails({ organizerId, bookingId });
    resent = true;
  }

  return {
    bookingId: Number(bookingId),
    email: nextEmail,
    previousEmail: previousEmail || null,
    emailChanged,
    resent
  };
}

/**
 * Resend guest confirmation + organizer notification for a booking owned by this organizer.
 */
async function resendOrganizerBookingEmails({ organizerId, bookingId }) {
  const row = await findBookingById(bookingId);
  if (!row) {
    throw new ApiError(404, "Booking not found");
  }
  if (Number(row.organizer_id) !== Number(organizerId)) {
    throw new ApiError(403, "This booking does not belong to your organizer account.");
  }

  const event = await findEventById(row.event_id);
  if (!event) {
    throw new ApiError(404, "Event not found");
  }

  const mapped = mapBookingRow(row);
  const selectedDates = mapped.selected_dates || [];
  const selectedSeats = mapped.selected_seats || [];
  const selectedSeatsLabel = mapped.selected_seats_label || "";
  const ticketCart = mapped.ticket_items || [];
  const totalDays = Number(row.total_days) || Math.max(1, selectedDates.length || 1);
  const attendeeCount = Number(row.attendee_count) || 0;
  const paymentStatus = String(row.payment_status || "paid");
  const isGuest =
    mapped.is_guest_booking === 1 ||
    row.user_id == null;

  const pricing = {
    event,
    organizerId: row.organizer_id,
    userName: row.name,
    userEmail: row.email,
    userPhone: row.phone,
    selectedDates,
    totalDays,
    attendeeCount,
    ticketCart,
    selectedSeats,
    subtotalAmount: row.subtotal_amount,
    discountAmount: row.discount_amount,
    totalAmount: row.total_amount,
    couponCode: row.coupon_code,
    isGuest
  };

  await dispatchBookingEmails({
    bookingId: row.id,
    checkInCode: row.check_in_code,
    payload: {
      name: row.name,
      email: row.email,
      phone: row.phone,
      event_id: row.event_id
    },
    pricing,
    paymentStatus,
    guestAccount: null,
    force: true
  });

  return {
    bookingId: row.id,
    guestEmail: row.email,
    seats: selectedSeatsLabel || null,
    eventTitle: event.title || row.event_title
  };
}

module.exports = {
  resolveEventBookingPricing,
  resolveGuestEventBookingPricing,
  dispatchBookingEmails,
  dispatchBookingConfirmationEmail,
  createEventBooking,
  createGuestEventBooking,
  insertBookingFromPricing,
  fetchOrganizerBookings,
  fetchAdminBookings,
  fetchUserBookings,
  getOrganizerBookingsExport,
  getAdminBookingsExport,
  resendUserBookingConfirmationEmail,
  resendOrganizerBookingEmails,
  updateOrganizerBookingEmail,
  retryUnsentBookingEmailsForPaymentIntent
};
