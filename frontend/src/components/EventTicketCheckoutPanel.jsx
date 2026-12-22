import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Armchair, Ticket } from "lucide-react";
import PastEventTicketsNotice from "./PastEventTicketsNotice";
import {
  cancelBookingPayment,
  cancelGuestBookingPayment,
  confirmBookingPayment,
  confirmGuestBookingPayment,
  createBookingCheckout,
  createBookingPaymentIntent,
  createGuestBookingCheckout,
  createGuestBookingPaymentIntent
} from "../services/bookingService";
import { confirmBookingPaymentWithRetry } from "../utils/confirmBookingPaymentWithRetry";
import { profileMobileOrEmpty } from "../utils/phone";
const StripePaymentModal = lazy(() => import("./StripePaymentModal"));
const GuestSeatSelectionModal = lazy(() => import("./seating/GuestSeatSelectionModal"));
import StripePaymentReturnRelay from "./StripePaymentReturnRelay";
import {
  buildStripeReturnUrl,
  clearPendingStripePayment,
  clearStripeReturnParams,
  loadPendingStripePayment,
  parseStripeReturnParams,
  savePendingStripePayment,
  STRIPE_PAYMENT_MESSAGE
} from "../utils/stripePaymentReturn";
import {
  clearGuestCheckoutAccessToken,
  loadGuestCheckoutAccessToken,
  saveGuestCheckoutAccessToken
} from "../utils/guestCheckoutAccess";
import {
  releaseEventCouponHold,
  releaseGuestEventCouponHold,
  resumeEventCouponHold,
  resumeGuestEventCouponHold,
  validateEventCoupon,
  validateGuestEventCoupon
} from "../services/couponService";
import useAuth from "../hooks/useAuth";
import { canBookSponsorTickets, isSponsorTicketLevel, splitCheckoutLevels } from "../utils/sponsorTickets";
import { formatCurrency, formatDateUS, formatTime12Hour } from "../utils/format";
import {
  formatBookingContactName,
  splitFullName,
  validateBookingContactNames
} from "../utils/bookingContact";
import {
  getEventAvailableDates,
  getEventBookableDates,
  isEventPast,
  normalizeDateList
} from "../utils/eventSchedule";
import { BRAND_NAME, BRAND_SUPPORT_EMAIL } from "../constants/brand";
import { BOOKING_CONFIRMED_STORAGE_KEY } from "../pages/BookingConfirmedPage";
import EventTicketCart from "./EventTicketCart";
import { trackBookingCompleteTiers } from "../utils/googleAnalytics";
import { maxTicketsForBooking } from "../utils/eventSeats";

/** Seat availability UI hidden until re-enabled. */
const SHOW_SEAT_AVAILABILITY_UI = false;
import {
  buildTicketItemsPayload,
  cartFromItems,
  cartTicketCount,
  computeCartSubtotal,
  createEmptyCart,
  describeUnavailableCartLines,
  getCheckoutTicketLevels
} from "../utils/eventTicketLevels";
import {
  clearEventCheckoutDraft,
  datesKey,
  formatHoldCountdown,
  loadEventCheckoutDraft,
  normalizeCouponHoldPayload,
  parseExpiresMs,
  saveEventCheckoutDraft
} from "../utils/eventCheckoutDraft";
import {
  applyCheckoutFees,
  computeVendorLinkFlatDiscount,
  toBoolFlag,
  vendorLinkPerksFromShare
} from "../utils/transactionFee";
import { releaseSeatsioHold } from "../services/seatingService";
import { isReservedSeating } from "../utils/seatingMode";
import { resolveVendorCodeForEvent } from "../utils/vendorAttribution";
import { fetchVendorLinkPerks } from "../services/vendorShareService";
import {
  SEATSIO_HOLD_MINUTES,
  buildCartFromSelectedSeats,
  buildTicketItemsFromSelectedSeats,
  groupSelectedSeatsForDisplay,
  seatHoldExpiresAtFromNow
} from "../utils/seatSelection";

function toggleDateInList(list, date) {
  const set = new Set(list);
  if (set.has(date)) {
    set.delete(date);
  } else {
    set.add(date);
  }
  return normalizeDateList(Array.from(set));
}

const STRIPE_MIN_USD = 0.5;

function requiresCardPayment(totalAmount) {
  return Number(totalAmount) >= STRIPE_MIN_USD;
}

function formatCheckoutCurrency(value) {
  return formatCurrency(value, { decimals: 2 });
}

function buildBookingConfirmationPayload({
  data,
  event,
  email,
  totalAmount,
  subtotalAmount,
  discountAmount,
  couponCode,
  totalDays,
  selectedDates,
  paidWithCard,
  attendeeCount
}) {
  return {
    bookingId: data?.bookingId,
    checkInCode: data?.checkInCode || "",
    email: String(email || data?.email || "").trim(),
    totalAmount: data?.totalAmount ?? totalAmount,
    subtotalAmount: data?.subtotalAmount ?? subtotalAmount,
    discountAmount: data?.discountAmount ?? discountAmount,
    couponCode: data?.couponCode || couponCode,
    totalDays: data?.totalDays ?? totalDays,
    selectedDates: data?.selectedDates || selectedDates,
    paidWithCard,
    attendeeCount,
    event: {
      id: event?.id ?? null,
      title: event?.title || "",
      image_url: event?.image_url || "",
      venue: event?.venue || "",
      public_slug: event?.public_slug || ""
    }
  };
}

function buildBookingPayload({
  eventId,
  levels,
  ticketCart,
  selectedDates,
  firstName,
  lastName,
  email,
  phone,
  couponHold,
  vendorCode = "",
  reservedSeating = false,
  seatsioHoldToken = "",
  selectedSeats = [],
  chartCategoryKeys = [],
  chartPricing = [],
  bookAsSponsor = false
}) {
  const sortedDates = normalizeDateList(selectedDates);
  const first = String(firstName || "").trim();
  const last = String(lastName || "").trim();
  const name = formatBookingContactName({ firstName: first, lastName: last });
  const vendor_code = String(vendorCode || "").trim().toUpperCase() || undefined;

  if (reservedSeating && selectedSeats.length) {
    return {
      event_id: Number(eventId),
      attendee_count: selectedSeats.length,
      ticket_items: buildTicketItemsFromSelectedSeats(
        selectedSeats,
        levels,
        chartCategoryKeys,
        chartPricing
      ),
      selected_dates: sortedDates,
      booking_date: sortedDates[0],
      first_name: first || undefined,
      last_name: last || undefined,
      name: name || undefined,
      email: email.trim() || undefined,
      phone: phone.trim() || undefined,
      coupon_hold_token: bookAsSponsor ? undefined : couponHold?.holdToken || undefined,
      vendor_code,
      seatsio_hold_token: seatsioHoldToken || undefined,
      selected_seats: selectedSeats,
      book_as_sponsor: bookAsSponsor ? true : undefined
    };
  }

  const ticket_items = buildTicketItemsPayload(levels, ticketCart);
  const attendee_count = cartTicketCount(ticketCart);
  return {
    event_id: Number(eventId),
    attendee_count,
    ticket_items,
    selected_dates: sortedDates,
    booking_date: sortedDates[0],
    first_name: first || undefined,
    last_name: last || undefined,
    name: name || undefined,
    email: email.trim() || undefined,
    phone: phone.trim() || undefined,
    coupon_hold_token: couponHold?.holdToken || undefined,
    vendor_code
  };
}

const COUPON_HOLD_MINUTES = 5;
const COUPON_HOLD_MESSAGE = `Coupon applied. Complete your booking within ${COUPON_HOLD_MINUTES} minutes to keep this rate.`;

/**
 * Order pricing particulars — render only after the guest has selected seats or ticket quantities.
 */
function OrderPriceSummary({
  subtotal,
  discount,
  couponDiscount = 0,
  vendorDiscount = 0,
  serviceFee = 0,
  platformFee = 0,
  total,
  ticketCount = 0,
  showDays = 0,
  couponCode = "",
  feesWaived = false,
  partnerPerksActive = false,
  seatGroups = null,
  holdCountdown = "",
  onClearSeats = null,
  className = ""
}) {
  const showServiceFee = Number(serviceFee) > 0;
  const showPlatformFee = Number(platformFee) > 0;
  const couponOnly = Number(couponDiscount) > 0 ? Number(couponDiscount) : 0;
  const vendorOnly = Number(vendorDiscount) > 0 ? Number(vendorDiscount) : 0;
  const combinedDiscount = Number(discount) > 0 ? Number(discount) : couponOnly + vendorOnly;
  const showCombinedFallback = combinedDiscount > 0 && couponOnly <= 0 && vendorOnly <= 0;
  const hasSeatDetails = Array.isArray(seatGroups) && seatGroups.length > 0;
  const particulars = [];
  if (ticketCount > 0) {
    particulars.push(
      hasSeatDetails
        ? `${ticketCount} seat${ticketCount === 1 ? "" : "s"}`
        : `${ticketCount} ticket${ticketCount === 1 ? "" : "s"}`
    );
  }
  if (showDays > 0) {
    particulars.push(`${showDays} show day${showDays === 1 ? "" : "s"}`);
  }

  return (
    <div
      className={`overflow-hidden rounded-2xl border bg-gradient-to-br shadow-sm ring-1 ring-slate-900/[0.03] ${
        partnerPerksActive
          ? "vendor-perk-summary border-emerald-200 from-emerald-50/80 via-white to-amber-50/50"
          : "border-slate-200 from-white via-white to-amber-50/40"
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500 lg:text-[10px]">Order summary</p>
          {particulars.length ? (
            <p className="mt-0.5 text-xs font-medium text-slate-600">{particulars.join(" · ")}</p>
          ) : null}
          {partnerPerksActive ? (
            <p className="vendor-perk-chip mt-2 inline-flex items-center rounded-full border border-emerald-200 bg-emerald-100/80 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-900">
              Partner link perks
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <p className="text-xl font-bold tabular-nums tracking-tight text-slate-900">
            {formatCheckoutCurrency(total)}
          </p>
          {typeof onClearSeats === "function" ? (
            <button
              type="button"
              onClick={onClearSeats}
              className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 lg:min-h-0 lg:py-1 lg:text-[11px]"
            >
              Clear seats
            </button>
          ) : null}
        </div>
      </div>

      {hasSeatDetails ? (
        <div className="space-y-2 border-b border-slate-100 bg-slate-50/60 px-4 py-3">
          <ul className="space-y-2">
            {seatGroups.map((group) => (
              <li key={group.levelId} className="text-xs leading-relaxed text-slate-700">
                <span className="font-semibold text-slate-900">
                  {group.levelName}
                  <span className="font-medium text-slate-500"> × {group.seatLabels.length}</span>
                </span>
                <span className="mt-0.5 block text-slate-600">{group.seatLabels.join(", ")}</span>
              </li>
            ))}
          </ul>
          {holdCountdown ? (
            <p className="text-xs font-semibold text-amber-800 lg:text-[11px]">
              Reserved for {holdCountdown}
            </p>
          ) : (
            <p className="text-xs text-slate-500 lg:text-[11px]">
              Seats stay reserved for about {SEATSIO_HOLD_MINUTES} minutes while you finish checkout.
            </p>
          )}
        </div>
      ) : null}

      <div className="space-y-2 px-4 py-3 text-sm">
        <div className="flex items-center justify-between gap-3 text-slate-600">
          <span>Subtotal</span>
          <span className="font-semibold tabular-nums text-slate-800">{formatCheckoutCurrency(subtotal)}</span>
        </div>
        {couponOnly > 0 ? (
          <div className="flex items-center justify-between gap-3 text-emerald-700">
            <span>
              Discount{couponCode ? ` (${couponCode})` : ""}
            </span>
            <span className="font-semibold tabular-nums">−{formatCheckoutCurrency(couponOnly)}</span>
          </div>
        ) : null}
        {vendorOnly > 0 ? (
          <div className="vendor-perk-row flex items-center justify-between gap-3 text-emerald-700">
            <span>Partner link discount</span>
            <span className="font-semibold tabular-nums">−{formatCheckoutCurrency(vendorOnly)}</span>
          </div>
        ) : null}
        {showCombinedFallback ? (
          <div className="flex items-center justify-between gap-3 text-emerald-700">
            <span>
              Discount{couponCode ? ` (${couponCode})` : ""}
            </span>
            <span className="font-semibold tabular-nums">−{formatCheckoutCurrency(combinedDiscount)}</span>
          </div>
        ) : null}
        {feesWaived ? (
          <div className="vendor-perk-row rounded-lg border border-emerald-200/80 bg-emerald-50/80 px-2.5 py-2 text-xs font-semibold text-emerald-900">
            Service &amp; platform fees waived for this partner link
          </div>
        ) : null}
        {showServiceFee ? (
          <div className="flex items-center justify-between gap-3 text-slate-600">
            <span>Service fee</span>
            <span className="font-semibold tabular-nums text-slate-800">{formatCheckoutCurrency(serviceFee)}</span>
          </div>
        ) : null}
        {showPlatformFee ? (
          <div className="flex items-center justify-between gap-3 text-slate-600">
            <span>Platform fee</span>
            <span className="font-semibold tabular-nums text-slate-800">{formatCheckoutCurrency(platformFee)}</span>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-2.5">
          <span className="text-sm font-semibold text-slate-900">Total</span>
          <span className="text-base font-bold tabular-nums text-slate-900">{formatCheckoutCurrency(total)}</span>
        </div>
      </div>
    </div>
  );
}

function scrollPhoneFieldIntoView(event) {
  if (typeof window === "undefined" || !window.matchMedia("(max-width: 1023px)").matches) {
    return;
  }
  const target = event?.target;
  if (!target?.scrollIntoView) {
    return;
  }
  window.requestAnimationFrame(() => {
    target.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}

/** After "Book tickets", the confirm panel is shorter and sticks up — bring it into view. */
function scrollCheckoutPanelIntoView() {
  if (typeof window === "undefined") {
    return;
  }
  const target = document.getElementById("event-ticket-checkout");
  if (!target?.scrollIntoView) {
    return;
  }
  // Wait for the shorter confirm step to paint before scrolling.
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
}

function CheckoutCard({ children, pill = `${BRAND_NAME} · your city's event guide`, seatBar = null }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_6px_20px_rgba(0,0,0,0.08)] ring-1 ring-slate-900/[0.04]">
      {seatBar}
      {/* Extra phone padding keeps guest fields / CTA above bottom nav + sticky book bar. Desktop padding unchanged. */}
      <div className="p-5 max-lg:pb-[calc(8.5rem+env(safe-area-inset-bottom))] lg:p-6">
        <div className="-mt-1 mb-4 flex justify-center sm:-mt-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm">
            <Ticket className="shrink-0 text-rose-500" size={14} strokeWidth={2} aria-hidden />
            {pill}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function eventAcceptsBookings(event) {
  if (event?.accept_bookings === undefined || event?.accept_bookings === null) {
    return true;
  }
  return (
    event.accept_bookings !== false &&
    event.accept_bookings !== 0 &&
    String(event.accept_bookings) !== "false" &&
    String(event.accept_bookings) !== "0"
  );
}

export default function EventTicketCheckoutPanel({ event, guestMode = false }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const userId = user?.id ?? user?.userId;
  const canUseSponsorTickets = useMemo(() => canBookSponsorTickets(event, user), [event, user]);
  const [email, setEmail] = useState("");
  const guestCheckoutKey = useMemo(() => {
    if (!guestMode) {
      return userId;
    }
    const normalized = String(email || "").trim().toLowerCase();
    return normalized ? `guest:${normalized}` : "guest";
  }, [guestMode, userId, email]);
  const checkoutUserId = guestMode ? guestCheckoutKey : userId;
  const eventId = event?.id;
  const reservedSeating = isReservedSeating(event);
  const acceptsBookings = eventAcceptsBookings(event);
  const eventHasEnded = useMemo(() => isEventPast(event), [event]);
  const availableDates = useMemo(() => getEventBookableDates(event), [event]);
  const scheduleType = event?.schedule_type || "single";

  const [selectedDates, setSelectedDates] = useState([]);
  const ticketLevels = useMemo(() => getCheckoutTicketLevels(event), [event]);
  const { paidLevels, sponsorLevels } = useMemo(() => splitCheckoutLevels(ticketLevels), [ticketLevels]);
  const [ticketCart, setTicketCart] = useState(() => createEmptyCart(getCheckoutTicketLevels(event)));
  const [sponsorCart, setSponsorCart] = useState(() => createEmptyCart([]));
  /** Reserved seating: book selected chart seats as free organizer sponsor comps (payment skipped only). */
  const [bookAsSponsor, setBookAsSponsor] = useState(false);
  const [seatModalOpen, setSeatModalOpen] = useState(false);
  const [seatsioHoldToken, setSeatsioHoldToken] = useState("");
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [seatHoldExpiresAt, setSeatHoldExpiresAt] = useState(null);
  const [seatHoldCountdown, setSeatHoldCountdown] = useState("");
  const [seatingEventKey, setSeatingEventKey] = useState("");
  const [chartCategoryKeys, setChartCategoryKeys] = useState([]);
  const [chartPricing, setChartPricing] = useState([]);
  const attendeeCount = useMemo(() => {
    if (reservedSeating) {
      return selectedSeats.length;
    }
    const sponsorCount = canUseSponsorTickets ? cartTicketCount(sponsorCart) : 0;
    return cartTicketCount(ticketCart) + sponsorCount;
  }, [reservedSeating, selectedSeats.length, ticketCart, sponsorCart, canUseSponsorTickets]);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [step, setStep] = useState("form");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [couponCodeInput, setCouponCodeInput] = useState("");
  const [vendorCodeInput, setVendorCodeInput] = useState("");
  const [vendorCodeLocked, setVendorCodeLocked] = useState(false);
  const [vendorSharePerks, setVendorSharePerks] = useState(null);
  const [couponHold, setCouponHold] = useState(null);
  const [couponApplying, setCouponApplying] = useState(false);
  const [couponMessage, setCouponMessage] = useState("");
  const [holdCountdown, setHoldCountdown] = useState("");
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentClientSecret, setPaymentClientSecret] = useState("");
  const [paymentPublishableKey, setPaymentPublishableKey] = useState("");
  const [paymentIntentId, setPaymentIntentId] = useState("");
  const [checkoutReady, setCheckoutReady] = useState(false);
  const restoredFromDraftRef = useRef(false);
  const skipHoldClearRef = useRef(0);
  const resumeAttemptedRef = useRef(false);
  const guestCouponEmailRef = useRef("");
  const paymentReturnHandledRef = useRef(false);
  const checkoutAttemptIdRef = useRef("");
  const paymentStartLockRef = useRef(false);
  /** Charged (or possibly charged) PaymentIntent whose booking confirm failed — retry it, never re-pay. */
  const [pendingConfirmPiId, setPendingConfirmPiId] = useState("");
  const [repeatPurchasePrompt, setRepeatPurchasePrompt] = useState(false);
  const [completingPaymentReturn, setCompletingPaymentReturn] = useState(false);
  const [popupReturnRelay, setPopupReturnRelay] = useState(null);

  const newCheckoutAttemptId = () => {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`.replace(/[xy]/g, (ch) => {
      const r = (Math.random() * 16) | 0;
      const v = ch === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  };

  const buildHoldState = useCallback((data, snapshot) => {
    const normalized = normalizeCouponHoldPayload(data);
    if (!normalized) {
      return null;
    }
    return {
      ...normalized,
      _draftSnapshot: snapshot
    };
  }, []);

  useLayoutEffect(() => {
    const stripeReturn = parseStripeReturnParams();
    if (
      stripeReturn.paymentIntentId &&
      typeof window !== "undefined" &&
      window.opener &&
      !window.opener.closed
    ) {
      setPopupReturnRelay({
        paymentIntentId: stripeReturn.paymentIntentId,
        redirectStatus: stripeReturn.redirectStatus
      });
      setCheckoutReady(true);
      return;
    }
    setPopupReturnRelay(null);

    restoredFromDraftRef.current = false;
    resumeAttemptedRef.current = false;
    setCheckoutReady(false);

    const dates = getEventBookableDates(event);
    if (!dates.length || !eventId || !checkoutUserId) {
      setCheckoutReady(true);
      return;
    }

    const draft = loadEventCheckoutDraft(eventId, checkoutUserId);
    if (!draft) {
      if (scheduleType === "single") {
        setSelectedDates([dates[0]]);
      } else {
        setSelectedDates([dates[0]]);
      }
      setCheckoutReady(true);
      return;
    }

    restoredFromDraftRef.current = true;
    const restoredDates = normalizeDateList(draft.selectedDates || []).filter((d) => dates.includes(d));
    const datesForCart = restoredDates.length ? restoredDates : normalizeDateList([dates[0]]);
    const levelsForDraft = getCheckoutTicketLevels(event);
    let cart = cartFromItems(levelsForDraft, draft.ticketItems);
    if (isReservedSeating(event)) {
      cart = createEmptyCart(levelsForDraft);
    } else if (cartTicketCount(cart) < 1 && draft.ticketCart && typeof draft.ticketCart === "object") {
      const fromMap = createEmptyCart(levelsForDraft);
      levelsForDraft.forEach((level) => {
        const qty = Number(draft.ticketCart[level.id]);
        if (Number.isFinite(qty) && qty > 0) {
          fromMap[level.id] = Math.min(50, Math.floor(qty));
        }
      });
      if (cartTicketCount(fromMap) > 0) {
        cart = fromMap;
      }
    }

    setSelectedDates(datesForCart);
    setTicketCart(cart);
    if (draft.firstName) {
      setFirstName(String(draft.firstName));
    } else if (draft.name) {
      const split = splitFullName(draft.name);
      setFirstName(split.firstName);
      setLastName(split.lastName);
    }
    if (draft.lastName) {
      setLastName(String(draft.lastName));
    }
    if (draft.email) {
      setEmail(String(draft.email));
    }
    if (draft.phone) {
      setPhone(String(draft.phone));
    }
    if (draft.couponCodeInput) {
      setCouponCodeInput(String(draft.couponCodeInput));
    }
    const returningFromStripe =
      stripeReturn.isPaymentReturn && stripeReturn.paymentIntentId && stripeReturn.redirectStatus;
    if (
      draft.step === "confirm" &&
      !returningFromStripe &&
      !describeUnavailableCartLines(levelsForDraft, cart)
    ) {
      setStep("confirm");
    }

    const snapshot = draft.holdSnapshot || {
      datesKey: datesKey(datesForCart),
      attendeeCount: cartTicketCount(cart),
      cartKey: JSON.stringify(cart)
    };

    if (draft.couponHold?.holdToken && draft.couponHold.holdKind !== "vendor") {
      skipHoldClearRef.current = 2;
      const hold = buildHoldState(draft.couponHold, snapshot) || {
        ...draft.couponHold,
        _draftSnapshot: snapshot
      };
      setCouponHold(hold);
      setCouponMessage(draft.couponMessage || hold.message || COUPON_HOLD_MESSAGE);
    }

    if (isReservedSeating(event) && draft.seatHold?.holdToken && draft.seatHold?.selectedSeats?.length) {
      const expiresMs =
        typeof draft.seatHold.expiresAt === "number"
          ? draft.seatHold.expiresAt
          : parseExpiresMs(draft.seatHold.expiresAt);
      if (expiresMs && expiresMs > Date.now()) {
        setSeatsioHoldToken(String(draft.seatHold.holdToken));
        setSeatingEventKey(String(draft.seatHold.eventKey || ""));
        setSelectedSeats(draft.seatHold.selectedSeats);
        setChartCategoryKeys(
          Array.isArray(draft.seatHold.chartCategoryKeys) ? draft.seatHold.chartCategoryKeys : []
        );
        setChartPricing(Array.isArray(draft.seatHold.chartPricing) ? draft.seatHold.chartPricing : []);
        setSeatHoldExpiresAt(expiresMs);
      }
    }

    setCheckoutReady(true);
  }, [eventId, checkoutUserId, event, scheduleType, buildHoldState]);

  useEffect(() => {
    if (!reservedSeating) {
      return undefined;
    }
    void import("./seating/GuestSeatSelectionModal");
    return undefined;
  }, [reservedSeating]);

  useEffect(() => {
    const dates = getEventBookableDates(event);
    if (!dates.length || restoredFromDraftRef.current || !eventId || !checkoutUserId) {
      return;
    }
    if (scheduleType === "single") {
      setSelectedDates([dates[0]]);
    } else {
      setSelectedDates([dates[0]]);
    }
  }, [event, scheduleType, eventId, checkoutUserId]);

  useEffect(() => {
    if (guestMode) {
      return;
    }
    const split = splitFullName(user?.name);
    setFirstName(split.firstName);
    setLastName(split.lastName);
    setEmail(String(user?.email || "").trim());
    setPhone(profileMobileOrEmpty(user?.mobile_number));
  }, [user, guestMode]);

  useEffect(() => {
    if (!eventId) {
      return;
    }
    const fromLink = resolveVendorCodeForEvent(eventId);
    if (!fromLink) {
      setVendorCodeLocked(false);
      // Do not keep manually typed codes — attribution is link-only.
      setVendorCodeInput("");
      setVendorSharePerks(null);
      return;
    }
    setVendorCodeInput(fromLink);
    setVendorCodeLocked(true);
  }, [eventId]);

  useEffect(() => {
    if (!eventId || !vendorCodeLocked || !vendorCodeInput) {
      setVendorSharePerks(null);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchVendorLinkPerks(eventId, vendorCodeInput);
        if (cancelled) {
          return;
        }
        const data = res?.data || null;
        if (!data?.active) {
          setVendorSharePerks(null);
          return;
        }
        setVendorSharePerks({
          link_discount_value: data.link_discount_value,
          link_discount_type: data.link_discount_type
        });
      } catch {
        if (!cancelled) {
          setVendorSharePerks(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId, vendorCodeInput, vendorCodeLocked]);

  useEffect(() => {
    if (reservedSeating) {
      setTicketCart(
        selectedSeats.length
          ? buildCartFromSelectedSeats(selectedSeats, paidLevels, chartCategoryKeys, chartPricing)
          : createEmptyCart(paidLevels)
      );
    }
  }, [reservedSeating, selectedSeats, paidLevels, chartCategoryKeys, chartPricing]);

  useEffect(() => {
    setSponsorCart((prev) => {
      const next = createEmptyCart(sponsorLevels);
      sponsorLevels.forEach((level) => {
        if (prev[level.id] != null) {
          next[level.id] = prev[level.id];
        }
      });
      return next;
    });
  }, [eventId, sponsorLevels]);

  const onSponsorCartChange = useCallback(
    (next) => {
      // General admission only — reserved sponsor comps use chart seats + bookAsSponsor toggle.
      setSponsorCart(next);
      if (cartTicketCount(next) > 0) {
        setTicketCart(createEmptyCart(paidLevels));
      }
    },
    [paidLevels]
  );

  const onPaidTicketCartChange = useCallback((next) => {
    setTicketCart(next);
    if (cartTicketCount(next) > 0) {
      setSponsorCart(createEmptyCart(sponsorLevels));
    }
  }, [sponsorLevels]);

  const checkoutCart = useMemo(() => {
    if (reservedSeating) {
      if (!selectedSeats.length) {
        return createEmptyCart(ticketLevels);
      }
      if (bookAsSponsor && canUseSponsorTickets && sponsorLevels.length) {
        const merged = createEmptyCart(ticketLevels);
        merged[sponsorLevels[0].id] = selectedSeats.length;
        return merged;
      }
      return buildCartFromSelectedSeats(selectedSeats, paidLevels, chartCategoryKeys, chartPricing);
    }
    const base = ticketCart;
    if (!canUseSponsorTickets) {
      return base;
    }
    const merged = { ...createEmptyCart(ticketLevels), ...base };
    sponsorLevels.forEach((level) => {
      merged[level.id] = Number(sponsorCart[level.id]) || 0;
    });
    return merged;
  }, [
    reservedSeating,
    selectedSeats,
    paidLevels,
    chartCategoryKeys,
    chartPricing,
    ticketCart,
    canUseSponsorTickets,
    ticketLevels,
    sponsorLevels,
    sponsorCart,
    bookAsSponsor
  ]);

  const cartProblem = useMemo(() => {
    if (reservedSeating) {
      return "";
    }
    return (
      describeUnavailableCartLines(paidLevels, ticketCart) ||
      describeUnavailableCartLines(sponsorLevels, sponsorCart)
    );
  }, [reservedSeating, paidLevels, ticketCart, sponsorLevels, sponsorCart]);

  useEffect(() => {
    if (!cartProblem || step !== "confirm" || submitting || paymentModalOpen) {
      return;
    }
    setError(cartProblem);
    setStep("form");
  }, [cartProblem, step, submitting, paymentModalOpen]);

  const sponsorTicketCount = useMemo(
    () => (canUseSponsorTickets ? cartTicketCount(sponsorCart) : 0),
    [canUseSponsorTickets, sponsorCart]
  );
  const reservedSponsorCheckout = reservedSeating && bookAsSponsor && canUseSponsorTickets;

  useEffect(() => {
    if (
      !checkoutReady ||
      !restoredFromDraftRef.current ||
      !couponHold?.holdToken ||
      !eventId ||
      !checkoutUserId ||
      (guestMode && guestCheckoutKey === "guest") ||
      resumeAttemptedRef.current
    ) {
      return;
    }
    resumeAttemptedRef.current = true;
    const token = couponHold.holdToken;
    const snapshot = couponHold._draftSnapshot;

    void (async () => {
      try {
        const resumePayload = {
          event_id: Number(eventId),
          hold_token: token,
          ticket_items: buildTicketItemsPayload(ticketLevels, checkoutCart)
        };
        const res = guestMode
          ? await resumeGuestEventCouponHold({
              ...resumePayload,
              email: email.trim()
            })
          : await resumeEventCouponHold(resumePayload);
        const data = res?.data || res;
        const hold = buildHoldState(data, snapshot);
        if (!hold || hold.holdKind === "vendor") {
          return;
        }
        skipHoldClearRef.current = 2;
        setCouponHold(hold);
        const code = data.couponCode || data.coupon_code;
        if (code) {
          setCouponCodeInput(String(code));
        }
        setCouponMessage(hold.message || COUPON_HOLD_MESSAGE);
      } catch (err) {
        setError(
          err?.response?.data?.message ||
            "Could not refresh your coupon hold. You can try Apply again or complete booking soon."
        );
      }
    })();
  }, [checkoutReady, couponHold?.holdToken, eventId, checkoutUserId, guestMode, guestCheckoutKey, email, buildHoldState, ticketLevels, checkoutCart]);

  const clearSeatHold = useCallback(
    async ({ expired = false } = {}) => {
      const token = seatsioHoldToken;
      const labels = selectedSeats.map((seat) => seat.label).filter(Boolean);
      const eventKey = seatingEventKey;
      if (token && eventKey && labels.length) {
        try {
          await releaseSeatsioHold(eventId, { eventKey, holdToken: token, labels });
        } catch (_err) {
          /* seats.io may already have released the hold */
        }
      }
      setSeatsioHoldToken("");
      setSelectedSeats([]);
      setSeatHoldExpiresAt(null);
      setSeatHoldCountdown("");
      setChartCategoryKeys([]);
      setChartPricing([]);
      setTicketCart(createEmptyCart(paidLevels));
      if (expired) {
        setError(`Your seat hold expired after ${SEATSIO_HOLD_MINUTES} minutes. Please select seats again.`);
      }
    },
    [
      seatsioHoldToken,
      selectedSeats,
      seatingEventKey,
      eventId,
      paidLevels
    ]
  );

  useEffect(() => {
    if (!seatHoldExpiresAt || !seatsioHoldToken) {
      setSeatHoldCountdown("");
      return undefined;
    }
    let expiredHandled = false;
    const tick = () => {
      const ms = seatHoldExpiresAt - Date.now();
      if (ms <= 0) {
        if (!expiredHandled) {
          expiredHandled = true;
          setSeatHoldCountdown("");
          void clearSeatHold({ expired: true });
        }
        return;
      }
      setSeatHoldCountdown(formatHoldCountdown(ms));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [seatHoldExpiresAt, seatsioHoldToken, clearSeatHold]);

  const openSeatSelectionModal = () => {
    setError("");
    setSeatModalOpen(true);
  };

  const contactName = useMemo(
    () => formatBookingContactName({ firstName, lastName }),
    [firstName, lastName]
  );

  const maxTickets = useMemo(
    () => (SHOW_SEAT_AVAILABILITY_UI ? maxTicketsForBooking(event) : 50),
    [event]
  );
  const seatBar = null;

  const totalDays = selectedDates.length;
  const awaitingSeatSelection = reservedSeating && !selectedSeats.length;
  const subtotalAmount = awaitingSeatSelection
    ? 0
    : computeCartSubtotal(ticketLevels, checkoutCart, totalDays);
  const sponsorOnlyCheckout = reservedSponsorCheckout || sponsorTicketCount > 0;
  const vendorCodeEnabled = toBoolFlag(event?.vendor_code_enabled, false);
  const vendorLinkActive =
    vendorCodeEnabled && vendorCodeLocked && Boolean(String(vendorCodeInput || "").trim()) && !sponsorOnlyCheckout;
  const vendorPerks = vendorLinkPerksFromShare(vendorSharePerks, event);
  const couponDiscountAmount = sponsorOnlyCheckout
    ? 0
    : couponHold
      ? Number(couponHold.discount || 0)
      : 0;
  const afterCouponAmount = Number(Math.max(0, subtotalAmount - couponDiscountAmount).toFixed(2));
  const vendorLinkDiscountAmount = computeVendorLinkFlatDiscount(afterCouponAmount, {
    active: vendorLinkActive,
    flatDiscount: vendorPerks.flatDiscount,
    flatDiscountType: vendorPerks.flatDiscountType,
    ticketCount: attendeeCount
  });
  const discountAmount = Number((couponDiscountAmount + vendorLinkDiscountAmount).toFixed(2));
  const vendorFeesWaived = vendorLinkActive && vendorPerks.waiveFees;
  const partnerPerksActive = vendorLinkActive && (vendorFeesWaived || vendorLinkDiscountAmount > 0);
  const {
    serviceFeeAmount,
    platformFeeAmount,
    totalAmount
  } = applyCheckoutFees({
    subtotalAmount,
    discountAmount,
    event,
    ticketCount: attendeeCount,
    // Complimentary sponsor comps, or partner-link fee waiver when attribution is locked.
    waiveFees: sponsorOnlyCheckout || vendorFeesWaived
  });
  // Strictly respect the event's coupon toggle — do not show the box just because
  // the organizer has active coupons that apply to other/all events.
  const couponsEnabled = toBoolFlag(event?.coupon_codes_enabled, true);
  const showCouponCheckout =
    couponsEnabled && attendeeCount > 0 && !reservedSponsorCheckout && sponsorTicketCount < 1;

  const isCouponHoldApplied = Boolean(couponHold?.holdToken);

  const sortedSelected = useMemo(() => normalizeDateList(selectedDates), [selectedDates]);
  const reservedSeatGroups = useMemo(() => {
    if (!selectedSeats.length) {
      return [];
    }
    if (reservedSponsorCheckout) {
      return [
        {
          levelId: "sponsor",
          levelName: "Sponsor",
          seatLabels: selectedSeats.map((seat) => seat.label).filter(Boolean)
        }
      ];
    }
    return groupSelectedSeatsForDisplay(selectedSeats, ticketLevels, chartCategoryKeys, chartPricing);
  }, [
    selectedSeats,
    ticketLevels,
    chartCategoryKeys,
    chartPricing,
    reservedSponsorCheckout
  ]);

  const gridLeftTitle = scheduleType === "single" ? "Date" : "Starts";
  const gridRightTitle = scheduleType === "single" ? "Time" : "Ends";
  const gridLeftValue = useMemo(() => {
    if (scheduleType === "single" && availableDates[0]) {
      return formatDateUS(availableDates[0]);
    }
    if (!sortedSelected.length) {
      return "—";
    }
    return formatDateUS(sortedSelected[0]);
  }, [scheduleType, availableDates, sortedSelected]);

  const gridRightValue = useMemo(() => {
    if (scheduleType === "single") {
      return formatTime12Hour(event?.event_time);
    }
    if (sortedSelected.length > 1) {
      return formatDateUS(sortedSelected[sortedSelected.length - 1]);
    }
    return "Pick another show date";
  }, [scheduleType, event?.event_time, sortedSelected]);

  const needsCardPayment = useMemo(() => requiresCardPayment(totalAmount), [totalAmount]);
  const showOrderPriceSummary = !awaitingSeatSelection && attendeeCount > 0;

  const clearCouponHold = useCallback(
    async (opts = {}) => {
      const token = opts.holdToken ?? couponHold?.holdToken;
      setCouponHold(null);
      setCouponMessage("");
      setHoldCountdown("");
      if (!opts.skipApi && token && eventId) {
        try {
          if (guestMode) {
            const guestEmail = String(email || "").trim();
            if (!guestEmail) {
              return;
            }
            await releaseGuestEventCouponHold({
              event_id: Number(eventId),
              hold_token: token,
              email: guestEmail
            });
          } else if (userId) {
            await releaseEventCouponHold({
              event_id: Number(eventId),
              hold_token: token
            });
          }
        } catch {
          /* hold may already be released or expired */
        }
      }
    },
    [couponHold?.holdToken, eventId, userId, guestMode, email]
  );

  const persistDraft = useCallback(
    (overrides = {}) => {
      if (!eventId || !checkoutUserId) {
        return;
      }
      const dates = normalizeDateList(overrides.selectedDates || selectedDates);
      const cart = overrides.ticketCart ?? ticketCart;
      const guests = cartTicketCount(cart);
      const hold = overrides.couponHold !== undefined ? overrides.couponHold : couponHold;
      const holdForStorage = hold
        ? (({ _draftSnapshot: _s, ...rest }) => rest)(hold)
        : null;
      const seatHoldForStorage =
        reservedSeating && selectedSeats.length && seatsioHoldToken
          ? {
              holdToken: seatsioHoldToken,
              eventKey: seatingEventKey,
              expiresAt: seatHoldExpiresAt,
              selectedSeats,
              chartCategoryKeys,
              chartPricing
            }
          : null;
      saveEventCheckoutDraft({
        eventId: Number(eventId),
        userId: checkoutUserId,
        selectedDates: dates,
        attendeeCount: guests,
        ticketItems: buildTicketItemsPayload(ticketLevels, cart),
        ticketCart: cart,
        firstName: overrides.firstName ?? firstName,
        lastName: overrides.lastName ?? lastName,
        name: overrides.name ?? contactName,
        email: overrides.email ?? email,
        phone: overrides.phone ?? phone,
        step: overrides.step ?? step,
        couponCodeInput: overrides.couponCodeInput ?? couponCodeInput,
        vendorCodeInput: overrides.vendorCodeInput ?? vendorCodeInput,
        couponMessage: overrides.couponMessage ?? couponMessage,
        couponHold: holdForStorage,
        seatHold: overrides.seatHold !== undefined ? overrides.seatHold : seatHoldForStorage,
        holdSnapshot: hold
          ? hold._draftSnapshot || {
              datesKey: datesKey(dates),
              attendeeCount: guests,
              cartKey: JSON.stringify(cart)
            }
          : null
      });
    },
    [
      ticketCart,
      ticketLevels,
      couponCodeInput,
      vendorCodeInput,
      couponHold,
      couponMessage,
      email,
      eventId,
      firstName,
      lastName,
      contactName,
      phone,
      selectedDates,
      step,
      checkoutUserId,
      reservedSeating,
      selectedSeats,
      seatsioHoldToken,
      seatingEventKey,
      seatHoldExpiresAt,
      chartCategoryKeys,
      chartPricing
    ]
  );

  useEffect(() => {
    if (!checkoutReady || !eventId || !checkoutUserId) {
      return;
    }
    persistDraft();
  }, [checkoutReady, eventId, checkoutUserId, persistDraft]);

  useEffect(() => {
    if (skipHoldClearRef.current > 0) {
      skipHoldClearRef.current -= 1;
      return;
    }
    if (!couponHold) {
      return;
    }
    const snap = couponHold._draftSnapshot;
    if (snap) {
      const currentKey = datesKey(selectedDates);
      const cartKey = JSON.stringify(ticketCart);
      if (snap.datesKey === currentKey && Number(snap.attendeeCount) === Number(attendeeCount)) {
        if (!snap.cartKey || snap.cartKey === cartKey) {
          return;
        }
      }
    }
    void clearCouponHold();
  }, [selectedDates, attendeeCount, ticketCart, clearCouponHold, couponHold]);

  useEffect(() => {
    const expiresAt = couponHold?.expiresAt;
    const holdToken = couponHold?.holdToken;
    if (!expiresAt || !holdToken) {
      setHoldCountdown("");
      return undefined;
    }
    let expiredHandled = false;
    const tick = () => {
      const ms = parseExpiresMs(expiresAt) - Date.now();
      if (ms <= 0) {
        if (!expiredHandled) {
          expiredHandled = true;
          setHoldCountdown("");
          void clearCouponHold({ holdToken }).then(() => {
            setError("Coupon hold expired. Apply the code again if you still want the discount.");
          });
        }
        return;
      }
      setHoldCountdown(formatHoldCountdown(ms));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [couponHold?.expiresAt, couponHold?.holdToken, clearCouponHold]);

  useEffect(() => {
    if (!guestMode || !couponHold?.holdToken) {
      return;
    }
    const normalized = String(email || "").trim().toLowerCase();
    if (
      guestCouponEmailRef.current &&
      normalized &&
      normalized !== guestCouponEmailRef.current
    ) {
      guestCouponEmailRef.current = "";
      void clearCouponHold();
    }
  }, [email, guestMode, couponHold?.holdToken, clearCouponHold]);

  useEffect(() => {
    if (couponsEnabled || !couponHold?.holdToken) {
      return;
    }
    void clearCouponHold();
  }, [couponsEnabled, couponHold?.holdToken, clearCouponHold]);

  const applyPromoCode = async (rawCode) => {
    if (!couponsEnabled) {
      setError("Coupon codes are not available for this event.");
      return;
    }
    setError("");
    setCouponMessage("");
    const emailTrim = email.trim();
    if (guestMode) {
      if (!emailTrim || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) {
        setError("Enter your email above before applying a coupon.");
        return;
      }
    } else if (!userId) {
      setError("Sign in to apply a coupon code.");
      return;
    }
    const msg = validateForm();
    if (msg) {
      setError(msg);
      return;
    }
    const code = String(rawCode || "").trim();
    if (!code) {
      setError("Enter a coupon code.");
      return;
    }
    if (subtotalAmount <= 0) {
      setError("Codes cannot be applied to free bookings.");
      return;
    }
    try {
      setCouponApplying(true);
      const couponPayload = {
        event_id: Number(eventId),
        coupon_code: code,
        attendee_count: attendeeCount,
        ticket_items: buildTicketItemsPayload(ticketLevels, checkoutCart),
        selected_dates: normalizeDateList(selectedDates),
        hold_token: couponHold?.holdToken || undefined
      };
      const res = guestMode
        ? await validateGuestEventCoupon({ ...couponPayload, email: emailTrim })
        : await validateEventCoupon(couponPayload);
      const data = res?.data || res;
      const snapshot = {
        datesKey: datesKey(selectedDates),
        attendeeCount,
        cartKey: JSON.stringify(checkoutCart)
      };
      const hold = buildHoldState(data, snapshot);
      if (!hold || hold.holdKind === "vendor") {
        setError("Could not apply this coupon.");
        return;
      }
      skipHoldClearRef.current = 2;
      setCouponHold(hold);
      setCouponCodeInput(hold.couponCode || code);
      if (guestMode) {
        guestCouponEmailRef.current = emailTrim.toLowerCase();
      }
      const message = hold.message || COUPON_HOLD_MESSAGE;
      setCouponMessage(message);
      saveEventCheckoutDraft({
        eventId: Number(eventId),
        userId: checkoutUserId,
        selectedDates: normalizeDateList(selectedDates),
        attendeeCount,
        ticketItems: buildTicketItemsPayload(ticketLevels, checkoutCart),
        ticketCart: checkoutCart,
        firstName,
        lastName,
        name: contactName,
        email,
        phone,
        step,
        couponCodeInput: hold.couponCode || code,
        vendorCodeInput,
        couponMessage: message,
        couponHold: (({ _draftSnapshot: _s, ...rest }) => rest)(hold),
        holdSnapshot: snapshot
      });
    } catch (err) {
      await clearCouponHold({ skipApi: true });
      setError(err?.response?.data?.message || "Could not apply this coupon.");
    } finally {
      setCouponApplying(false);
    }
  };

  const applyCoupon = async () => applyPromoCode(couponCodeInput);

  const validateForm = useCallback(() => {
    if (!availableDates.length) {
      return "This event has no dates you can book on Book My Tickets yet.";
    }
    if (!selectedDates.length) {
      return "Choose at least one show date.";
    }
    const invalid = selectedDates.find((d) => !availableDates.includes(d));
    if (invalid) {
      return "One of the dates you picked isn’t offered for this event.";
    }
    const ticketCap = maxTickets > 0 ? maxTickets : 50;
    if (!ticketLevels.length) {
      return "No ticket types are available to book for this event right now.";
    }
    if (reservedSeating) {
      if (!selectedSeats.length || !seatsioHoldToken) {
        return "Choose your seats on the seating chart.";
      }
    } else if (cartProblem) {
      return cartProblem;
    } else if (!Number.isFinite(attendeeCount) || attendeeCount < 1) {
      return "Select at least one ticket.";
    }
    if (attendeeCount > ticketCap) {
      return `You can book up to ${ticketCap} ticket${ticketCap === 1 ? "" : "s"} per order.`;
    }
    const nameCheck = validateBookingContactNames({ firstName, lastName });
    const emailTrim = email.trim();
    const phoneTrim = phone.trim();
    if (!nameCheck.ok) {
      return nameCheck.message;
    }
    if (guestMode || !userId) {
      if (!emailTrim || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) {
        return "Enter a valid email address.";
      }
    }
    if (!phoneTrim) {
      return "";
    }
    if (phoneTrim.length < 8) {
      return "Enter a valid phone number (at least 8 digits), or leave it blank.";
    }
    return "";
  }, [
    availableDates,
    attendeeCount,
    phone,
    selectedDates,
    maxTickets,
    ticketCart,
    cartProblem,
    ticketLevels.length,
    guestMode,
    firstName,
    reservedSeating,
    selectedSeats.length,
    seatsioHoldToken,
    lastName,
    email,
    userId
  ]);

  useEffect(() => {
    if (!paidLevels.length && !sponsorLevels.length) {
      return;
    }
    if (reservedSeating) {
      return;
    }
    setTicketCart((prev) => {
      const next = createEmptyCart(paidLevels);
      paidLevels.forEach((level) => {
        if (prev[level.id] != null) {
          next[level.id] = prev[level.id];
        }
      });
      return next;
    });
  }, [eventId, paidLevels, reservedSeating, sponsorLevels.length]);

  useEffect(() => {
    if (!canUseSponsorTickets) {
      setBookAsSponsor(false);
    }
  }, [canUseSponsorTickets]);

  const onContinueToConfirm = () => {
    setError("");
    const msg = validateForm();
    if (msg) {
      setError(msg);
      return;
    }
    if (couponCodeInput.trim() && !couponHold?.holdToken) {
      setError("Apply your coupon code before continuing, or remove it.");
      return;
    }
    setStep("confirm");
    scrollCheckoutPanelIntoView();
  };

  const finishBookingSuccess = useCallback(
    (data, sortedDates) => {
      const items = buildTicketItemsPayload(ticketLevels, checkoutCart).map((row) => {
        const level = ticketLevels.find((l) => l.id === row.level_id);
        return { level_id: row.level_id, level_name: level?.name, quantity: row.quantity };
      });
      if (eventId && items.length) {
        trackBookingCompleteTiers({ eventId, items });
      }

      const summary = buildBookingConfirmationPayload({
        data,
        event,
        email,
        totalAmount,
        subtotalAmount,
        discountAmount,
        couponCode: couponHold?.couponCode,
        totalDays,
        selectedDates: sortedDates,
        paidWithCard: needsCardPayment,
        attendeeCount
      });

      try {
        if (typeof window !== "undefined") {
          window.sessionStorage.setItem(BOOKING_CONFIRMED_STORAGE_KEY, JSON.stringify(summary));
        }
      } catch {
        // ignore session storage failures and continue navigation
      }

      setCouponHold(null);
      setPaymentModalOpen(false);
      setPaymentClientSecret("");
      setPaymentIntentId("");
      setPendingConfirmPiId("");
      setRepeatPurchasePrompt(false);
      checkoutAttemptIdRef.current = "";
      clearPendingStripePayment(eventId, checkoutUserId);
      clearStripeReturnParams();
      clearEventCheckoutDraft(eventId, checkoutUserId);
      navigate("/booking/confirmed", { replace: true, state: summary });
    },
    [
      attendeeCount,
      checkoutUserId,
      couponHold?.couponCode,
      discountAmount,
      email,
      event,
      eventId,
      navigate,
      needsCardPayment,
      subtotalAmount,
      checkoutCart,
      ticketLevels,
      totalAmount,
      totalDays
    ]
  );

  const onSubmitBooking = async ({ confirmRepeat = false } = {}) => {
    if (paymentStartLockRef.current || submitting || paymentModalOpen) {
      return;
    }
    if (pendingConfirmPiId) {
      await onPaymentSuccess(pendingConfirmPiId);
      return;
    }
    setError("");
    setRepeatPurchasePrompt(false);
    const msg = validateForm();
    if (msg) {
      setError(msg);
      setStep("form");
      return;
    }
    if (!guestMode && !userId) {
      setError("Sign in to complete your booking.");
      return;
    }
    const sortedDates = normalizeDateList(selectedDates);
    const payload = buildBookingPayload({
      eventId,
      levels: ticketLevels,
      ticketCart: checkoutCart,
      selectedDates: sortedDates,
      firstName,
      lastName,
      email,
      phone,
      couponHold: reservedSponsorCheckout ? null : couponHold,
      vendorCode: vendorCodeEnabled && vendorCodeLocked ? vendorCodeInput : "",
      reservedSeating,
      seatsioHoldToken,
      selectedSeats,
      chartCategoryKeys,
      chartPricing,
      bookAsSponsor: reservedSponsorCheckout
    });

    paymentStartLockRef.current = true;
    try {
      setSubmitting(true);

      if (!needsCardPayment) {
        const body = guestMode
          ? await createGuestBookingCheckout(payload)
          : await createBookingCheckout(payload);
        const data = body?.data || body;
        finishBookingSuccess(data, sortedDates);
        return;
      }

      if (!checkoutAttemptIdRef.current) {
        checkoutAttemptIdRef.current = newCheckoutAttemptId();
      }
      payload.checkout_attempt_id = checkoutAttemptIdRef.current;
      if (confirmRepeat) {
        payload.confirm_repeat_purchase = true;
      }

      const intentRes = guestMode
        ? await createGuestBookingPaymentIntent(payload)
        : await createBookingPaymentIntent(payload);
      const intent = intentRes?.data || intentRes;
      const pubKey =
        intent?.publishableKey ||
        import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ||
        "";
      if (!intent?.clientSecret || !pubKey) {
        setError("Payment could not be started. Please try again.");
        return;
      }
      setPaymentClientSecret(intent.clientSecret);
      setPaymentPublishableKey(pubKey);
      setPaymentIntentId(intent.paymentIntentId || "");
      if (guestMode && intent.checkoutAccessToken && intent.paymentIntentId) {
        saveGuestCheckoutAccessToken(intent.paymentIntentId, intent.checkoutAccessToken);
      }
      savePendingStripePayment(eventId, checkoutUserId, {
        paymentIntentId: intent.paymentIntentId,
        checkoutAccessToken: intent.checkoutAccessToken || null,
        returnUrl: buildStripeReturnUrl(eventId)
      });
      setPaymentModalOpen(true);
    } catch (err) {
      const apiMessage = err?.response?.data?.message;
      const details = err?.response?.data?.details;
      setError(apiMessage || `We couldn’t start checkout on ${BRAND_NAME}. Please try again.`);
      if (details?.code === "PAYMENT_PROCESSING" && details.paymentIntentId) {
        setPendingConfirmPiId(details.paymentIntentId);
      } else if (details?.code === "REPEAT_PURCHASE") {
        setRepeatPurchasePrompt(true);
      } else if (err?.response?.status === 409) {
        // Allow a fresh attempt id after a hard failure (e.g. already paid / validation).
        checkoutAttemptIdRef.current = "";
      }
    } finally {
      setSubmitting(false);
      paymentStartLockRef.current = false;
    }
  };

  const onPaymentSuccess = useCallback(
    async (piId) => {
      setError("");
      try {
        setSubmitting(true);
        const sortedDates = normalizeDateList(selectedDates);
        let confirmFn = confirmBookingPayment;
        if (guestMode) {
          const accessToken =
            loadGuestCheckoutAccessToken(piId) ||
            loadPendingStripePayment(eventId, checkoutUserId)?.checkoutAccessToken ||
            "";
          if (!accessToken) {
            throw Object.assign(new Error("Missing checkout access token"), {
              response: {
                status: 403,
                data: {
                  message:
                    "We could not securely confirm this guest payment. Please restart checkout — if you were charged, contact support with your receipt."
                }
              }
            });
          }
          confirmFn = (id) => confirmGuestBookingPayment(id, accessToken);
        }
        const body = await confirmBookingPaymentWithRetry(confirmFn, piId);
        const data = body?.data || body;
        clearGuestCheckoutAccessToken(piId);
        clearPendingStripePayment(eventId, checkoutUserId);
        finishBookingSuccess(data, sortedDates);
      } catch (err) {
        const apiMessage = err?.response?.data?.message;
        const status = err?.response?.status;
        const notCompleted =
          err?.response?.data?.details?.code === "PAYMENT_NOT_COMPLETED" || status === 403;
        if (notCompleted) {
          setPendingConfirmPiId("");
          checkoutAttemptIdRef.current = "";
          setError(apiMessage || "Payment was not completed. Please try again.");
        } else {
          setPendingConfirmPiId(piId);
          setError(
            `${apiMessage || "We could not confirm your booking yet."} Do not pay again — tap “Retry confirmation”, or contact ${BRAND_SUPPORT_EMAIL} with your receipt.`
          );
        }
        setPaymentModalOpen(false);
        setStep("confirm");
      } finally {
        setSubmitting(false);
        setCompletingPaymentReturn(false);
      }
    },
    [selectedDates, finishBookingSuccess, guestMode, eventId, checkoutUserId]
  );

  const handleStripePaymentReturn = useCallback(
    async (piId, redirectStatus) => {
      if (!piId || paymentReturnHandledRef.current) {
        return;
      }
      paymentReturnHandledRef.current = true;
      clearStripeReturnParams();
      setPaymentModalOpen(false);
      setPaymentClientSecret("");

      if (redirectStatus && redirectStatus !== "succeeded") {
        setCompletingPaymentReturn(false);
        setError("Payment was not completed. Please try again.");
        setStep("confirm");
        return;
      }

      setCompletingPaymentReturn(true);
      setError("");
      await onPaymentSuccess(piId);
    },
    [onPaymentSuccess]
  );

  useEffect(() => {
    const handler = (event) => {
      if (event.origin !== window.location.origin) {
        return;
      }
      if (event.data?.type !== STRIPE_PAYMENT_MESSAGE) {
        return;
      }
      void handleStripePaymentReturn(event.data.paymentIntentId, event.data.redirectStatus);
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [handleStripePaymentReturn]);

  useEffect(() => {
    const stripeReturn = parseStripeReturnParams();
    if (!stripeReturn.isPaymentReturn || !stripeReturn.paymentIntentId || paymentReturnHandledRef.current) {
      return;
    }
    if (popupReturnRelay) {
      return;
    }
    if (
      stripeReturn.eventIdFromUrl != null &&
      eventId != null &&
      Number(stripeReturn.eventIdFromUrl) !== Number(eventId)
    ) {
      return;
    }
    if (typeof window !== "undefined" && window.opener && !window.opener.closed) {
      return;
    }
    void handleStripePaymentReturn(
      stripeReturn.paymentIntentId,
      stripeReturn.redirectStatus || "succeeded"
    );
  }, [eventId, popupReturnRelay, handleStripePaymentReturn]);

  const onPaymentModalClose = () => {
    if (submitting) {
      return;
    }
    const abandonPiId = paymentIntentId;
    setPaymentModalOpen(false);
    setPaymentClientSecret("");
    setPaymentIntentId("");
    // New attempt id on the next "Pay" so we do not reuse a canceled PI via Stripe idempotency.
    checkoutAttemptIdRef.current = "";
    const pending = loadPendingStripePayment(eventId, checkoutUserId);
    clearPendingStripePayment(eventId, checkoutUserId);
    const notCompletedMessage =
      "Payment was not completed. Your tickets are not booked yet — try again when you are ready.";
    if (!abandonPiId) {
      setError(notCompletedMessage);
      return;
    }
    setError("");
    let cancelFn = cancelBookingPayment;
    if (guestMode) {
      const accessToken =
        loadGuestCheckoutAccessToken(abandonPiId) || pending?.checkoutAccessToken || "";
      cancelFn = (id) => cancelGuestBookingPayment(id, accessToken);
    }
    void cancelFn(abandonPiId)
      .then((res) => {
        const reason = (res?.data || res)?.reason;
        if (reason === "stripe_succeeded" || reason === "already_succeeded") {
          // Keep access token — confirm still needs it.
          void onPaymentSuccess(abandonPiId);
          return;
        }
        clearGuestCheckoutAccessToken(abandonPiId);
        if (reason === "processing") {
          setPendingConfirmPiId(abandonPiId);
          setError(
            "Your payment is still processing. Do not pay again — tap “Retry confirmation” in a moment."
          );
          return;
        }
        setError(notCompletedMessage);
      })
      .catch(() => {
        clearGuestCheckoutAccessToken(abandonPiId);
        setError(notCompletedMessage);
      });
  };

  const primaryActionRef = useRef(null);
  const [pinCheckoutAction, setPinCheckoutAction] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1023px)");
    let frame = 0;
    const update = () => {
      const node = primaryActionRef.current;
      if (!node || !media.matches || paymentModalOpen) {
        setPinCheckoutAction(false);
        return;
      }
      const buttonBox = node.getBoundingClientRect();
      const checkout = document.getElementById("event-ticket-checkout");
      const checkoutBox = checkout ? checkout.getBoundingClientRect() : null;
      // Reserve space for bottom nav (~4rem) + sticky CTA so “visible” means usable, not covered.
      const chromeBottom = 140;
      const chromeTop = 96;
      const buttonVisible =
        buttonBox.bottom > chromeTop && buttonBox.top < window.innerHeight - chromeBottom;
      const checkoutVisible = checkoutBox
        ? checkoutBox.bottom > chromeTop && checkoutBox.top < window.innerHeight - 48
        : false;
      setPinCheckoutAction(checkoutVisible && !buttonVisible);
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    media.addEventListener?.("change", update);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      media.removeEventListener?.("change", update);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [step, paymentModalOpen]);

  const phoneCheckoutAction = pinCheckoutAction ? (
    <div
      className="fixed inset-x-0 z-[46] px-3 lg:hidden"
      style={{ bottom: "calc(4rem + env(safe-area-inset-bottom))" }}
    >
      <div className="mx-auto flex w-full max-w-lg min-w-0 items-center gap-3 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 shadow-soft backdrop-blur">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
            {attendeeCount > 0 ? `${attendeeCount} ticket${attendeeCount === 1 ? "" : "s"}` : "Tickets"}
          </p>
          <p className="truncate text-sm font-semibold tabular-nums text-slate-900">
            {attendeeCount > 0 ? formatCheckoutCurrency(totalAmount) : "Add tickets to continue"}
          </p>
        </div>
        <button
          type="button"
          disabled={
            (step === "confirm" && (submitting || paymentModalOpen)) ||
            (step !== "confirm" && (attendeeCount <= 0 || Boolean(cartProblem)))
          }
          onClick={() => {
            if (step === "confirm") {
              void onSubmitBooking();
              return;
            }
            onContinueToConfirm();
          }}
          className="inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-[#E31C5F] px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          {step === "confirm"
            ? submitting || paymentModalOpen
              ? needsCardPayment
                ? paymentModalOpen
                  ? "Complete payment…"
                  : "Starting…"
                : "Saving…"
              : needsCardPayment
                ? pendingConfirmPiId
                  ? "Retry confirmation"
                  : "Pay & confirm"
                : "Confirm"
            : "Continue"}
        </button>
      </div>
    </div>
  ) : null;

  if (popupReturnRelay?.paymentIntentId) {
    return (
      <StripePaymentReturnRelay
        paymentIntentId={popupReturnRelay.paymentIntentId}
        redirectStatus={popupReturnRelay.redirectStatus}
      />
    );
  }

  if (completingPaymentReturn) {
    return (
      <CheckoutCard pill="Confirming payment">
        <div className="py-10 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-slate-200 border-t-[#E31C5F]" />
          <p className="mt-4 text-sm font-medium text-slate-800">Confirming your payment and booking…</p>
        </div>
      </CheckoutCard>
    );
  }

  if (eventHasEnded || (!availableDates.length && getEventAvailableDates(event).length > 0)) {
    return <PastEventTicketsNotice />;
  }

  if (!acceptsBookings) {
    return (
      <CheckoutCard pill="Ticket sales">
        <div className="space-y-2 py-4 text-center">
          <p className="text-base font-semibold text-slate-900">Ticket sales are paused</p>
          <p className="text-sm leading-relaxed text-slate-600">
            Tickets aren’t on sale for this event right now. You’re welcome to check back later, or reach out to
            the organizer if you have questions.
          </p>
        </div>
      </CheckoutCard>
    );
  }

  if (!availableDates.length) {
    return (
      <CheckoutCard pill={`${BRAND_NAME} · booking`}>
        <p className="text-center text-sm text-slate-600">
          This event doesn’t have any bookable show dates on {BRAND_NAME} yet. Check back later or contact the organizer.
        </p>
      </CheckoutCard>
    );
  }

  if (step === "confirm") {
    return (
      <>
      {paymentModalOpen ? (
        <Suspense fallback={null}>
          <StripePaymentModal
            open={paymentModalOpen}
            clientSecret={paymentClientSecret}
            publishableKey={paymentPublishableKey}
            paymentIntentId={paymentIntentId}
            eventId={eventId}
            totalLabel={formatCheckoutCurrency(totalAmount)}
            onClose={onPaymentModalClose}
            onError={(msg) => setError(msg)}
            onSuccess={(piId) => void onPaymentSuccess(piId)}
          />
        </Suspense>
      ) : null}
      <CheckoutCard pill="Review your booking" seatBar={seatBar}>
        <div className="mb-5 space-y-3">
          <OrderPriceSummary
            subtotal={subtotalAmount}
            discount={discountAmount}
            couponDiscount={couponDiscountAmount}
            vendorDiscount={vendorLinkDiscountAmount}
            serviceFee={serviceFeeAmount}
            platformFee={platformFeeAmount}
            total={totalAmount}
            ticketCount={attendeeCount}
            showDays={totalDays}
            couponCode={couponHold?.couponCode || ""}
            feesWaived={vendorFeesWaived}
            partnerPerksActive={partnerPerksActive}
          />
          {vendorCodeLocked && vendorCodeInput.trim() ? (
            <p
              className={`text-xs font-semibold ${
                partnerPerksActive ? "vendor-perk-chip text-emerald-800" : "text-emerald-800"
              }`}
            >
              {partnerPerksActive ? "Partner link perks applied" : "Partner referral applied"}
            </p>
          ) : null}
          <p className="text-sm text-slate-600">
            {needsCardPayment
              ? `You will pay ${formatCheckoutCurrency(totalAmount)} securely with Stripe in a popup on this page.`
              : reservedSponsorCheckout
                ? "These seats will be confirmed as free sponsor tickets. No payment is required."
                : "No card payment is required for this booking total."}
          </p>
        </div>

        <div className="mb-4 overflow-hidden rounded-xl border border-slate-300 bg-white">
          <div className="space-y-2 p-3.5 text-sm text-slate-700">
            <p>
              <span className="text-slate-500">Show dates: </span>
              {normalizeDateList(selectedDates)
                .map((d) => formatDateUS(d))
                .join(", ")}
            </p>
            <div>
              <span className="text-slate-500">Tickets: </span>
              <ul className="mt-1 space-y-1">
                {reservedSeating && selectedSeats.length
                  ? reservedSeatGroups.map((group) => (
                      <li key={group.levelId}>
                        <span className="font-medium text-slate-800">
                          {group.levelName} × {group.seatLabels.length}
                        </span>
                        <span className="block text-xs text-slate-600">{group.seatLabels.join(", ")}</span>
                        {reservedSponsorCheckout ? (
                          <span className="mt-1 block text-xs font-medium text-emerald-800">
                            Free sponsor / guest tickets
                          </span>
                        ) : null}
                      </li>
                    ))
                  : buildTicketItemsPayload(ticketLevels, checkoutCart).map((row) => {
                      const level = ticketLevels.find((l) => l.id === row.level_id);
                      return (
                        <li key={row.level_id}>
                          {level?.name || "Ticket"} × {row.quantity}
                        </li>
                      );
                    })}
              </ul>
            </div>
            {reservedSeating && seatHoldCountdown ? (
              <p className="text-xs font-medium text-amber-800">Seats held for {seatHoldCountdown}</p>
            ) : null}
            <p>
              <span className="text-slate-500">Contact: </span>
              {contactName || "—"} · {email || "—"}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 lg:flex-row lg:gap-3">
          <button
            type="button"
            onClick={() => setStep("form")}
            className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full border border-slate-300 bg-white py-3.5 text-center text-base font-semibold text-slate-900 transition hover:bg-slate-50 lg:min-h-0"
          >
            Edit details
          </button>
          <button
            ref={primaryActionRef}
            type="button"
            disabled={submitting || paymentModalOpen}
            onClick={() => void onSubmitBooking()}
            className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-[#E31C5F] py-3.5 text-center text-base font-semibold text-white transition hover:bg-[#D70466] disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-0"
          >
            {submitting || paymentModalOpen
              ? needsCardPayment
                ? paymentModalOpen
                  ? "Complete payment…"
                  : "Starting…"
                : "Saving…"
              : needsCardPayment
                ? pendingConfirmPiId
                  ? "Retry confirmation"
                  : "Pay & confirm"
                : "Confirm booking"}
          </button>
        </div>

        {error ? <p className="mt-3 text-center text-sm font-medium text-rose-700">{error}</p> : null}
        {repeatPurchasePrompt && !submitting && !paymentModalOpen ? (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={() => void onSubmitBooking({ confirmRepeat: true })}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-900 transition hover:bg-slate-50"
            >
              Yes, buy another order
            </button>
          </div>
        ) : null}
        <p className="mt-3 text-center text-xs text-slate-600">
          {needsCardPayment
            ? "Your card is charged only after you complete payment in the secure popup."
            : `No card charge on ${BRAND_NAME} for this booking.`}
        </p>
      </CheckoutCard>
      {phoneCheckoutAction}
      </>
    );
  }

  return (
    <>
    <CheckoutCard seatBar={seatBar}>
      {showOrderPriceSummary ? (
        <div className="mb-5">
          <OrderPriceSummary
            subtotal={subtotalAmount}
            discount={discountAmount}
            couponDiscount={couponDiscountAmount}
            vendorDiscount={vendorLinkDiscountAmount}
            serviceFee={serviceFeeAmount}
            platformFee={platformFeeAmount}
            total={totalAmount}
            ticketCount={attendeeCount}
            showDays={totalDays}
            couponCode={couponHold?.couponCode || ""}
            feesWaived={vendorFeesWaived}
            partnerPerksActive={partnerPerksActive}
            seatGroups={reservedSeating ? reservedSeatGroups : null}
            holdCountdown={reservedSeating ? seatHoldCountdown : ""}
            onClearSeats={
              reservedSeating && selectedSeats.length
                ? () => void clearSeatHold()
                : null
            }
          />
        </div>
      ) : null}

      <div className="mb-4 overflow-hidden rounded-xl border border-slate-300">
        <div className="grid grid-cols-2 divide-x divide-slate-300">
          <div className="bg-white p-3.5">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-900 lg:text-[10px]">{gridLeftTitle}</p>
            <p className="mt-1 text-sm font-medium text-slate-900">{gridLeftValue}</p>
          </div>
          <div className="bg-white p-3.5">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-900 lg:text-[10px]">{gridRightTitle}</p>
            <p
              className={`mt-1 text-sm font-medium ${
                scheduleType !== "single" && sortedSelected.length <= 1 ? "text-slate-500" : "text-slate-900"
              }`}
            >
              {gridRightValue}
            </p>
          </div>
        </div>
        <div className="border-t border-slate-200/90 bg-gradient-to-b from-slate-100/60 via-white to-amber-50/30 px-3.5 pb-3.5 pt-4">
          {reservedSeating ? (
            <div className="space-y-3">
              {paidLevels.length || (canUseSponsorTickets && sponsorLevels.length) ? (
                <button
                  type="button"
                  onClick={() => {
                    openSeatSelectionModal();
                  }}
                  className={`inline-flex w-full min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition ${
                    selectedSeats.length
                      ? "border border-emerald-300 bg-emerald-50 text-emerald-900 hover:border-emerald-400 hover:bg-emerald-100/80"
                      : "border border-transparent bg-gradient-to-r from-[#E31C5F] to-[#F43F7A] text-white shadow-sm shadow-rose-200/70 hover:from-[#D70466] hover:to-[#E31C5F]"
                  }`}
                >
                  <Armchair className="h-4 w-4 shrink-0" strokeWidth={2.25} aria-hidden />
                  {selectedSeats.length ? "Change seats on chart" : "Choose seats on chart"}
                </button>
              ) : null}
              {selectedSeats.length && reservedSponsorCheckout ? (
                <EventTicketCart
                  eventId={eventId}
                  levels={sponsorLevels}
                  cart={checkoutCart}
                  totalDays={totalDays}
                  selectionMode="chart"
                />
              ) : paidLevels.length ? (
                <EventTicketCart
                  eventId={eventId}
                  levels={paidLevels}
                  cart={checkoutCart}
                  totalDays={totalDays}
                  selectionMode="chart"
                />
              ) : null}
              {canUseSponsorTickets && sponsorLevels.length ? (
                <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-3">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={bookAsSponsor}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setBookAsSponsor(next);
                        if (next && couponHold?.holdToken) {
                          void clearCouponHold();
                        }
                      }}
                      className="mt-1 h-4 w-4 rounded border-emerald-400 text-emerald-700 focus:ring-emerald-500"
                    />
                    <span>
                      <span className="block text-sm font-semibold text-emerald-950">
                        Issue these seats as free sponsor tickets
                      </span>
                      <span className="mt-1 block text-xs text-emerald-900/80">
                        Choose seats on the chart as usual. We’ll confirm them for your sponsors or partners at no
                        charge.
                      </span>
                    </span>
                  </label>
                </div>
              ) : null}
              {!paidLevels.length && !(canUseSponsorTickets && sponsorLevels.length) ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-4 text-center text-sm text-amber-900">
                  No ticket types are available to book right now. Sale periods may have ended for all tiers.
                </p>
              ) : null}
            </div>
          ) : paidLevels.length || (canUseSponsorTickets && sponsorLevels.length) ? (
            <>
              {paidLevels.length ? (
                <EventTicketCart
                  eventId={eventId}
                  levels={paidLevels}
                  cart={ticketCart}
                  onChange={onPaidTicketCartChange}
                  totalDays={totalDays}
                  maxTickets={maxTickets > 0 ? maxTickets : 50}
                />
              ) : null}
              {canUseSponsorTickets && sponsorLevels.length ? (
                <div className="mt-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-3">
                  <p className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-emerald-800 lg:text-[10px]">
                    Sponsor &amp; guest tickets
                  </p>
                  <p className="mb-3 text-xs text-emerald-900/80">
                    Give free entry to sponsors, partners, or VIP guests. This option is only visible to you.
                  </p>
                  <EventTicketCart
                    eventId={eventId}
                    levels={sponsorLevels}
                    cart={sponsorCart}
                    onChange={onSponsorCartChange}
                    totalDays={totalDays}
                    maxTickets={maxTickets > 0 ? maxTickets : 50}
                  />
                </div>
              ) : null}
              {cartProblem ? (
                <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-center text-xs font-semibold text-rose-800">
                  {cartProblem}
                </p>
              ) : null}
              <p className="mt-3 text-center text-xs font-medium text-slate-500 lg:text-[11px]">Max 50 tickets per order</p>
            </>
          ) : (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-4 text-center text-sm text-amber-900">
              No ticket types are available to book right now. Sale periods may have ended for all tiers.
            </p>
          )}
        </div>
      </div>

      {scheduleType !== "single" ? (
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Choose show dates</p>
          <p className="mt-0.5 text-xs text-slate-500">Pricing is per ticket, for each day you select.</p>
          <div className="mt-2 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2">
            {availableDates.map((d) => (
              <label
                key={d}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={selectedDates.includes(d)}
                  onChange={() => setSelectedDates((prev) => toggleDateInList(prev, d))}
                  className="h-5 w-5 shrink-0 rounded border-slate-300 text-rose-600 focus:ring-rose-500 lg:h-4 lg:w-4"
                />
                <span>{formatDateUS(d)}</span>
              </label>
            ))}
          </div>
        </div>
      ) : null}

      <div className="mb-4 grid gap-3 lg:grid-cols-2">
        <div>
          <label className="text-xs font-bold uppercase tracking-wide text-slate-600 lg:text-[10px]">
            First name <span className="text-rose-600">*</span>
          </label>
          <input
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            onFocus={scrollPhoneFieldIntoView}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none ring-0 transition focus:border-slate-900"
            autoComplete="given-name"
            required
          />
        </div>
        <div>
          <label className="text-xs font-bold uppercase tracking-wide text-slate-600 lg:text-[10px]">
            Last name <span className="text-rose-600">*</span>
          </label>
          <input
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            onFocus={scrollPhoneFieldIntoView}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none ring-0 transition focus:border-slate-900"
            autoComplete="family-name"
            required
          />
        </div>
        <div className="lg:col-span-2 lg:grid lg:grid-cols-2 lg:gap-3">
          <div>
            <label className="text-xs font-bold uppercase tracking-wide text-slate-600 lg:text-[10px]">
              Email <span className="text-rose-600">*</span>
            </label>
            <input
              type="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onFocus={scrollPhoneFieldIntoView}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900"
              autoComplete="email"
              required
            />
          </div>
          <div className="mt-3 lg:mt-0">
            <label className="text-xs font-bold uppercase tracking-wide text-slate-600 lg:text-[10px]">
              Phone
            </label>
            <input
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              onFocus={scrollPhoneFieldIntoView}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900"
              placeholder="Mobile number (optional)"
              autoComplete="tel"
            />
          </div>
        </div>
      </div>

      {!showCouponCheckout ? null : (
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50/90 p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-600 lg:text-[10px]">Coupon code</p>
          {guestMode ? (
            <p className="mt-1 text-xs text-slate-500">
              Enter your email above first, then apply your promo code here.
            </p>
          ) : null}
          <div className="mt-2 flex gap-2">
            <input
              value={couponCodeInput}
              onChange={(e) => {
                setCouponCodeInput(e.target.value.toUpperCase());
                if (couponHold) void clearCouponHold();
              }}
              onFocus={scrollPhoneFieldIntoView}
              maxLength={20}
              placeholder="SAVE20"
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm uppercase lg:min-h-0"
            />
            <button
              type="button"
              disabled={couponApplying || !couponCodeInput.trim()}
              onClick={() => void applyCoupon()}
              className="inline-flex h-11 shrink-0 items-center rounded-full bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50 lg:rounded-lg"
            >
              {couponApplying ? "..." : "Apply"}
            </button>
          </div>
          {isCouponHoldApplied && couponHold?.holdToken ? (
            <div className="mt-2 space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-emerald-700">{couponMessage}</span>
                <button
                  type="button"
                  onClick={() => void clearCouponHold()}
                  className="inline-flex min-h-11 items-center font-semibold text-slate-600 hover:text-slate-900 lg:min-h-0"
                >
                  Remove
                </button>
              </div>
              {holdCountdown ? (
                <p className="font-semibold tabular-nums text-amber-800">
                  Reserved for {holdCountdown}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-500 lg:text-[11px]">
              Reserved for {COUPON_HOLD_MINUTES} minutes after you apply.
            </p>
          )}
        </div>
      )}

      <button
        ref={primaryActionRef}
        type="button"
        disabled={attendeeCount <= 0 || Boolean(cartProblem)}
        onClick={onContinueToConfirm}
        className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[#E31C5F] py-3.5 text-center text-base font-semibold text-white transition hover:bg-[#D70466] disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-0"
      >
        Book tickets
      </button>

      {error ? <p className="mt-3 text-center text-sm font-medium text-rose-700">{error}</p> : null}
    </CheckoutCard>
    {seatModalOpen ? (
      <Suspense fallback={null}>
        <GuestSeatSelectionModal
          open={seatModalOpen}
          onClose={() => setSeatModalOpen(false)}
          eventId={eventId}
          eventTitle={event?.title}
          maxSeats={maxTickets > 0 ? maxTickets : 20}
          totalDays={totalDays}
          initialSelectedSeats={selectedSeats}
          existingHoldToken={seatsioHoldToken}
          existingEventKey={seatingEventKey}
          onConfirm={({ holdToken, selectedSeats: seats, eventKey, chartCategoryKeys: categoryKeys, chartPricing: pricing, holdExpiresAt }) => {
            setSeatsioHoldToken(holdToken);
            setSelectedSeats(seats);
            setSeatHoldExpiresAt((prev) => {
              if (prev && prev > Date.now()) {
                return prev;
              }
              const fromApi = parseExpiresMs(holdExpiresAt);
              if (fromApi && fromApi > Date.now()) {
                return fromApi;
              }
              return seatHoldExpiresAtFromNow();
            });
            setSeatingEventKey(eventKey || "");
            setChartCategoryKeys(Array.isArray(categoryKeys) ? categoryKeys : []);
            setChartPricing(Array.isArray(pricing) ? pricing : []);
            setSeatModalOpen(false);
          }}
        />
      </Suspense>
    ) : null}
    {phoneCheckoutAction}
  </>
  );
}










