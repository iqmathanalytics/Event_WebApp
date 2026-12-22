import { forwardRef, lazy, Suspense, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { createPortal } from "react-dom";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { FiCalendar, FiInfo, FiMapPin } from "react-icons/fi";
import { GitBranch, LayoutGrid } from "lucide-react";
import { createEvent, deleteEvent, fetchMyEvents, updateEvent } from "../services/eventService";
import { fetchOrganizerBookings } from "../services/bookingService";
import { categories } from "../utils/filterOptions";
import { formatCurrency, formatDateUS } from "../utils/format";
import { eventDetailPath } from "../utils/listingPaths";
import { getEventAvailableDates, getEventSortDate } from "../utils/eventSchedule";
import { normalizeEventTicketSalesMode, resolveEventTicketSalesMode } from "../utils/eventTicketSalesMode";
import AirbnbDatePickerPanel from "../components/AirbnbDatePickerPanel";
import FilterPopupField from "../components/FilterPopupField";
import OrganizerSidebar from "../components/OrganizerSidebar";
import useCityFilter from "../hooks/useCityFilter";
import useAuth from "../hooks/useAuth";
import { useRouteContentReady } from "../context/RouteContentReadyContext";
import CloudinaryImageInput from "../components/CloudinaryImageInput";
import RichTextEditor from "../components/RichTextEditor";
import { LISTING_BANNER_IMAGE_HINT } from "../constants/listingImageGuide";
import { isRichTextEmpty } from "../utils/richText";
import PostSubmitFeedbackDialog from "../components/PostSubmitFeedbackDialog";
import WorkspaceTabSwitchLoader from "../components/WorkspaceTabSwitchLoader";
import ScrollableTableFrame from "../components/ScrollableTableFrame";
import OrganizerCouponsPanel from "../components/OrganizerCouponsPanel";
import OrganizerCheckInPanel from "../components/OrganizerCheckInPanel";
import EventAnalyticsSharePanel from "../components/EventAnalyticsSharePanel";
import SharedAnalyticsList from "../components/SharedAnalyticsList";
import VendorWorkspacePanel from "../components/VendorWorkspacePanel";
import OrganizerInterestPanel from "../components/OrganizerInterestPanel";
import OrganizerSeatingChannelsModal from "../components/seating/OrganizerSeatingChannelsModal";
import OrganizerSeatingDesignerModal from "../components/seating/OrganizerSeatingDesignerModal";
import SeatingSideToast from "../components/seating/SeatingSideToast";
import { SEATING_MODES, normalizeSeatingMode } from "../utils/seatingMode";
import { acceptAnalyticsInvite } from "../services/organizerAnalyticsService";
const OrganizerInsightsPanel = lazy(() => import("../components/OrganizerInsightsPanel"));
import EventTicketLevelsEditor from "../components/EventTicketLevelsEditor";
import {
  parseTicketLevelsFromEvent,
  serializeTicketLevelsForApi,
  ticketLevelsToFormRows
} from "../utils/eventTicketLevels";
import { MAX_PROMO_VIDEOS, normalizeYoutubePromoUrl, parsePromoVideoUrlsForForm } from "../utils/youtubeVideo";
import { parseGalleryImageUrls } from "../utils/eventGallery";

const initialForm = {
  title: "",
  description: "",
  schedule_type: "single",
  event_date: "",
  event_start_date: "",
  event_end_date: "",
  event_dates: [],
  event_time: "",
  venue_name: "",
  venue_address: "",
  google_maps_link: "",
  city_id: "",
  category_id: "",
  ticket_sales_mode: "external",
  total_seats: "",
  ticket_link: "",
  price: "",
  image_url: "",
  gallery_image_urls: [],
  promo_video_urls: [],
  duration_hours: "",
  duration_minutes: "",
  age_limit: "All Ages",
  languages: "",
  genres: "",
  event_highlights: [],
  is_yay_deal_event: false,
  deal_event_discount_code: "",
  show_on_events_page: true,
  sold_out: false,
  pre_sale: false,
  pre_sale_city_ids: [],
  service_fee_enabled: false,
  service_fee_type: "percent",
  service_fee_value: "",
  platform_fee_enabled: false,
  platform_fee_type: "percent",
  platform_fee_value: "",
  coupon_codes_enabled: true,
  vendor_code_enabled: false,
  vendor_code: "",
  vendor_discount_type: "percent",
  vendor_discount_value: "",
  sponsor_inquiry_enabled: false,
  influencer_partner_enabled: false,
  sponsor_contact_email: "",
  sponsor_contact_phone: "",
  influencer_partner_contact_email: "",
  influencer_partner_contact_phone: "",
  sponsor_tickets_enabled: false,
  ticket_levels: [],
  ticket_tiers_sort: "price_asc",
  seating_mode: SEATING_MODES.GENERAL,
  pending_seatsio_chart_key: ""
};

const FORM_TOAST_MS = 3000;

/**
 * Use the checked `ticket_sales_mode` radio in the DOM when present, so we never POST stale React state
 * (can otherwise default to `external` while the user selected "On this site").
 */
function resolveTicketSalesModeForSubmit(submitEvent, formTicketMode) {
  let mode = normalizeEventTicketSalesMode(formTicketMode);
  const root = submitEvent?.currentTarget;
  if (root && typeof root.querySelector === "function") {
    const checked = root.querySelector('input[name="ticket_sales_mode"]:checked');
    if (checked && (checked.value === "platform" || checked.value === "external")) {
      mode = checked.value;
    }
  }
  return mode;
}

const eventHighlightOptions = [
  "Free Parking",
  "Food & Drinks",
  "Live Music",
  "Wheelchair Accessible",
  "Family Friendly",
  "Outdoor Event",
  "Photography Allowed",
  "After Party"
];

function normalizeOptionalUrl(value, fieldLabel) {
  const trimmed = String(value || "").trim();
  if (!trimmed) {
    return undefined;
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    // Validate URL format for consistent backend payloads.
    // eslint-disable-next-line no-new
    new URL(withProtocol);
    return withProtocol;
  } catch (_err) {
    throw new Error(`Please enter a valid ${fieldLabel} URL.`);
  }
}

/** Same visibility rule as admin Active (is_listed); falls back to show_on_events_page. */
function isOrganizerEventListed(item) {
  if (item?.is_listed !== undefined && item?.is_listed !== null) {
    return item.is_listed !== false && item.is_listed !== 0 && String(item.is_listed) !== "false";
  }
  return (
    item?.show_on_events_page !== false &&
    item?.show_on_events_page !== 0 &&
    String(item?.show_on_events_page) !== "false"
  );
}

/** Whether buyers can purchase tickets (independent of website visibility). */
function isOrganizerAcceptBookings(item) {
  if (item?.accept_bookings === undefined || item?.accept_bookings === null) {
    return true;
  }
  return (
    item.accept_bookings !== false &&
    item.accept_bookings !== 0 &&
    String(item.accept_bookings) !== "false" &&
    String(item.accept_bookings) !== "0"
  );
}

function todayCalendarDateString() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

/** Last show date for an event (range/multiple/single). */
function getEventLastShowDate(event) {
  const dates = getEventAvailableDates(event);
  if (dates.length) {
    return dates[dates.length - 1];
  }
  return getEventSortDate(event) || String(event?.event_date || "").slice(0, 10) || "";
}

function isPastOrganizerEvent(item, todayStr = todayCalendarDateString()) {
  const end = getEventLastShowDate(item);
  if (!end) {
    return false;
  }
  return end < todayStr;
}

/**
 * Active = approved + listed + not past
 * Inactive = not past + (not approved or not listed)
 * Past = last show date before today
 */
function getMyEventLifecycleBucket(item, todayStr = todayCalendarDateString()) {
  if (isPastOrganizerEvent(item, todayStr)) {
    return "past";
  }
  const approved = String(item?.status || "").toLowerCase() === "approved";
  if (approved && isOrganizerEventListed(item)) {
    return "active";
  }
  return "inactive";
}

const MY_EVENTS_LIFECYCLE_TABS = [
  { key: "active", label: "Active Events" },
  { key: "inactive", label: "Inactive Events" },
  { key: "past", label: "Past Events" }
];

function MyEventsLifecycleTabs({ active, onChange, counts, compact = false }) {
  return (
    <div
      className={`hide-scrollbar flex w-full min-w-0 flex-nowrap items-center gap-2 overflow-x-auto rounded-xl p-1.5 ${
        compact ? "bg-slate-200/70" : "bg-slate-50"
      }`}
    >
      {MY_EVENTS_LIFECYCLE_TABS.map((tab) => {
        const selected = active === tab.key;
        const count = counts?.[tab.key] ?? 0;
        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => onChange(tab.key)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-sm font-semibold transition lg:min-h-0 lg:py-2 lg:text-xs ${
              selected
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:bg-white/70 hover:text-slate-800"
            }`}
          >
            <span>{compact && tab.key === "inactive" ? "Inactive" : compact && tab.key === "active" ? "Active" : compact && tab.key === "past" ? "Past" : tab.label}</span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-xs font-bold lg:text-[10px] ${
                selected ? "bg-slate-100 text-slate-700" : "bg-slate-200/70 text-slate-600"
              }`}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function parseHighlights(value) {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_err) {
    return String(value)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
}

function getStatusBadgeClass(status) {
  if (status === "approved") {
    return "bg-emerald-100 text-emerald-700";
  }
  if (status === "rejected") {
    return "bg-rose-100 text-rose-700";
  }
  return "bg-amber-100 text-amber-700";
}

function getStatusNote(status, reviewNote) {
  if (status === "approved") {
    return "Approved and visible to users";
  }
  if (status === "rejected") {
    if (String(reviewNote || "").trim()) {
      return `Rejected: ${String(reviewNote).trim()}`;
    }
    return "Rejected by admin. Please edit and resubmit.";
  }
  return "Waiting for admin approval — editing is locked until it’s approved.";
}

function canOrganizerEditEvent(item) {
  return String(item?.status || "").toLowerCase() !== "pending";
}

function formatDateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateValue(value) {
  if (!value) {
    return null;
  }
  const parsed = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function MyEventsActionBar({ onCreate, className = "" }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <button
        type="button"
        onClick={onCreate}
        className="inline-flex items-center justify-center rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-soft transition hover:bg-slate-800"
      >
        Create New Event
      </button>
    </div>
  );
}

function EventViewLink({ item, className = "" }) {
  if (!item?.id) {
    return null;
  }
  const inactive = !isOrganizerEventListed(item);
  return (
    <Link
      to={eventDetailPath(item)}
      state={{ ownerPreview: true }}
      className={className}
      title={inactive ? "Preview event details (hidden from the public site)" : "View event details"}
    >
      View
    </Link>
  );
}

function FormField({ label, hint, example, className = "", children }) {
  return (
    <div className={`block ${className}`}>
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">{label}</span>
      <span className="mb-1 inline-flex items-center gap-1 text-[11px] text-slate-500">
        <FiInfo className="text-slate-400" />
        {hint}
        {example ? <span className="text-slate-400">Example: {example}</span> : null}
      </span>
      {children}
    </div>
  );
}

/** Keep section trees mounted after first visit so tab switches stay instant. */
function HostSectionSlot({ id, activeId, children, className = "" }) {
  const active = id === activeId;
  const [mounted, setMounted] = useState(active);
  useEffect(() => {
    if (active) {
      setMounted(true);
    }
  }, [active]);
  if (!mounted) {
    return null;
  }
  return (
    <div
      className={`${active ? "block" : "hidden"} ${className}`.trim()}
      aria-hidden={!active}
      data-host-section={id}
    >
      {children}
    </div>
  );
}

const OrganizerDashboardPage = forwardRef(function OrganizerDashboardPage(
  {
    embedded = false,
    suppressChrome = false,
    suppressRouteContentReadySignal = false,
    onEmbeddedWorkspaceInitialReady,
    embeddedSectionMode = "full",
    forcedSection = null,
    onRequestPlatformTickets = null,
    onEventsChange = null
  },
  ref
) {
  const navigate = useNavigate();
  const { user, canSellPlatformTickets, refreshSession, login } = useAuth();

  const openPlatformTicketRequest = () => {
    if (typeof onRequestPlatformTickets === "function") {
      onRequestPlatformTickets();
      return;
    }
    navigate("/dashboard/user", { state: { openPlatformTicketRequest: true } });
  };
  const { cities } = useCityFilter();
  const lockedSection =
    forcedSection || (embedded && embeddedSectionMode === "my-events-only" ? "my-events" : null);
  const hideAnalyticsChrome = Boolean(lockedSection);
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeSection, setActiveSection] = useState(
    lockedSection === "bookings" ? "overview" : lockedSection || "my-events"
  );
  const displaySection = lockedSection || activeSection;
  const [sectionSwitching, setSectionSwitching] = useState(false);
  const prevDisplaySectionRef = useRef(displaySection);
  const [sharedEventId, setSharedEventId] = useState("");
  const [sharedOwnerLabel, setSharedOwnerLabel] = useState("");
  const [inviteNotice, setInviteNotice] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [sharedListKey, setSharedListKey] = useState(0);
  const inviteHandledRef = useRef("");
  const [analyticsRefreshKey, setAnalyticsRefreshKey] = useState(0);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [shareTarget, setShareTarget] = useState(null);
  const [editingEvent, setEditingEvent] = useState(null);
  const editingPlatformEvent =
    Boolean(editingEvent) && resolveEventTicketSalesMode(editingEvent) === "platform";
  const showPlatformTicketOptions = canSellPlatformTickets || editingPlatformEvent;
  const [saving, setSaving] = useState(false);
  const [seatingModalOpen, setSeatingModalOpen] = useState(false);
  const [seatingChannelsModalOpen, setSeatingChannelsModalOpen] = useState(false);
  const [formToast, setFormToast] = useState(null);
  const formToastTimerRef = useRef(null);
  const [form, setForm] = useState(initialForm);
  const [overviewBookings, setOverviewBookings] = useState([]);
  const [loadingOverviewBookings, setLoadingOverviewBookings] = useState(false);
  const [myEventsLifecycleTab, setMyEventsLifecycleTab] = useState("active");
  const formPanelRef = useRef(null);
  const [activeFormPanel, setActiveFormPanel] = useState(null);
  const [postSubmitFeedback, setPostSubmitFeedback] = useState(null);
  const didKickOffLoadsRef = useRef(false);
  const embeddedWorkspaceReadySentRef = useRef(false);
  const sawEmbeddedLoadCycleRef = useRef(false);

  useRouteContentReady(
    suppressRouteContentReadySignal ? true : loading || loadingOverviewBookings
  );

  useEffect(() => {
    const onDocClick = (event) => {
      if (!formPanelRef.current?.contains(event.target)) {
        setActiveFormPanel(null);
      }
    };
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, []);

  useEffect(() => {
    if (!isFormOpen || canSellPlatformTickets) {
      return undefined;
    }
    void refreshSession();
    const timer = window.setInterval(() => {
      void refreshSession();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [isFormOpen, canSellPlatformTickets, refreshSession]);

  const clearFormToastTimer = useCallback(() => {
    if (formToastTimerRef.current) {
      window.clearTimeout(formToastTimerRef.current);
      formToastTimerRef.current = null;
    }
  }, []);

  const showFormToast = useCallback(
    (message, tone = "error") => {
      clearFormToastTimer();
      setFormToast({ message, tone, id: Date.now() });
      formToastTimerRef.current = window.setTimeout(() => {
        setFormToast(null);
        formToastTimerRef.current = null;
      }, FORM_TOAST_MS);
    },
    [clearFormToastTimer]
  );

  useEffect(() => () => clearFormToastTimer(), [clearFormToastTimer]);

  const resetForm = () => {
    setForm(initialForm);
    setEditingEvent(null);
  };

  const openCreate = useCallback(() => {
    setForm(initialForm);
    setEditingEvent(null);
    setError("");
    setSuccess("");
    clearFormToastTimer();
    setFormToast(null);
    setIsFormOpen(true);
  }, [clearFormToastTimer]);

  useImperativeHandle(ref, () => ({ openCreateEvent: openCreate }), [openCreate]);

  const openEdit = (event) => {
    if (!canOrganizerEditEvent(event)) {
      window.alert(
        "This event is waiting for admin approval and cannot be edited yet. You’ll be able to edit it after it’s approved."
      );
      return;
    }
    setEditingEvent(event);
    setForm({
      title: event.title || "",
      description: event.description || "",
      event_date: event.event_date ? String(event.event_date).slice(0, 10) : "",
      schedule_type: event.schedule_type || "single",
      event_start_date: event.event_start_date ? String(event.event_start_date).slice(0, 10) : "",
      event_end_date: event.event_end_date ? String(event.event_end_date).slice(0, 10) : "",
      event_dates: Array.isArray(event.event_dates) ? event.event_dates : [],
      event_time: event.event_time ? String(event.event_time).slice(0, 5) : "",
      venue_name: event.venue_name || event.venue || "",
      venue_address: event.venue_address || "",
      google_maps_link: event.google_maps_link || "",
      city_id: event.city_id ? String(event.city_id) : "",
      category_id: event.category_id ? String(event.category_id) : "",
      ticket_sales_mode: resolveEventTicketSalesMode(event),
      total_seats: event.total_seats != null && event.total_seats !== "" ? String(event.total_seats) : "",
      ticket_link: event.ticket_link || "",
      price: event.price ?? "",
      image_url: event.image_url || "",
      gallery_image_urls: parseGalleryImageUrls(event.gallery_image_urls),
      promo_video_urls: parsePromoVideoUrlsForForm(event.promo_video_urls),
      duration_hours: event.duration_hours ?? "",
      duration_minutes: event.duration_minutes ?? "",
      age_limit: event.age_limit || "All Ages",
      languages: event.languages || "",
      genres: event.genres || "",
      event_highlights: parseHighlights(event.event_highlights),
      is_yay_deal_event:
        event.is_yay_deal_event === 1 ||
        event.is_yay_deal_event === true ||
        String(event.is_yay_deal_event || "") === "1",
      deal_event_discount_code: event.deal_event_discount_code || "",
      show_on_events_page:
        event.show_on_events_page === undefined || event.show_on_events_page === null
          ? true
          : event.show_on_events_page === 1 ||
            event.show_on_events_page === true ||
            String(event.show_on_events_page) === "1",
      sold_out:
        event.sold_out === 1 ||
        event.sold_out === true ||
        String(event.sold_out || "") === "1",
      pre_sale:
        event.pre_sale === 1 ||
        event.pre_sale === true ||
        String(event.pre_sale || "") === "1",
      pre_sale_city_ids: Array.isArray(event.pre_sale_city_ids)
        ? event.pre_sale_city_ids.map((id) => Number(id)).filter((id) => id > 0)
        : event.city_id
          ? [Number(event.city_id)]
          : [],
      service_fee_enabled:
        event.service_fee_enabled === 1 ||
        event.service_fee_enabled === true ||
        String(event.service_fee_enabled || "") === "1",
      service_fee_type: event.service_fee_type === "fixed" ? "fixed" : "percent",
      service_fee_value:
        event.service_fee_value != null && event.service_fee_value !== ""
          ? String(event.service_fee_value)
          : "",
      platform_fee_enabled:
        event.platform_fee_enabled === 1 ||
        event.platform_fee_enabled === true ||
        String(event.platform_fee_enabled || "") === "1",
      platform_fee_type:
        event.platform_fee_type === "fixed"
          ? "fixed"
          : event.platform_fee_type === "fixed_per_seat"
            ? "fixed_per_seat"
            : "percent",
      platform_fee_value:
        event.platform_fee_value != null && event.platform_fee_value !== ""
          ? String(event.platform_fee_value)
          : "",
      coupon_codes_enabled:
        event.coupon_codes_enabled === undefined || event.coupon_codes_enabled === null
          ? true
          : event.coupon_codes_enabled === 1 ||
            event.coupon_codes_enabled === true ||
            String(event.coupon_codes_enabled) === "1",
      vendor_code_enabled:
        event.vendor_code_enabled === 1 ||
        event.vendor_code_enabled === true ||
        String(event.vendor_code_enabled || "") === "1",
      vendor_code: event.vendor_code || "",
      vendor_discount_type:
        event.vendor_discount_type === "fixed_amount" ? "fixed_amount" : "percent",
      vendor_discount_value:
        event.vendor_discount_value != null && event.vendor_discount_value !== ""
          ? String(event.vendor_discount_value)
          : "",
      sponsor_inquiry_enabled:
        event.sponsor_inquiry_enabled === 1 ||
        event.sponsor_inquiry_enabled === true ||
        String(event.sponsor_inquiry_enabled || "") === "1",
      influencer_partner_enabled:
        event.influencer_partner_enabled === 1 ||
        event.influencer_partner_enabled === true ||
        String(event.influencer_partner_enabled || "") === "1",
      sponsor_contact_email: event.sponsor_contact_email || "",
      sponsor_contact_phone: event.sponsor_contact_phone || "",
      influencer_partner_contact_email: event.influencer_partner_contact_email || "",
      influencer_partner_contact_phone: event.influencer_partner_contact_phone || "",
      sponsor_tickets_enabled:
        event.sponsor_tickets_enabled === 1 ||
        event.sponsor_tickets_enabled === true ||
        String(event.sponsor_tickets_enabled || "") === "1",
      ticket_levels: ticketLevelsToFormRows(parseTicketLevelsFromEvent(event)),
      ticket_tiers_sort:
        event.ticket_tiers_sort === "price_desc" ? "price_desc" : "price_asc",
      seating_mode: normalizeSeatingMode(event.seating_mode),
      pending_seatsio_chart_key: String(event.seatsio_chart_key || "").trim()
    });
    setError("");
    setSuccess("");
    clearFormToastTimer();
    setFormToast(null);
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setIsFormOpen(false);
    setActiveFormPanel(null);
    setSeatingModalOpen(false);
    setSeatingChannelsModalOpen(false);
    clearFormToastTimer();
    setFormToast(null);
    setError("");
    setSuccess("");
    resetForm();
  };

  useEffect(() => {
    if (lockedSection && activeSection !== lockedSection) {
      setActiveSection(lockedSection === "bookings" ? "overview" : lockedSection);
    }
  }, [lockedSection, activeSection]);

  useEffect(() => {
    if (activeSection === "bookings") {
      setActiveSection("overview");
    }
  }, [activeSection]);

  useEffect(() => {
    if (prevDisplaySectionRef.current === displaySection) {
      return undefined;
    }
    prevDisplaySectionRef.current = displaySection;
    setSectionSwitching(true);
    let cancelled = false;
    const started = Date.now();
    const MIN_MS = 480;
    const MAX_MS = 2600;
    let hideTimer = 0;
    let rafOuter = 0;
    let rafInner = 0;
    rafOuter = window.requestAnimationFrame(() => {
      rafInner = window.requestAnimationFrame(() => {
        if (cancelled) {
          return;
        }
        const wait = Math.max(320, MIN_MS - (Date.now() - started));
        hideTimer = window.setTimeout(() => {
          if (!cancelled) {
            setSectionSwitching(false);
          }
        }, wait);
      });
    });
    const safety = window.setTimeout(() => {
      if (!cancelled) {
        setSectionSwitching(false);
      }
    }, MAX_MS);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafOuter);
      window.cancelAnimationFrame(rafInner);
      window.clearTimeout(hideTimer);
      window.clearTimeout(safety);
    };
  }, [displaySection]);

  useEffect(() => {
    const eventId = String(searchParams.get("eventId") || "").trim();
    if (eventId) {
      setSharedEventId(eventId);
    }
    if (embedded) {
      return;
    }
    const section = String(searchParams.get("section") || "").toLowerCase();
    if (section === "shared" || searchParams.get("invite")) {
      setActiveSection("shared");
    }
  }, [embedded, searchParams]);

  useEffect(() => {
    if (embedded) {
      return;
    }
    const token = String(searchParams.get("invite") || "").trim();
    if (!token || inviteHandledRef.current === token) {
      return;
    }
    inviteHandledRef.current = token;
    let cancelled = false;
    (async () => {
      setInviteError("");
      setInviteNotice("Accepting invitation…");
      setActiveSection("shared");
      try {
        const res = await acceptAnalyticsInvite(token);
        if (cancelled) {
          return;
        }
        const acceptedUser = res?.data?.user;
        if (acceptedUser) {
          const access = localStorage.getItem("accessToken");
          const refresh = localStorage.getItem("refreshToken");
          if (access && refresh && typeof login === "function") {
            login({
              accessToken: access,
              refreshToken: refresh,
              user: {
                ...(user || {}),
                ...acceptedUser,
                organizer_enabled: 1
              }
            });
          }
        } else {
          try {
            await refreshSession();
          } catch (_err) {
            /* session refresh is best-effort; invite accept already succeeded */
          }
        }
        const eventId = String(res?.data?.event_id || "").trim();
        setInviteNotice(res?.message || "Invitation accepted.");
        setSharedOwnerLabel(res?.data?.owner?.name || res?.data?.owner?.email || "");
        if (eventId) {
          setSharedEventId(eventId);
        }
        setSharedListKey((k) => k + 1);
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("section", "shared");
            next.delete("invite");
            if (eventId) {
              next.set("eventId", eventId);
            }
            return next;
          },
          { replace: true }
        );
      } catch (err) {
        if (cancelled) {
          return;
        }
        setInviteNotice("");
        setInviteError(err?.response?.data?.message || "Could not accept this invitation.");
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("section", "shared");
            next.delete("invite");
            return next;
          },
          { replace: true }
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [embedded, searchParams, setSearchParams, refreshSession, login, user]);

  const openSharedEvent = useCallback(
    (row) => {
      const id = String(row?.event_id || "");
      if (!id) {
        return;
      }
      setSharedEventId(id);
      setSharedOwnerLabel(row?.owner?.name || row?.owner?.email || "");
      setActiveSection("shared");
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("section", "shared");
          next.set("eventId", id);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const loadEvents = async () => {
    try {
      setLoading(true);
      setError("");
      const response = await fetchMyEvents();
      setRows(response?.data || []);
    } catch (err) {
      setRows([]);
      const apiMessage = err?.response?.data?.message;
      setError(apiMessage || "Could not load your events. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const loadOverviewBookings = async () => {
    try {
      setLoadingOverviewBookings(true);
      const response = await fetchOrganizerBookings();
      setOverviewBookings(response?.data || []);
    } catch (_err) {
      setOverviewBookings([]);
    } finally {
      setLoadingOverviewBookings(false);
    }
  };

  useEffect(() => {
    // Hidden create-event shell should not fetch organizer data until the form opens.
    if (suppressChrome && !isFormOpen) {
      return undefined;
    }
    if (didKickOffLoadsRef.current) {
      return undefined;
    }
    didKickOffLoadsRef.current = true;
    loadEvents();
    loadOverviewBookings();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppressChrome, isFormOpen]);

  useEffect(() => {
    if (typeof onEventsChange !== "function") {
      return undefined;
    }
    onEventsChange(rows);
    return undefined;
  }, [rows, onEventsChange]);

  useEffect(() => {
    if (!didKickOffLoadsRef.current) {
      return undefined;
    }
    if (loading || loadingOverviewBookings) {
      sawEmbeddedLoadCycleRef.current = true;
    }
    return undefined;
  }, [loading, loadingOverviewBookings]);

  useEffect(() => {
    if (!embedded || suppressRouteContentReadySignal || typeof onEmbeddedWorkspaceInitialReady !== "function") {
      return undefined;
    }
    if (!didKickOffLoadsRef.current || embeddedWorkspaceReadySentRef.current) {
      return undefined;
    }
    if (!sawEmbeddedLoadCycleRef.current) {
      return undefined;
    }
    if (!loading && !loadingOverviewBookings) {
      embeddedWorkspaceReadySentRef.current = true;
      onEmbeddedWorkspaceInitialReady();
    }
    return undefined;
  }, [
    embedded,
    suppressRouteContentReadySignal,
    loading,
    loadingOverviewBookings,
    onEmbeddedWorkspaceInitialReady
  ]);

  const refreshData = async () => {
    await Promise.all([loadEvents(), loadOverviewBookings()]);
  };

  const submitForm = async (e) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    try {
      setSaving(true);
      if (!form.title.trim()) {
        throw new Error("Event title is required.");
      }
      const preSaleOn = Boolean(form.pre_sale);
      if (!preSaleOn && form.schedule_type === "single" && !form.event_date) {
        throw new Error("Event date is required.");
      }
      if (!preSaleOn && form.schedule_type === "range" && (!form.event_start_date || !form.event_end_date)) {
        throw new Error("Start and end dates are required for date range events.");
      }
      if (
        !preSaleOn &&
        form.schedule_type === "multiple" &&
        !form.event_dates.length
      ) {
        throw new Error("Please add at least one date for multiple-date events.");
      }
      if (!preSaleOn && !form.venue_name.trim()) {
        throw new Error("Venue name is required.");
      }
      if (isRichTextEmpty(form.description)) {
        throw new Error("Please enter an event description.");
      }
      const preSaleCityIds = (Array.isArray(form.pre_sale_city_ids) ? form.pre_sale_city_ids : [])
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0);
      if (preSaleOn && !preSaleCityIds.length) {
        throw new Error("Select at least one city for pre-sale.");
      }
      if (!preSaleOn && !form.city_id) {
        throw new Error("Please select a city.");
      }
      if (!form.category_id) {
        throw new Error("Please select a category.");
      }
      let resolvedTicketMode = resolveTicketSalesModeForSubmit(e, form.ticket_sales_mode);
      if (!canSellPlatformTickets) {
        if (editingPlatformEvent) {
          resolvedTicketMode = "platform";
        } else {
          resolvedTicketMode = "external";
        }
      }
      if (!preSaleOn && resolvedTicketMode === "external" && !String(form.ticket_link || "").trim()) {
        throw new Error("Please enter your external ticket page URL.");
      }
      if (resolvedTicketMode === "platform") {
        const reservedSeating = !preSaleOn && normalizeSeatingMode(form.seating_mode) === SEATING_MODES.RESERVED;
        if (!reservedSeating) {
          if (!preSaleOn) {
            const seats = Number(form.total_seats);
            if (!Number.isFinite(seats) || seats < 1) {
              throw new Error("Enter total seats available for on-site ticket booking (at least 1).");
            }
            if (seats > 50000) {
              throw new Error("Total seats cannot exceed 50,000.");
            }
          }
        } else {
          const chartReady = String(
            form.pending_seatsio_chart_key || editingEvent?.seatsio_chart_key || ""
          ).trim();
          if (!chartReady) {
            throw new Error(
              "Design and confirm a seating chart (Use this chart) before saving a seated event."
            );
          }
        }
        const levels = serializeTicketLevelsForApi(form.ticket_levels);
        if (!preSaleOn && !levels.length) {
          throw new Error("Add at least one ticket level for on-site sales (name and price).");
        }
      }
      if (form.is_yay_deal_event && !String(form.deal_event_discount_code || "").trim()) {
        throw new Error("Please enter a discount code for exclusive deal events.");
      }
      if (form.sponsor_inquiry_enabled) {
        if (!String(form.sponsor_contact_email || "").trim()) {
          throw new Error("Please enter a sponsor contact email.");
        }
        if (!String(form.sponsor_contact_phone || "").trim()) {
          throw new Error("Please enter a sponsor contact phone number.");
        }
      }
      if (form.influencer_partner_enabled) {
        if (!String(form.influencer_partner_contact_email || "").trim()) {
          throw new Error("Please enter an influencer partner contact email.");
        }
        if (!String(form.influencer_partner_contact_phone || "").trim()) {
          throw new Error("Please enter an influencer partner contact phone number.");
        }
      }

      const venueMapsUrl = normalizeOptionalUrl(form.google_maps_link, "Google Maps");
      const rawTicket = String(form.ticket_link || "").trim();
      const ticketUrl =
        resolvedTicketMode === "platform"
          ? rawTicket
            ? normalizeOptionalUrl(form.ticket_link, "ticket")
            : null
          : normalizeOptionalUrl(form.ticket_link, "ticket");
      const imageUrl = normalizeOptionalUrl(form.image_url, "image");
      const galleryRaw = Array.isArray(form.gallery_image_urls) ? form.gallery_image_urls : [];
      const galleryUrls = [];
      for (const line of galleryRaw) {
        const trimmed = String(line || "").trim();
        if (!trimmed) {
          continue;
        }
        galleryUrls.push(normalizeOptionalUrl(trimmed, "gallery image"));
      }
      if (galleryUrls.length > 12) {
        throw new Error("You can add up to 12 additional banner images.");
      }
      const promoRaw = Array.isArray(form.promo_video_urls) ? form.promo_video_urls : [];
      const promoVideoUrls = [];
      for (const line of promoRaw) {
        const trimmed = String(line || "").trim();
        if (!trimmed) {
          continue;
        }
        const normalized = normalizeYoutubePromoUrl(trimmed);
        if (!normalized) {
          throw new Error("Each promo video must be a valid YouTube link (watch, youtu.be, or shorts URL).");
        }
        promoVideoUrls.push(normalized);
      }
      if (promoVideoUrls.length > MAX_PROMO_VIDEOS) {
        throw new Error(`You can add up to ${MAX_PROMO_VIDEOS} promo videos.`);
      }

      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        event_date: form.event_date || (preSaleOn ? null : undefined),
        schedule_type: form.schedule_type,
        event_start_date: form.schedule_type === "range" ? form.event_start_date || undefined : undefined,
        event_end_date: form.schedule_type === "range" ? form.event_end_date || undefined : undefined,
        event_dates: form.schedule_type === "multiple" ? form.event_dates : undefined,
        event_time: form.event_time || (preSaleOn ? null : undefined),
        venue: form.venue_name.trim(),
        venue_name: form.venue_name.trim(),
        venue_address: preSaleOn ? form.venue_address.trim() : form.venue_address.trim() || undefined,
        google_maps_link: preSaleOn ? venueMapsUrl || "" : venueMapsUrl,
        city_id: preSaleOn ? Number(preSaleCityIds[0]) : Number(form.city_id),
        category_id: Number(form.category_id),
        ticket_sales_mode: resolvedTicketMode,
        seating_mode:
          preSaleOn || resolvedTicketMode !== "platform"
            ? SEATING_MODES.GENERAL
            : normalizeSeatingMode(form.seating_mode),
        total_seats:
          !preSaleOn &&
          resolvedTicketMode === "platform" &&
          normalizeSeatingMode(form.seating_mode) !== SEATING_MODES.RESERVED
            ? Number(form.total_seats)
            : undefined,
        image_url: imageUrl,
        gallery_image_urls: galleryUrls,
        promo_video_urls: promoVideoUrls,
        ticket_levels:
          resolvedTicketMode === "platform" ? serializeTicketLevelsForApi(form.ticket_levels) : undefined,
        ticket_tiers_sort:
          resolvedTicketMode === "platform"
            ? form.ticket_tiers_sort === "price_desc"
              ? "price_desc"
              : "price_asc"
            : undefined,
        price:
          resolvedTicketMode === "platform"
            ? (() => {
                const levelPrices = serializeTicketLevelsForApi(form.ticket_levels).map((l) => l.price);
                return levelPrices.length ? Math.min(...levelPrices) : 0;
              })()
            : form.price === ""
              ? 0
              : Number(form.price),
        duration_hours: form.duration_hours === "" ? undefined : Number(form.duration_hours),
        duration_minutes: form.duration_minutes === "" ? undefined : Number(form.duration_minutes),
        age_limit: form.age_limit || undefined,
        languages: form.languages.trim() || undefined,
        genres: form.genres.trim() || undefined,
        event_highlights: form.event_highlights,
        is_yay_deal_event: Boolean(form.is_yay_deal_event),
        deal_event_discount_code: form.is_yay_deal_event
          ? String(form.deal_event_discount_code || "").trim()
          : undefined,
        show_on_events_page: Boolean(form.show_on_events_page),
        sold_out: preSaleOn ? false : Boolean(form.sold_out),
        pre_sale: preSaleOn,
        pre_sale_city_ids: preSaleOn ? preSaleCityIds : [],
        service_fee_enabled: Boolean(form.service_fee_enabled),
        service_fee_type: "percent",
        service_fee_value: 0,
        platform_fee_enabled: Boolean(form.platform_fee_enabled),
        platform_fee_type:
          form.platform_fee_type === "fixed"
            ? "fixed"
            : form.platform_fee_type === "fixed_per_seat"
              ? "fixed_per_seat"
              : "percent",
        platform_fee_value: form.platform_fee_enabled
          ? Number(form.platform_fee_value === "" ? 0 : form.platform_fee_value)
          : 0,
        coupon_codes_enabled: Boolean(form.coupon_codes_enabled),
        vendor_code_enabled: Boolean(form.vendor_code_enabled),
        // Partner-link discount / fee waiver are configured on the Vendor tab per event.
        sponsor_inquiry_enabled: Boolean(form.sponsor_inquiry_enabled),
        influencer_partner_enabled: Boolean(form.influencer_partner_enabled),
        sponsor_contact_email: form.sponsor_inquiry_enabled
          ? String(form.sponsor_contact_email || "").trim()
          : null,
        sponsor_contact_phone: form.sponsor_inquiry_enabled
          ? String(form.sponsor_contact_phone || "").trim()
          : null,
        influencer_partner_contact_email: form.influencer_partner_enabled
          ? String(form.influencer_partner_contact_email || "").trim()
          : null,
        influencer_partner_contact_phone: form.influencer_partner_enabled
          ? String(form.influencer_partner_contact_phone || "").trim()
          : null,
        sponsor_tickets_enabled:
          resolvedTicketMode === "platform" ? Boolean(form.sponsor_tickets_enabled) : false
      };

      const pendingChartKey = String(
        form.pending_seatsio_chart_key || editingEvent?.seatsio_chart_key || ""
      ).trim();
      const reservedSeatingSelected =
        !preSaleOn &&
        resolvedTicketMode === "platform" &&
        normalizeSeatingMode(form.seating_mode) === SEATING_MODES.RESERVED;
      if (reservedSeatingSelected && pendingChartKey) {
        payload.seatsio_chart_key = pendingChartKey;
      }

      if (resolvedTicketMode === "external") {
        payload.ticket_link = ticketUrl;
      } else if (ticketUrl) {
        payload.ticket_link = ticketUrl;
      }

      const wasEditing = Boolean(editingEvent?.id);

      if (wasEditing) {
        await updateEvent(editingEvent.id, payload);
        await loadEvents();
        closeForm();
        setPostSubmitFeedback({
          title: "Event updated",
          description: "Your changes were saved and your event is now live — no admin re-approval needed."
        });
        return;
      }

      const result = await createEvent(payload);
      await loadEvents();
      const autoApproved = Boolean(result?.data?.autoApproved);
      closeForm();
      setPostSubmitFeedback({
        title: autoApproved ? "Event published" : "Event submitted",
        description: autoApproved
          ? "Your event is live on the site. Our team can still review the listing details."
          : "Your event was submitted successfully and is pending admin approval."
      });
    } catch (err) {
      const apiMessage = err?.response?.data?.message;
      const apiDetails = err?.response?.data?.details;
      let message;
      if (Array.isArray(apiDetails) && apiDetails.length) {
        message = apiDetails
          .map((item) => `${item.path?.replace("body.", "") || "field"}: ${item.message}`)
          .join(" | ");
      } else {
        message = apiMessage || err?.message || "Could not save event. Please check your inputs.";
      }
      if (isFormOpen) {
        showFormToast(message, "error");
      } else {
        setError(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleOpenSeatingDesigner = () => {
    setSeatingModalOpen(true);
  };

  const openDelete = (event) => {
    setDeleteTarget(event);
    setIsDeleteOpen(true);
  };

  const handleToggleAcceptBookings = async (item, acceptBookings) => {
    if (String(item?.status || "").toLowerCase() !== "approved") {
      return;
    }
    const next = Boolean(acceptBookings);
    setRows((prev) =>
      prev.map((row) => (String(row.id) === String(item.id) ? { ...row, accept_bookings: next } : row))
    );
    try {
      await updateEvent(item.id, { accept_bookings: next });
    } catch (err) {
      setRows((prev) =>
        prev.map((row) =>
          String(row.id) === String(item.id)
            ? { ...row, accept_bookings: item.accept_bookings }
            : row
        )
      );
      window.alert(err?.response?.data?.message || "Could not update ticket acceptance.");
    }
  };

  const openShareAnalytics = (event) => {
    setShareTarget(event);
  };

  const closeShareAnalytics = () => {
    setShareTarget(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    try {
      setSaving(true);
      setError("");
      setSuccess("");
      await deleteEvent(deleteTarget.id);
      setSuccess("Event deleted successfully.");
      setIsDeleteOpen(false);
      setDeleteTarget(null);
      await refreshData();
    } catch (err) {
      const apiMessage = err?.response?.data?.message;
      setError(apiMessage || "Could not delete event.");
    } finally {
      setSaving(false);
    }
  };

  const myEventsLifecycleCounts = useMemo(() => {
    const todayStr = todayCalendarDateString();
    const counts = { active: 0, inactive: 0, past: 0 };
    rows.forEach((item) => {
      const bucket = getMyEventLifecycleBucket(item, todayStr);
      counts[bucket] += 1;
    });
    return counts;
  }, [rows]);

  const filteredMyEvents = useMemo(() => {
    const todayStr = todayCalendarDateString();
    return rows.filter((item) => getMyEventLifecycleBucket(item, todayStr) === myEventsLifecycleTab);
  }, [rows, myEventsLifecycleTab]);

  const myEventsEmptyCopy =
    myEventsLifecycleTab === "active"
      ? "No active events right now. Approved events marked Active appear here."
      : myEventsLifecycleTab === "inactive"
        ? "No inactive events. Pending, rejected, or hidden listings appear here."
        : "No past events yet. Events after their last show date appear here.";

  const showBackToUserDashboard =
    !embedded && user?.role === "user" && (user?.organizer_enabled === 1 || user?.role === "organizer");
  const scheduleTypeLabel =
    form.schedule_type === "multiple"
      ? "Multiple Dates Event"
      : form.schedule_type === "range"
        ? "Date Range Event"
        : "Single Date Event";
  const selectedCityLabel = cities.find((city) => String(city.value) === String(form.city_id))?.label || "Select City";
  const selectedPreSaleCityLabels = (Array.isArray(form.pre_sale_city_ids) ? form.pre_sale_city_ids : [])
    .map((id) => cities.find((city) => String(city.value) === String(id))?.label)
    .filter(Boolean);
  const selectedCategoryLabel =
    categories.find((category) => String(category.value) === String(form.category_id))?.label || "Select Category";

  return (
    <>
      {!suppressChrome ? (
        <>
      {/* Mobile + Tablet layout (does not affect desktop). */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: "easeOut" }}
        className="lg:hidden space-y-4"
      >
        {!hideAnalyticsChrome ? (
        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-800 p-4 text-white shadow-soft">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-white/70">
                {embedded ? "Your hosted experiences" : "Event Analytics"}
              </p>
              <h1 className="mt-2 text-xl font-bold leading-tight">
                {embedded ? (
                  <>
                    Gatherings you&apos;re bringing
                    <span className="block text-white/85">to the city</span>
                  </>
                ) : (
                  <>
                    Manage events, bookings,
                    <span className="block text-white/85">and momentum</span>
                  </>
                )}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-white/75">
                {embedded
                  ? "Create listings, tune details, and watch RSVPs roll in."
                  : "Quick access to what matters most on mobile."}
              </p>
            </div>
            {showBackToUserDashboard ? (
              <Link
                to="/dashboard/user"
                className="shrink-0 rounded-full bg-white/10 px-4 py-2 text-xs font-semibold ring-1 ring-white/15 hover:bg-white/15"
              >
                Back
              </Link>
            ) : null}
          </div>

          {!hideAnalyticsChrome ? <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setActiveSection("my-events")}
              className={`rounded-2xl px-3 py-3 text-left ring-1 ring-white/10 transition ${
                activeSection === "my-events"
                  ? "bg-white/20 ring-2 ring-white/30 shadow-[0_12px_34px_-18px_rgba(255,255,255,0.35)]"
                  : "bg-white/10 hover:bg-white/15"
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">My events</p>
              <p className="mt-1 text-sm font-semibold">{rows.length}</p>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("overview")}
              className={`rounded-2xl px-3 py-3 text-left ring-1 ring-white/10 transition ${
                activeSection === "overview"
                  ? "bg-white/20 ring-2 ring-white/30 shadow-[0_12px_34px_-18px_rgba(255,255,255,0.35)]"
                  : "bg-white/10 hover:bg-white/15"
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Analytics</p>
              <p className="mt-1 text-sm font-semibold">Stats</p>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("shared")}
              className={`rounded-2xl px-3 py-3 text-left ring-1 ring-white/10 transition ${
                activeSection === "shared"
                  ? "bg-white/20 ring-2 ring-white/30 shadow-[0_12px_34px_-18px_rgba(255,255,255,0.35)]"
                  : "bg-white/10 hover:bg-white/15"
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Shared</p>
              <p className="mt-1 text-sm font-semibold">With me</p>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("coupons")}
              className={`rounded-2xl px-3 py-3 text-left ring-1 ring-white/10 transition ${
                activeSection === "coupons"
                  ? "bg-white/20 ring-2 ring-white/30 shadow-[0_12px_34px_-18px_rgba(255,255,255,0.35)]"
                  : "bg-white/10 hover:bg-white/15"
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Coupons</p>
              <p className="mt-1 text-sm font-semibold">Promo codes</p>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("vendor-codes")}
              className={`rounded-2xl px-3 py-3 text-left ring-1 ring-white/10 transition ${
                activeSection === "vendor-codes"
                  ? "bg-white/20 ring-2 ring-white/30 shadow-[0_12px_34px_-18px_rgba(255,255,255,0.35)]"
                  : "bg-white/10 hover:bg-white/15"
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Vendor</p>
              <p className="mt-1 text-sm font-semibold">Partners</p>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("check-in")}
              className={`rounded-2xl px-3 py-3 text-left ring-1 ring-white/10 transition ${
                activeSection === "check-in"
                  ? "bg-white/20 ring-2 ring-white/30 shadow-[0_12px_34px_-18px_rgba(255,255,255,0.35)]"
                  : "bg-white/10 hover:bg-white/15"
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Check In</p>
              <p className="mt-1 text-sm font-semibold">Door stats</p>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("waitlist")}
              className={`rounded-2xl px-3 py-3 text-left ring-1 ring-white/10 transition ${
                activeSection === "waitlist"
                  ? "bg-white/20 ring-2 ring-white/30 shadow-[0_12px_34px_-18px_rgba(255,255,255,0.35)]"
                  : "bg-white/10 hover:bg-white/15"
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">Interest</p>
              <p className="mt-1 text-sm font-semibold">Lists</p>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveSection("my-events");
                openCreate();
              }}
              className="rounded-2xl bg-white px-3 py-3 text-left font-semibold text-slate-900 ring-1 ring-white/30"
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Create</p>
              <p className="mt-1 text-sm font-bold">New event</p>
            </button>
          </div> : null}
        </section>
        ) : null}

        {error && !isFormOpen ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {error}
          </div>
        ) : null}
        {success && !isFormOpen ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
            {success}
          </div>
        ) : null}

        <div className="relative min-h-[12rem]">
          <WorkspaceTabSwitchLoader show={sectionSwitching && !embedded} label="Loading" />
          <HostSectionSlot id="overview" activeId={displaySection} className="space-y-4">
              <Suspense fallback={<p className="text-sm text-slate-500">Loading analytics…</p>}>
                <OrganizerInsightsPanel
                  events={rows}
                  refreshKey={analyticsRefreshKey}
                  organizerBookings={overviewBookings}
                />
              </Suspense>
          </HostSectionSlot>

          <HostSectionSlot id="shared" activeId={displaySection} className="space-y-4">
              <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-soft">
                <h2 className="text-lg font-bold text-slate-900">Shared with me</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Events you accepted an analytics invitation for. Pending invites appear only after you accept
                  the email link.
                </p>
                {inviteNotice ? (
                  <p className="mt-3 text-sm font-medium text-emerald-700">{inviteNotice}</p>
                ) : null}
                {inviteError ? (
                  <p className="mt-3 text-sm font-medium text-rose-700">{inviteError}</p>
                ) : null}
                <div className="mt-4">
                  <SharedAnalyticsList
                    selectedEventId={sharedEventId}
                    onOpenEvent={openSharedEvent}
                    reloadKey={sharedListKey}
                  />
                </div>
              </div>
              {sharedEventId ? (
                <>
                  <Suspense fallback={<p className="text-sm text-slate-500">Loading analytics…</p>}>
                    <OrganizerInsightsPanel
                      fixedEventId={sharedEventId}
                      refreshKey={analyticsRefreshKey}
                      sharedAccessBanner={
                        sharedOwnerLabel
                          ? `Shared by ${sharedOwnerLabel} · view only`
                          : "Shared access · view only"
                      }
                    />
                  </Suspense>
                </>
              ) : null}
          </HostSectionSlot>

          <HostSectionSlot id="my-events" activeId={displaySection}>
              <MyEventsActionBar
                onCreate={openCreate}
                className="mb-4"
              />
              <div>
                <h2 className="text-base font-bold text-slate-900">My events</h2>
                <p className="mt-1 text-sm text-slate-600">Create, edit, and track review status.</p>
              </div>

              {loading ? <p className="mt-3 text-sm text-slate-500">Loading your events...</p> : null}
              {!loading && rows.length === 0 ? (
                <div className="mt-3 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
                  <p className="text-sm font-semibold text-slate-900">No events submitted yet.</p>
                  <button
                    type="button"
                    onClick={openCreate}
                    className="mt-3 rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
                  >
                    Create your first event
                  </button>
                </div>
              ) : null}

              {!loading && rows.length > 0 ? (
                <>
                  <div className="mt-3">
                    <MyEventsLifecycleTabs
                      active={myEventsLifecycleTab}
                      onChange={setMyEventsLifecycleTab}
                      counts={myEventsLifecycleCounts}
                      compact
                    />
                  </div>
                  {filteredMyEvents.length === 0 ? (
                    <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-5 text-center">
                      <p className="text-sm font-medium text-slate-600">{myEventsEmptyCopy}</p>
                    </div>
                  ) : (
                <div className="mt-3 space-y-2">
                  {filteredMyEvents.map((item) => (
                    <article key={`m-org-event-card-${item.id}`} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm font-semibold text-slate-900">{item.title}</p>
                        <span className={`rounded-full px-2 py-1 text-xs font-semibold uppercase ${getStatusBadgeClass(item.status)}`}>
                          {item.status}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-600">
                        <span className="font-semibold">Date:</span> {formatDateUS(item.event_date) || (item.pre_sale ? "TBA" : "—")}{" "}
                        <span className="px-1 text-slate-300">•</span>
                        <span className="font-semibold">City:</span> {item.city_name || "-"}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">{getStatusNote(item.status, item.review_note)}</p>
                      {String(item.status || "").toLowerCase() === "approved" ? (
                        <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={isOrganizerAcceptBookings(item)}
                            onChange={(e) => handleToggleAcceptBookings(item, e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          Accept tickets
                        </label>
                      ) : null}
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <EventViewLink
                          item={item}
                          className="inline-flex min-h-11 items-center justify-center rounded-full border border-slate-300 px-3 text-center text-sm font-semibold text-slate-700"
                        />
                        <button
                          type="button"
                          onClick={() => openEdit(item)}
                          disabled={!canOrganizerEditEvent(item)}
                          title={
                            canOrganizerEditEvent(item)
                              ? "Edit event"
                              : "Locked until admin approval"
                          }
                          className="inline-flex min-h-11 items-center justify-center rounded-full border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => openShareAnalytics(item)}
                          className="inline-flex min-h-11 items-center justify-center rounded-full border border-slate-300 px-3 text-sm font-semibold text-slate-700"
                        >
                          Share
                        </button>
                        <button
                          type="button"
                          onClick={() => openDelete(item)}
                          className="inline-flex min-h-11 items-center justify-center rounded-full bg-rose-600 px-3 text-sm font-semibold text-white"
                        >
                          Delete
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
                  )}
                </>
              ) : null}
            </HostSectionSlot>

          <HostSectionSlot id="coupons" activeId={displaySection}>
            <OrganizerCouponsPanel />
          </HostSectionSlot>

          <HostSectionSlot id="vendor-codes" activeId={displaySection}>
            <VendorWorkspacePanel />
          </HostSectionSlot>

          <HostSectionSlot id="check-in" activeId={displaySection}>
              <OrganizerCheckInPanel events={rows} />
          </HostSectionSlot>

          <HostSectionSlot id="waitlist" activeId={displaySection}>
              <OrganizerInterestPanel events={rows} />
          </HostSectionSlot>
        </div>
      </motion.div>

      {/* Desktop layout (unchanged). */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: "easeOut" }}
        className={`hidden min-w-0 lg:grid grid-cols-1 gap-4 ${hideAnalyticsChrome ? "lg:grid-cols-1" : "lg:grid-cols-[220px_minmax(0,1fr)]"}`}
      >
        {!hideAnalyticsChrome ? <OrganizerSidebar activeSection={activeSection} onSectionChange={setActiveSection} /> : null}

        <section className="min-w-0 space-y-4">
          {!hideAnalyticsChrome ? (
          <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0 pr-1">
              <h1 className="text-2xl font-bold">Event Analytics</h1>
              <p className="text-sm text-slate-600">
                Track event performance, booking activity, and submissions in one place.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              {showBackToUserDashboard ? (
                <Link
                  to="/dashboard/user"
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-soft transition hover:bg-slate-50"
                >
                  Back to User Dashboard
                </Link>
              ) : null}
              {displaySection === "my-events" ? (
                <button
                  type="button"
                  onClick={openCreate}
                  className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-soft"
                >
                  Create New Event
                </button>
              ) : null}
            </div>
          </header>
          ) : displaySection === "my-events" ? (
          <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-slate-900">My events</h2>
              <p className="text-sm text-slate-600">Create, edit, and track review status.</p>
            </div>
            <MyEventsActionBar onCreate={openCreate} />
          </header>
          ) : null}

          {error && !isFormOpen ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
              {error}
            </div>
          ) : null}
          {success && !isFormOpen ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
              {success}
            </div>
          ) : null}

          <div className="relative min-h-[12rem]">
          <WorkspaceTabSwitchLoader show={sectionSwitching && !embedded} label="Loading" />
          <HostSectionSlot id="overview" activeId={displaySection} className="space-y-4">
              <Suspense fallback={<p className="text-sm text-slate-500">Loading analytics…</p>}>
                <OrganizerInsightsPanel
                  events={rows}
                  refreshKey={analyticsRefreshKey}
                  organizerBookings={overviewBookings}
                />
              </Suspense>
          </HostSectionSlot>

          <HostSectionSlot id="shared" activeId={displaySection} className="space-y-4">
              <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-soft">
                <h2 className="text-lg font-bold text-slate-900">Shared with me</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Events you accepted an analytics invitation for. Pending invites appear only after you accept
                  the email link.
                </p>
                {inviteNotice ? (
                  <p className="mt-3 text-sm font-medium text-emerald-700">{inviteNotice}</p>
                ) : null}
                {inviteError ? (
                  <p className="mt-3 text-sm font-medium text-rose-700">{inviteError}</p>
                ) : null}
                <div className="mt-4">
                  <SharedAnalyticsList
                    selectedEventId={sharedEventId}
                    onOpenEvent={openSharedEvent}
                    reloadKey={sharedListKey}
                  />
                </div>
              </div>
              {sharedEventId ? (
                <>
                  <Suspense fallback={<p className="text-sm text-slate-500">Loading analytics…</p>}>
                    <OrganizerInsightsPanel
                      fixedEventId={sharedEventId}
                      refreshKey={analyticsRefreshKey}
                      sharedAccessBanner={
                        sharedOwnerLabel
                          ? `Shared by ${sharedOwnerLabel} · view only`
                          : "Shared access · view only"
                      }
                    />
                  </Suspense>
                </>
              ) : null}
          </HostSectionSlot>

          <HostSectionSlot id="my-events" activeId={displaySection} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-soft">
              {hideAnalyticsChrome ? null : (
                <h2 className="text-lg font-semibold text-slate-900">My Events</h2>
              )}
              {loading ? (
                <div className="mt-4 flex items-center gap-2 text-sm text-slate-600">
                  <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700" />
                  Loading your events...
                </div>
              ) : null}
              {!loading && rows.length === 0 ? (
                <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                  <p className="text-sm font-medium text-slate-700">No events submitted yet.</p>
                  <button
                    type="button"
                    onClick={openCreate}
                    className="mt-3 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white"
                  >
                    Create Your First Event
                  </button>
                </div>
              ) : null}
              {!loading && rows.length > 0 ? (
                <>
                  <div className={hideAnalyticsChrome ? "mt-1" : "mt-3"}>
                    <MyEventsLifecycleTabs
                      active={myEventsLifecycleTab}
                      onChange={setMyEventsLifecycleTab}
                      counts={myEventsLifecycleCounts}
                    />
                  </div>
                  {filteredMyEvents.length === 0 ? (
                    <div className="mt-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center">
                      <p className="text-sm font-medium text-slate-600">{myEventsEmptyCopy}</p>
                    </div>
                  ) : (
                <>
                  <div className="mt-3 space-y-2 md:hidden">
                    {filteredMyEvents.map((item) => (
                      <article key={`m-org-event-${item.id}`} className="rounded-xl border border-slate-200 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900">{item.title}</p>
                          <span className={`rounded-full px-2 py-1 text-[11px] font-semibold uppercase ${getStatusBadgeClass(item.status)}`}>
                            {item.status}
                          </span>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-slate-600">
                          <p><span className="font-semibold">Date:</span> {formatDateUS(item.event_date) || (item.pre_sale ? "TBA" : "—")}</p>
                          <p><span className="font-semibold">City:</span> {item.city_name || "-"}</p>
                          <p className="col-span-2"><span className="font-semibold">Price:</span> {formatCurrency(item.price || 0)}</p>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">{getStatusNote(item.status, item.review_note)}</p>
                        {String(item.status || "").toLowerCase() === "approved" ? (
                          <label className="mt-2 flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={isOrganizerAcceptBookings(item)}
                              onChange={(e) => handleToggleAcceptBookings(item, e.target.checked)}
                              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                            />
                            Accept tickets
                          </label>
                        ) : null}
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <EventViewLink
                            item={item}
                            className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700"
                          />
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            disabled={!canOrganizerEditEvent(item)}
                            title={
                              canOrganizerEditEvent(item)
                                ? "Edit event"
                                : "Locked until admin approval"
                            }
                            className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => openShareAnalytics(item)}
                            className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700"
                          >
                            Share
                          </button>
                          <button
                            type="button"
                            onClick={() => openDelete(item)}
                            className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white"
                          >
                            Delete
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                <div className="mt-3 hidden md:block">
                  <ScrollableTableFrame minWidthClass="min-w-[900px]" maxHeightClass="max-h-[min(60vh,36rem)]">
                  <table className="w-full table-fixed text-left text-sm">
                    <colgroup>
                      <col className="w-[28%]" />
                      <col className="w-[11%]" />
                      <col className="w-[12%]" />
                      <col className="w-[9%]" />
                      <col className="w-[12%]" />
                      <col className="w-[10%]" />
                      <col className="w-[18%]" />
                    </colgroup>
                    <thead className="sticky top-0 z-[1] border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide">Event Title</th>
                        <th className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide whitespace-nowrap">Date</th>
                        <th className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide">City</th>
                        <th className="px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide">Price</th>
                        <th className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide">Status</th>
                        <th className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide">Accept tickets</th>
                        <th className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMyEvents.map((item) => (
                        <tr key={item.id} className="border-b border-slate-100 hover:bg-slate-50">
                          <td className="px-3 py-2.5 font-medium text-slate-900">
                            <span className="line-clamp-2" title={item.title || ""}>
                              {item.title}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{formatDateUS(item.event_date) || (item.pre_sale ? "TBA" : "—")}</td>
                          <td className="px-3 py-2.5 text-slate-600">
                            <span className="block truncate" title={item.city_name || ""}>
                              {item.city_name || "-"}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap text-slate-600">
                            {formatCurrency(item.price || 0)}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`rounded-full px-2 py-1 text-xs font-semibold uppercase ${getStatusBadgeClass(item.status)}`}
                            >
                              {item.status}
                            </span>
                            <p className="mt-1 line-clamp-2 text-xs text-slate-500">
                              {getStatusNote(item.status, item.review_note)}
                            </p>
                          </td>
                          <td className="px-3 py-2.5">
                            {String(item.status || "").toLowerCase() === "approved" ? (
                              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                                <input
                                  type="checkbox"
                                  checked={isOrganizerAcceptBookings(item)}
                                  onChange={(e) => handleToggleAcceptBookings(item, e.target.checked)}
                                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                />
                                On
                              </label>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <EventViewLink
                                item={item}
                                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700"
                              />
                              <button
                                type="button"
                                onClick={() => openEdit(item)}
                                disabled={!canOrganizerEditEvent(item)}
                                title={
                                  canOrganizerEditEvent(item)
                                    ? "Edit event"
                                    : "Locked until admin approval"
                                }
                                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => openShareAnalytics(item)}
                                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700"
                              >
                                Share
                              </button>
                              <button
                                type="button"
                                onClick={() => openDelete(item)}
                                className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </ScrollableTableFrame>
                </div>
                </>
                  )}
                </>
              ) : null}
            </HostSectionSlot>

          <HostSectionSlot id="coupons" activeId={displaySection}>
            <OrganizerCouponsPanel />
          </HostSectionSlot>

          <HostSectionSlot id="vendor-codes" activeId={displaySection}>
            <VendorWorkspacePanel />
          </HostSectionSlot>

          <HostSectionSlot id="check-in" activeId={displaySection}>
              <OrganizerCheckInPanel events={rows} />
          </HostSectionSlot>

          <HostSectionSlot id="waitlist" activeId={displaySection}>
              <OrganizerInterestPanel events={rows} />
          </HostSectionSlot>
          </div>
        </section>
      </motion.div>
        </>
      ) : null}

      {isFormOpen
        ? createPortal(
            <div className="fixed inset-0 z-[210] flex items-start justify-center bg-slate-900/45 p-0 sm:items-center sm:p-4">
              <div className="popup-modal flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
                <div className="z-10 flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 bg-white/95 px-5 py-4 backdrop-blur">
                  <div>
                    <h3 className="text-lg font-semibold">{editingEvent ? "Edit Event Listing" : "Create New Event Listing"}</h3>
                    <p className="mt-0.5 text-sm text-slate-500">
                      Add complete event details so attendees can discover and book confidently.
                    </p>
                  </div>
                  <button type="button" onClick={closeForm} className="text-sm font-semibold text-slate-500 hover:text-slate-700">
                    Close
                  </button>
                </div>

                <form
                  id="organizer-event-form"
                  ref={formPanelRef}
                  noValidate
                  onSubmit={submitForm}
                  className="hide-scrollbar grid min-h-0 flex-1 grid-cols-1 content-start gap-3 overflow-y-auto p-5 sm:grid-cols-2"
                >
              <FormField label="Event Title" hint="Use a clear title attendees can instantly understand." example="Summer Startup Mixer" className="sm:col-span-2">
                <input
                  required
                  value={form.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                />
              </FormField>
              <FormField label="Description" hint="Describe the experience, audience, and key value. Use formatting for lists and emphasis." example="Founder networking with live panel and Q&A." className="sm:col-span-2">
                <RichTextEditor
                  value={form.description}
                  onChange={(next) => setForm((prev) => ({ ...prev, description: next }))}
                  placeholder="Describe the experience, audience, and key value…"
                />
              </FormField>
              <FormField label="Schedule Type" hint="Select how attendees can pick event dates." className="sm:col-span-2">
                <FilterPopupField
                  label="Schedule"
                  value={scheduleTypeLabel}
                  isActive={activeFormPanel === "schedule"}
                  onToggle={(e) => {
                    e.stopPropagation();
                    setActiveFormPanel((prev) => (prev === "schedule" ? null : "schedule"));
                  }}
                  usePortal={false}
                  panelClassName="w-full min-w-[260px]"
                  panelContent={
                    <div className="space-y-1">
                      {[
                        { value: "single", label: "Single Date Event" },
                        { value: "multiple", label: "Multiple Dates Event" },
                        { value: "range", label: "Date Range Event" }
                      ].map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => {
                            setForm((prev) => ({ ...prev, schedule_type: item.value }));
                            setActiveFormPanel(null);
                          }}
                          className="flex w-full items-center rounded-xl px-2.5 py-2 text-sm text-slate-700 transition hover:bg-slate-50"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  }
                />
              </FormField>
              {form.schedule_type === "single" ? (
                <FormField
                  label="Event Date"
                  hint={
                    form.pre_sale
                      ? "Optional during pre-sale. Leave blank and the public page will say the date is still to be announced."
                      : "Choose the primary date for this event."
                  }
                  className="sm:col-span-2"
                >
                  <FilterPopupField
                    label="Date"
                    value={
                      form.event_date
                        ? formatDateUS(form.event_date)
                        : form.pre_sale
                          ? "Date to be announced"
                          : "Select event date"
                    }
                    isActive={activeFormPanel === "event_date"}
                    onToggle={(e) => {
                      e.stopPropagation();
                      setActiveFormPanel((prev) => (prev === "event_date" ? null : "event_date"));
                    }}
                    usePortal={false}
                    panelClassName="w-fit max-w-[calc(100vw-2rem)]"
                    panelContent={
                      <AirbnbDatePickerPanel
                        value={form.event_date}
                        onChange={(next) => setForm((prev) => ({ ...prev, event_date: next }))}
                        closeOnSelect
                        onClose={() => setActiveFormPanel(null)}
                      />
                    }
                  />
                  {form.pre_sale && form.event_date ? (
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, event_date: "" }))}
                      className="mt-2 text-xs font-semibold text-slate-600 underline-offset-2 hover:underline"
                    >
                      Clear date — announce later
                    </button>
                  ) : null}
                </FormField>
              ) : null}
              {form.schedule_type === "multiple" ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:col-span-2">
                  <p className="text-sm font-semibold text-slate-900">Select Multiple Dates</p>
                  <p className="mt-0.5 text-xs text-slate-500">Click dates in the calendar to add or remove them.</p>
                  <div className="mt-3 overflow-x-auto">
                    <DatePicker
                      inline
                      selected={parseDateValue(form.event_dates[0])}
                      onChange={(date) => {
                        if (!date) {
                          return;
                        }
                        const value = formatDateValue(date);
                        setForm((prev) => {
                          const exists = prev.event_dates.includes(value);
                          const nextDates = exists
                            ? prev.event_dates.filter((item) => item !== value)
                            : [...prev.event_dates, value].sort();
                          return {
                            ...prev,
                            event_dates: nextDates
                          };
                        });
                      }}
                      minDate={new Date()}
                      monthsShown={2}
                      dayClassName={(date) =>
                        form.event_dates.includes(formatDateValue(date)) ? "multi-selected-day" : undefined
                      }
                      calendarClassName="airbnb-calendar"
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {form.event_dates.length ? (
                      form.event_dates.map((dateItem) => (
                        <button
                          key={dateItem}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              event_dates: prev.event_dates.filter((item) => item !== dateItem)
                            }))
                          }
                          className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700"
                        >
                          {formatDateUS(dateItem)} ×
                        </button>
                      ))
                    ) : (
                      <p className="text-xs text-slate-500">No dates selected yet.</p>
                    )}
                  </div>
                </div>
              ) : null}
              {form.schedule_type === "range" ? (
                <>
                  <FormField label="Start Date" hint="Beginning date of the event range.">
                    <FilterPopupField
                      label="Start Date"
                      value={form.event_start_date ? formatDateUS(form.event_start_date) : "Select start date"}
                      isActive={activeFormPanel === "event_start_date"}
                      onToggle={(e) => {
                        e.stopPropagation();
                        setActiveFormPanel((prev) => (prev === "event_start_date" ? null : "event_start_date"));
                      }}
                      usePortal={false}
                      panelClassName="w-fit max-w-[calc(100vw-2rem)]"
                      panelContent={
                        <AirbnbDatePickerPanel
                          value={form.event_start_date}
                          onChange={(next) => setForm((prev) => ({ ...prev, event_start_date: next }))}
                          closeOnSelect
                          onClose={() => setActiveFormPanel(null)}
                        />
                      }
                    />
                  </FormField>
                  <FormField label="End Date" hint="Ending date of the event range.">
                    <FilterPopupField
                      label="End Date"
                      value={form.event_end_date ? formatDateUS(form.event_end_date) : "Select end date"}
                      isActive={activeFormPanel === "event_end_date"}
                      onToggle={(e) => {
                        e.stopPropagation();
                        setActiveFormPanel((prev) => (prev === "event_end_date" ? null : "event_end_date"));
                      }}
                      usePortal={false}
                      panelClassName="w-fit max-w-[calc(100vw-2rem)]"
                      panelContent={
                        <AirbnbDatePickerPanel
                          value={form.event_end_date}
                          onChange={(next) => setForm((prev) => ({ ...prev, event_end_date: next }))}
                          closeOnSelect
                          onClose={() => setActiveFormPanel(null)}
                        />
                      }
                    />
                  </FormField>
                </>
              ) : null}
              <FormField
                label="Event Time"
                hint={
                  form.pre_sale
                    ? "Optional during pre-sale. Leave blank if the start time is still to be announced."
                    : "Optional event start time."
                }
                example="18:30"
              >
                <input
                  type="time"
                  value={form.event_time}
                  onChange={(e) => setForm((prev) => ({ ...prev, event_time: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                />
              </FormField>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:col-span-2">
                <p className="text-sm font-semibold text-slate-900">Event Location</p>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField
                    label="Venue Name"
                    hint={
                      form.pre_sale
                        ? "Optional during pre-sale. Guests will see a friendly “to be announced” note until you add it."
                        : "Name of the venue where event is hosted."
                    }
                    example="Downtown Convention Center"
                    className="sm:col-span-2"
                  >
                    <input
                      required={!form.pre_sale}
                      value={form.venue_name}
                      onChange={(e) => setForm((prev) => ({ ...prev, venue_name: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    />
                  </FormField>
                  <FormField label="Venue Address" hint="Street address for map and navigation." example="456 Market Street, San Francisco" className="sm:col-span-2">
                    <input
                      value={form.venue_address}
                      onChange={(e) => setForm((prev) => ({ ...prev, venue_address: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    />
                  </FormField>
                  <FormField label="Google Maps Link" hint="Optional direct map URL for the event location." example="https://maps.google.com/..." className="sm:col-span-2">
                    <input
                      type="url"
                      value={form.google_maps_link}
                      onChange={(e) => setForm((prev) => ({ ...prev, google_maps_link: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    />
                  </FormField>
                </div>
              </div>
              <FormField
                label={form.pre_sale ? "Pre-sale cities" : "City"}
                hint={
                  form.pre_sale
                    ? "Select every city where this pre-sale should appear. Guests pick one of these cities on the interest form."
                    : "City where this event is being held."
                }
              >
                {form.pre_sale ? (
                  <div className="hide-scrollbar max-h-56 space-y-1 overflow-y-auto rounded-xl border border-slate-300 bg-white p-2">
                    {cities.map((city) => {
                      const checked = (form.pre_sale_city_ids || []).some(
                        (id) => String(id) === String(city.value)
                      );
                      return (
                        <label
                          key={city.value}
                          className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setForm((prev) => {
                                const current = Array.isArray(prev.pre_sale_city_ids)
                                  ? prev.pre_sale_city_ids.map((id) => Number(id))
                                  : [];
                                const nextIds = e.target.checked
                                  ? [...new Set([...current, Number(city.value)])]
                                  : current.filter((id) => id !== Number(city.value));
                                return {
                                  ...prev,
                                  pre_sale_city_ids: nextIds,
                                  city_id: nextIds[0] ? String(nextIds[0]) : prev.city_id
                                };
                              });
                            }}
                            className="h-4 w-4 rounded border-slate-300"
                          />
                          {city.label}
                        </label>
                      );
                    })}
                    <p className="px-2 pt-1 text-[11px] text-slate-500">
                      {selectedPreSaleCityLabels.length
                        ? selectedPreSaleCityLabels.join(" · ")
                        : "Choose at least one city."}
                    </p>
                  </div>
                ) : (
                <FilterPopupField
                  label="City"
                  value={selectedCityLabel}
                  isActive={activeFormPanel === "city"}
                  onToggle={(e) => {
                    e.stopPropagation();
                    setActiveFormPanel((prev) => (prev === "city" ? null : "city"));
                  }}
                  usePortal={false}
                  panelClassName="w-full min-w-[240px]"
                  panelContent={
                    <div className="hide-scrollbar max-h-56 space-y-0.5 overflow-y-auto pr-1">
                      {cities.map((city) => (
                        <button
                          key={city.value}
                          type="button"
                          onClick={() => {
                            setForm((prev) => ({ ...prev, city_id: String(city.value) }));
                            setActiveFormPanel(null);
                          }}
                          className="flex w-full items-center rounded-xl px-2.5 py-2 text-sm text-slate-700 transition hover:bg-slate-50"
                        >
                          {city.label}
                        </button>
                      ))}
                    </div>
                  }
                />
                )}
              </FormField>
              <FormField label="Category" hint="Choose the best matching event category.">
                <FilterPopupField
                  label="Category"
                  value={selectedCategoryLabel}
                  isActive={activeFormPanel === "category"}
                  onToggle={(e) => {
                    e.stopPropagation();
                    setActiveFormPanel((prev) => (prev === "category" ? null : "category"));
                  }}
                  usePortal={false}
                  panelClassName="w-full min-w-[240px]"
                  panelContent={
                    <div className="hide-scrollbar max-h-56 space-y-0.5 overflow-y-auto pr-1">
                      {categories.map((category) => (
                        <button
                          key={category.value}
                          type="button"
                          onClick={() => {
                            setForm((prev) => ({ ...prev, category_id: String(category.value) }));
                            setActiveFormPanel(null);
                          }}
                          className="flex w-full items-center rounded-xl px-2.5 py-2 text-sm text-slate-700 transition hover:bg-slate-50"
                        >
                          {category.label}
                        </button>
                      ))}
                    </div>
                  }
                />
              </FormField>
              <FormField
                label="Where tickets are sold"
                hint={
                  form.pre_sale
                    ? "Optional during pre-sale. You can choose where tickets are sold later."
                    : showPlatformTicketOptions
                      ? "Choose whether guests buy on an external ticketing page or book directly on this site."
                      : "List an external ticket link, or request on-site sales through Book My Tickets."
                }
                className="sm:col-span-2"
              >
                {showPlatformTicketOptions ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 ring-1 ring-slate-900/[0.04]">
                      <input
                        type="radio"
                        name="ticket_sales_mode"
                        value="external"
                        checked={(form.ticket_sales_mode || "external") === "external"}
                        disabled={editingPlatformEvent && !canSellPlatformTickets}
                        onChange={() =>
                          setForm((prev) => ({
                            ...prev,
                            ticket_sales_mode: "external"
                          }))
                        }
                        className="mt-1"
                      />
                      <span>
                        <span className="block text-sm font-semibold text-slate-900">External site</span>
                        <span className="mt-0.5 block text-xs text-slate-600">
                          Link out to Eventbrite, Ticketmaster, your own checkout, etc.
                        </span>
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 ring-1 ring-slate-900/[0.04]">
                      <input
                        type="radio"
                        name="ticket_sales_mode"
                        value="platform"
                        checked={(form.ticket_sales_mode || "external") === "platform"}
                        onChange={() =>
                          setForm((prev) => ({
                            ...prev,
                            ticket_sales_mode: "platform",
                            ticket_link: ""
                          }))
                        }
                        className="mt-1"
                      />
                      <span>
                        <span className="block text-sm font-semibold text-slate-900">On this site</span>
                        <span className="mt-0.5 block text-xs text-slate-600">
                          Guests book through checkout on the public event page after approval.
                        </span>
                      </span>
                    </label>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 ring-1 ring-slate-900/[0.04]">
                      <input type="radio" name="ticket_sales_mode" value="external" checked readOnly className="mt-1" />
                      <span>
                        <span className="block text-sm font-semibold text-slate-900">External site</span>
                        <span className="mt-0.5 block text-xs text-slate-600">
                          Link out to your ticketing provider (default for new events).
                        </span>
                      </span>
                    </label>
                    <div className="rounded-xl border border-brand-200 bg-brand-50/80 px-4 py-3 text-sm text-slate-800">
                      <p className="font-semibold text-slate-900">Do you want to host your event on Book My Tickets?</p>
                      <p className="mt-1 text-slate-700">
                        Sell tickets on our site with checkout, seat counts, and analytics. Submit a short request — we
                        review and enable on-site sales for your account.
                      </p>
                      <button
                        type="button"
                        onClick={openPlatformTicketRequest}
                        className="mt-3 inline-flex rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
                      >
                        Send hosting request
                      </button>
                    </div>
                  </div>
                )}
                {editingPlatformEvent && !canSellPlatformTickets ? (
                  <p className="mt-2 text-xs text-slate-600">
                    This event uses on-site checkout. Use{" "}
                    <button
                      type="button"
                      onClick={openPlatformTicketRequest}
                      className="font-semibold text-brand-700 underline-offset-2 hover:underline"
                    >
                      Send hosting request
                    </button>{" "}
                    if you need to change ticket settings.
                  </p>
                ) : null}
              </FormField>
              {(form.ticket_sales_mode || "external") === "external" ? (
                <FormField
                  label="Ticket link"
                  hint={
                    form.pre_sale
                      ? "Optional during pre-sale. Paste the full URL to your ticketing page when it is ready."
                      : "Required for external sales. Paste the full URL to your ticketing page."
                  }
                  example="https://tickets.example.com/event-123"
                  className="sm:col-span-2"
                >
                  <input
                    type="url"
                    value={form.ticket_link}
                    onChange={(e) => setForm((prev) => ({ ...prev, ticket_link: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </FormField>
              ) : null}
              <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 sm:col-span-2">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={Boolean(form.is_yay_deal_event)}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        is_yay_deal_event: e.target.checked,
                        deal_event_discount_code: e.target.checked ? prev.deal_event_discount_code : ""
                      }))
                    }
                    className="mt-1 h-4 w-4 rounded border-amber-300 text-slate-900 focus:ring-amber-500"
                  />
                  <div>
                    <span className="text-sm font-semibold text-slate-900">Exclusive deal event</span>
                    <p className="mt-1 text-xs text-slate-600">
                      Mark this as a premium deal-style listing. Guests will need to log in to see full details and the
                      discount code on the public events page.
                    </p>
                  </div>
                </label>
                {form.is_yay_deal_event ? (
                  <div className="mt-4">
                    <FormField
                      label="Discount code"
                      hint="Shown to logged-in visitors on the event page (not visible to guests)."
                      example="SAVE20"
                    >
                      <input
                        value={form.deal_event_discount_code}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, deal_event_discount_code: e.target.value }))
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                        placeholder="Enter code"
                        autoComplete="off"
                      />
                    </FormField>
                  </div>
                ) : null}
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:col-span-2">
                <p className="text-sm font-semibold text-slate-900">Listing &amp; checkout options</p>
                <p className="mt-1 text-xs text-slate-600">
                  Control whether this event appears on the events page and what buyers see at checkout.
                </p>
                <div className="mt-4 space-y-4">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={Boolean(form.show_on_events_page)}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, show_on_events_page: e.target.checked }))
                      }
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                    />
                    <span>
                      <span className="block text-sm font-medium text-slate-900">Show on bookmytickets.us</span>
                      <span className="block text-xs text-slate-500">
                        When off, this event is hidden from the public site — events page, home, and public detail links
                        (same as admin inactive). Ticket acceptance is controlled separately from My Events.
                      </span>
                    </span>
                  </label>

                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={Boolean(form.sold_out)}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          sold_out: e.target.checked,
                          pre_sale: e.target.checked ? false : prev.pre_sale
                        }))
                      }
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                    />
                    <span>
                      <span className="block text-sm font-medium text-slate-900">Sold out</span>
                      <span className="block text-xs text-slate-500">
                        When on, the event page shows a sold-out message and a waitlist form instead of ticket
                        purchase. Uncheck and save to restore normal checkout. Waitlist entries stay on the Interest
                        tab.
                      </span>
                    </span>
                  </label>

                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={Boolean(form.pre_sale)}
                      onChange={(e) =>
                        setForm((prev) => {
                          const on = e.target.checked;
                          const seeded = Array.isArray(prev.pre_sale_city_ids) && prev.pre_sale_city_ids.length
                            ? prev.pre_sale_city_ids
                            : prev.city_id
                              ? [Number(prev.city_id)]
                              : [];
                          return {
                            ...prev,
                            pre_sale: on,
                            sold_out: on ? false : prev.sold_out,
                            pre_sale_city_ids: on ? seeded : prev.pre_sale_city_ids,
                            seating_mode: on ? SEATING_MODES.GENERAL : prev.seating_mode
                          };
                        })
                      }
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                    />
                    <span>
                      <span className="block text-sm font-medium text-slate-900">Pre-sale</span>
                      <span className="block text-xs text-slate-500">
                        Collect interest before tickets go on sale. Date, venue, and seating can wait. The event
                        lists in every city you select, and guests fill a short pre-sale form. Uncheck and save to
                        open normal checkout — saved requests stay on the Interest tab.
                      </span>
                    </span>
                  </label>

                  {(form.ticket_sales_mode || "external") === "platform" ? (
                    <>
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          checked={Boolean(form.coupon_codes_enabled)}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, coupon_codes_enabled: e.target.checked }))
                          }
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                        />
                        <span>
                          <span className="block text-sm font-medium text-slate-900">Coupon codes</span>
                          <span className="block text-xs text-slate-500">
                            When off, the coupon field is hidden on the booking cart.
                          </span>
                        </span>
                      </label>

                      <div>
                        <label className="flex cursor-pointer items-start gap-3">
                          <input
                            type="checkbox"
                            checked={Boolean(form.service_fee_enabled)}
                            onChange={(e) =>
                              setForm((prev) => ({ ...prev, service_fee_enabled: e.target.checked }))
                            }
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                          />
                          <span>
                            <span className="block text-sm font-medium text-slate-900">Service fee</span>
                            <span className="block text-xs text-slate-500">
                              When on, a ~4.373% service fee is added to the buyer total after discounts. When off, no
                              service fee is charged.
                            </span>
                          </span>
                        </label>
                      </div>

                      <div>
                        <label className="flex cursor-pointer items-start gap-3">
                          <input
                            type="checkbox"
                            checked={Boolean(form.platform_fee_enabled)}
                            onChange={(e) =>
                              setForm((prev) => ({ ...prev, platform_fee_enabled: e.target.checked }))
                            }
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                          />
                          <span>
                            <span className="block text-sm font-medium text-slate-900">Platform fee</span>
                            <span className="block text-xs text-slate-500">
                              Optional extra fee added after discounts, separate from the service fee.
                            </span>
                          </span>
                        </label>
                        {form.platform_fee_enabled ? (
                          <div className="mt-3 ml-7 grid gap-3 sm:grid-cols-2">
                            <select
                              value={
                                form.platform_fee_type === "fixed"
                                  ? "fixed"
                                  : form.platform_fee_type === "fixed_per_seat"
                                    ? "fixed_per_seat"
                                    : "percent"
                              }
                              onChange={(e) =>
                                setForm((prev) => ({ ...prev, platform_fee_type: e.target.value }))
                              }
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                            >
                              <option value="percent">Percent</option>
                              <option value="fixed">Fixed per booking (USD)</option>
                              <option value="fixed_per_seat">Fixed per seat (USD)</option>
                            </select>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={form.platform_fee_value}
                              onChange={(e) =>
                                setForm((prev) => ({ ...prev, platform_fee_value: e.target.value }))
                              }
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                              placeholder={
                                form.platform_fee_type === "fixed" ||
                                form.platform_fee_type === "fixed_per_seat"
                                  ? "e.g. 1.00"
                                  : "e.g. 3"
                              }
                            />
                          </div>
                        ) : null}
                      </div>

                      <div>
                        <label className="flex cursor-pointer items-start gap-3">
                          <input
                            type="checkbox"
                            checked={Boolean(form.vendor_code_enabled)}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                vendor_code_enabled: e.target.checked
                              }))
                            }
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                          />
                          <span>
                            <span className="block text-sm font-medium text-slate-900">
                              Vendor link tracking
                            </span>
                            <span className="block text-xs text-slate-500">
                              Invite partners from the Vendor tab and set a discount per partner (% or flat, per
                              booking or per seat). Bookings from those links are attributed automatically.
                            </span>
                          </span>
                        </label>
                      </div>
                    </>
                  ) : null}

                  {(form.ticket_sales_mode || "external") === "platform" ? (
                    <div>
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          checked={Boolean(form.sponsor_tickets_enabled)}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              sponsor_tickets_enabled: e.target.checked
                            }))
                          }
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                        />
                        <span>
                          <span className="block text-sm font-medium text-slate-900">
                            Allow free sponsor &amp; guest tickets
                          </span>
                          <span className="block text-xs text-slate-500">
                            You’ll be able to issue free tickets for sponsors, partners, or VIP guests from your event
                            page. Regular buyers won’t see this option. For reserved seating, pick seats on the chart as
                            usual — no payment is needed.
                          </span>
                        </span>
                      </label>
                    </div>
                  ) : null}

                  <div className="space-y-4">
                    <div>
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          checked={Boolean(form.sponsor_inquiry_enabled)}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              sponsor_inquiry_enabled: e.target.checked
                            }))
                          }
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                        />
                        <span>
                          <span className="block text-sm font-medium text-slate-900">
                            Become a Sponsor inquiries
                          </span>
                          <span className="block text-xs text-slate-500">
                            When on, a “Become a Sponsor” button appears on your event page with the contact details
                            below.
                          </span>
                        </span>
                      </label>
                      {form.sponsor_inquiry_enabled ? (
                        <div className="mt-3 ml-7 grid gap-3 sm:grid-cols-2">
                          <FormField
                            label="Sponsor contact email"
                            hint="Shown to visitors who tap Become a Sponsor."
                            example="sponsors@yourbrand.com"
                          >
                            <input
                              type="email"
                              value={form.sponsor_contact_email}
                              onChange={(e) =>
                                setForm((prev) => ({ ...prev, sponsor_contact_email: e.target.value }))
                              }
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                              placeholder="sponsors@yourbrand.com"
                              autoComplete="email"
                              required={Boolean(form.sponsor_inquiry_enabled)}
                            />
                          </FormField>
                          <FormField
                            label="Sponsor contact phone"
                            hint="Include country code when possible."
                            example="+1 214 555 0100"
                          >
                            <input
                              type="tel"
                              value={form.sponsor_contact_phone}
                              onChange={(e) =>
                                setForm((prev) => ({ ...prev, sponsor_contact_phone: e.target.value }))
                              }
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                              placeholder="+1 214 555 0100"
                              autoComplete="tel"
                              required={Boolean(form.sponsor_inquiry_enabled)}
                            />
                          </FormField>
                        </div>
                      ) : null}
                    </div>

                    <div>
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          checked={Boolean(form.influencer_partner_enabled)}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              influencer_partner_enabled: e.target.checked
                            }))
                          }
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                        />
                        <span>
                          <span className="block text-sm font-medium text-slate-900">
                            Become an Influencer Partner
                          </span>
                          <span className="block text-xs text-slate-500">
                            When on, an influencer partner button appears beside Sponsor. Use a separate email and phone
                            if you want.
                          </span>
                        </span>
                      </label>
                      {form.influencer_partner_enabled ? (
                        <div className="mt-3 ml-7 grid gap-3 sm:grid-cols-2">
                          <FormField
                            label="Influencer partner contact email"
                            hint="Shown to visitors who tap Become an Influencer Partner."
                            example="influencers@yourbrand.com"
                          >
                            <input
                              type="email"
                              value={form.influencer_partner_contact_email}
                              onChange={(e) =>
                                setForm((prev) => ({
                                  ...prev,
                                  influencer_partner_contact_email: e.target.value
                                }))
                              }
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                              placeholder="influencers@yourbrand.com"
                              autoComplete="email"
                              required={Boolean(form.influencer_partner_enabled)}
                            />
                          </FormField>
                          <FormField
                            label="Influencer partner contact phone"
                            hint="Include country code when possible."
                            example="+1 214 555 0199"
                          >
                            <input
                              type="tel"
                              value={form.influencer_partner_contact_phone}
                              onChange={(e) =>
                                setForm((prev) => ({
                                  ...prev,
                                  influencer_partner_contact_phone: e.target.value
                                }))
                              }
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
                              placeholder="+1 214 555 0199"
                              autoComplete="tel"
                              required={Boolean(form.influencer_partner_enabled)}
                            />
                          </FormField>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
              {(form.ticket_sales_mode || "external") === "platform" ? (
                <EventTicketLevelsEditor
                  optional={Boolean(form.pre_sale)}
                  levels={form.ticket_levels}
                  onChange={(ticket_levels) => setForm((prev) => ({ ...prev, ticket_levels }))}
                  tiersSort={form.ticket_tiers_sort || "price_asc"}
                  onTiersSortChange={(ticket_tiers_sort) =>
                    setForm((prev) => ({ ...prev, ticket_tiers_sort }))
                  }
                />
              ) : (
                <FormField label="Price (USD)" hint="Enter ticket price per person." example="29.99">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.price}
                    onChange={(e) => setForm((prev) => ({ ...prev, price: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </FormField>
              )}
              {(form.ticket_sales_mode || "external") === "platform" && !form.pre_sale ? (
                <>
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:col-span-2">
                    <p className="text-sm font-semibold text-slate-900">Seated and Non Seated Event</p>
                    <p className="mt-1 text-xs text-slate-600">
                      Non seated events use quantity pickers. Seated events open an interactive seat map for buyers.
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 px-3 py-2.5">
                        <input
                          type="radio"
                          name="seating_mode"
                          checked={normalizeSeatingMode(form.seating_mode) === SEATING_MODES.GENERAL}
                          onChange={() =>
                            setForm((prev) => ({ ...prev, seating_mode: SEATING_MODES.GENERAL }))
                          }
                          className="mt-1"
                        />
                        <span>
                          <span className="block text-sm font-medium text-slate-900">Non Seated Event</span>
                          <span className="block text-xs text-slate-500">Guests pick ticket quantities by tier.</span>
                        </span>
                      </label>
                      <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 px-3 py-2.5">
                        <input
                          type="radio"
                          name="seating_mode"
                          checked={normalizeSeatingMode(form.seating_mode) === SEATING_MODES.RESERVED}
                          onChange={() =>
                            setForm((prev) => ({ ...prev, seating_mode: SEATING_MODES.RESERVED }))
                          }
                          className="mt-1"
                        />
                        <span>
                          <span className="block text-sm font-medium text-slate-900">Seated Event</span>
                          <span className="block text-xs text-slate-500">Guests choose specific seats on a chart.</span>
                        </span>
                      </label>
                    </div>
                    {normalizeSeatingMode(form.seating_mode) === SEATING_MODES.RESERVED ? (
                      <div className="mt-3 space-y-3">
                        <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:gap-3">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={handleOpenSeatingDesigner}
                            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50 lg:min-h-0 lg:w-auto lg:py-2.5"
                          >
                            <LayoutGrid className="h-4 w-4" />
                            Design seating chart
                          </button>
                          <button
                            type="button"
                            disabled={!editingEvent?.id || !editingEvent?.seatsio_event_key || saving}
                            onClick={() => setSeatingChannelsModalOpen(true)}
                            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 transition hover:border-slate-400 disabled:opacity-50 lg:min-h-0 lg:w-auto lg:py-2.5"
                          >
                            <GitBranch className="h-4 w-4" />
                            Manage channels
                          </button>
                          {form.pending_seatsio_chart_key || editingEvent?.seatsio_chart_key ? (
                            <p className="text-xs text-emerald-700">
                              {editingEvent?.seatsio_event_key
                                ? "Seating chart linked."
                                : "Chart ready — click Submit Event to save the listing."}
                            </p>
                          ) : (
                            <p className="text-xs text-slate-500">
                              Open the designer, pick a chart type, draw seats, then Use this chart. Submit Event
                              saves the listing.
                            </p>
                          )}
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-700">
                          <p className="font-semibold text-slate-900">Correct tier mapping</p>
                          <p className="mt-1">
                            Keep ticket level, chart categories, and seat label prefixes aligned.
                          </p>
                          <div className="mt-2 space-y-1">
                            <p>Level 1 - Category 1 - e.g. (Platinum)</p>
                            <p>Level 2 - Category 2 - e.g. (Gold)</p>
                            <p>Level 3 - Category 3 - e.g. (Silver) and so on.</p>
                          </div>
                          <p className="mt-2 text-slate-500">
                            Example: if the ticket tier is Platinum, name seats like Platinum-A-14 and assign those
                            seats to the Platinum chart category.
                          </p>
                        </div>
                      </div>
                    ) : null}
                  </div>
                  {normalizeSeatingMode(form.seating_mode) !== SEATING_MODES.RESERVED ? (
                    <FormField
                      label="Total seats available"
                      hint="Maximum tickets guests can book on this site across all reservations. Booked seats update automatically."
                      example="250"
                      className="sm:col-span-2"
                    >
                      <input
                        type="number"
                        min={1}
                        max={50000}
                        step={1}
                        required
                        value={form.total_seats}
                        onChange={(e) => setForm((prev) => ({ ...prev, total_seats: e.target.value }))}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                        placeholder="e.g. 200"
                      />
                    </FormField>
                  ) : null}
                  {normalizeSeatingMode(form.seating_mode) !== SEATING_MODES.RESERVED ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600 sm:col-span-2">
                      Guests book through checkout on the public event page once approved. Seat count includes confirmed
                      bookings and short-term coupon holds.
                    </div>
                  ) : null}
                </>
              ) : null}
              <FormField
                label="Duration"
                hint="How long the event runs. Use hours and optional minutes (e.g. 2 hr 30 min)."
                example="2 hours, 30 minutes"
              >
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="0"
                    max="168"
                    placeholder="Hours"
                    value={form.duration_hours}
                    onChange={(e) => setForm((prev) => ({ ...prev, duration_hours: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  <input
                    type="number"
                    min="0"
                    max="59"
                    placeholder="Minutes"
                    value={form.duration_minutes}
                    onChange={(e) => setForm((prev) => ({ ...prev, duration_minutes: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>
              </FormField>
              <FormField label="Age Limit" hint="Set attendee age guidance for safety and clarity.">
                <FilterPopupField
                  label="Age"
                  value={form.age_limit || "All Ages"}
                  isActive={activeFormPanel === "age_limit"}
                  onToggle={(e) => {
                    e.stopPropagation();
                    setActiveFormPanel((prev) => (prev === "age_limit" ? null : "age_limit"));
                  }}
                  usePortal={false}
                  panelClassName="w-full min-w-[220px]"
                  panelContent={
                    <div className="space-y-0.5">
                      {["All Ages", "5 yrs +", "12 yrs +", "18 yrs +"].map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => {
                            setForm((prev) => ({ ...prev, age_limit: item }));
                            setActiveFormPanel(null);
                          }}
                          className="flex w-full items-center rounded-xl px-2.5 py-2 text-sm text-slate-700 transition hover:bg-slate-50"
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  }
                />
              </FormField>
              <FormField label="Languages" hint="List spoken languages separated by commas." example="English, Spanish" className="sm:col-span-2">
                <input
                  value={form.languages}
                  onChange={(e) => setForm((prev) => ({ ...prev, languages: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                />
              </FormField>
              <FormField label="Genres" hint="Add genres or themes separated by commas." example="Jazz, Soul, R&B" className="sm:col-span-2">
                <input
                  value={form.genres}
                  onChange={(e) => setForm((prev) => ({ ...prev, genres: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                />
              </FormField>
              <FormField
                label="Cover image"
                hint={`Upload the main banner (shown first). ${LISTING_BANNER_IMAGE_HINT} Optional gallery images below power the detail-page slideshow.`}
                className="sm:col-span-2"
              >
                <CloudinaryImageInput
                  value={form.image_url}
                  onChange={(url) => setForm((prev) => ({ ...prev, image_url: url }))}
                  disabled={saving}
                />
              </FormField>
              <div className="space-y-2 sm:col-span-2">
                <FormField
                  label="Additional banner images"
                  hint="Up to 12 extra photos for the event page carousel (same cover is not duplicated on save)."
                  className="!mb-0"
                >
                  <div className="space-y-2">
                    {(form.gallery_image_urls || []).map((row, idx) => (
                      <div key={`gal-${idx}`} className="flex gap-2">
                        <CloudinaryImageInput
                          compact
                          value={row}
                          onChange={(url) =>
                            setForm((prev) => {
                              const next = [...(prev.gallery_image_urls || [])];
                              next[idx] = url;
                              return { ...prev, gallery_image_urls: next };
                            })
                          }
                          disabled={saving}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              gallery_image_urls: (prev.gallery_image_urls || []).filter((_, i) => i !== idx)
                            }))
                          }
                          className="shrink-0 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      disabled={(form.gallery_image_urls || []).length >= 12}
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          gallery_image_urls: [...(prev.gallery_image_urls || []), ""]
                        }))
                      }
                      className="rounded-xl border border-dashed border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      + Add gallery image
                    </button>
                  </div>
                </FormField>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <FormField
                  label="YouTube promo videos"
                  hint="Optional. Up to 6 YouTube links shown as a promo slider for registered users (guests are prompted to login)."
                  className="!mb-0"
                >
                  <div className="space-y-2">
                    {(form.promo_video_urls || []).map((row, idx) => (
                      <div key={`promo-vid-${idx}`} className="flex gap-2">
                        <input
                          type="url"
                          value={row}
                          onChange={(e) =>
                            setForm((prev) => {
                              const next = [...(prev.promo_video_urls || [])];
                              next[idx] = e.target.value;
                              return { ...prev, promo_video_urls: next };
                            })
                          }
                          placeholder="https://www.youtube.com/watch?v=..."
                          className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                          disabled={saving}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              promo_video_urls: (prev.promo_video_urls || []).filter((_, i) => i !== idx)
                            }))
                          }
                          className="shrink-0 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      disabled={(form.promo_video_urls || []).length >= MAX_PROMO_VIDEOS}
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          promo_video_urls: [...(prev.promo_video_urls || []), ""]
                        }))
                      }
                      className="rounded-xl border border-dashed border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      + Add YouTube video
                    </button>
                  </div>
                </FormField>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:col-span-2">
                <p className="text-sm font-semibold text-slate-900">Event Highlights</p>
                <p className="mt-1 text-xs text-slate-500">Select all highlights that apply to this event.</p>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {eventHighlightOptions.map((option) => {
                    const isSelected = form.event_highlights.includes(option);
                    return (
                      <label
                        key={option}
                        className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 transition hover:border-slate-300"
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => {
                            setForm((prev) => ({
                              ...prev,
                              event_highlights: e.target.checked
                                ? [...prev.event_highlights, option]
                                : prev.event_highlights.filter((item) => item !== option)
                            }));
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                        />
                        <span>{option}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
                </form>
                <div className="popup-actions flex shrink-0 justify-end gap-2 border-t border-slate-200 bg-white px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                  <button
                    type="button"
                    onClick={closeForm}
                    className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    form="organizer-event-form"
                    disabled={saving}
                    className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {saving ? "Saving..." : editingEvent ? "Update Event" : "Submit Event"}
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}

      {isDeleteOpen
        ? createPortal(
            <div className="fixed inset-0 z-[210] flex items-center justify-center bg-slate-900/45 p-4">
              <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
                <h3 className="text-lg font-semibold text-slate-900">Delete Event Listing</h3>
                <p className="mt-2 text-sm text-slate-600">
                  Are you sure you want to delete "{deleteTarget?.title}"? This action cannot be undone.
                </p>
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsDeleteOpen(false)}
                    className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={confirmDelete}
                    disabled={saving}
                    className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {saving ? "Deleting..." : "Delete"}
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}

      {shareTarget
        ? createPortal(
            <div
              className="fixed inset-0 z-[210] flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[2px] lg:items-center lg:p-4"
              onClick={closeShareAnalytics}
              role="presentation"
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="share-analytics-title"
                className="flex max-h-[min(92dvh,40rem)] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl lg:rounded-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex justify-center pt-2 lg:hidden" aria-hidden="true">
                  <span className="h-1 w-10 rounded-full bg-slate-300" />
                </div>
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 pb-3 pt-2 lg:px-5 lg:pt-5">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-rose-600">Analytics</p>
                    <h3 id="share-analytics-title" className="mt-0.5 text-lg font-bold tracking-tight text-slate-900">
                      Share analytics
                    </h3>
                    <p className="mt-1 truncate text-sm text-slate-600" title={shareTarget.title || ""}>
                      {shareTarget.title || `Event #${shareTarget.id}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeShareAnalytics}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-slate-300 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 active:scale-[0.98] lg:min-h-0 lg:rounded-lg lg:px-2.5 lg:py-1 lg:text-xs"
                  >
                    Close
                  </button>
                </div>
                <div className="hide-scrollbar flex-1 overflow-y-auto px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:px-5 lg:pb-5">
                  <EventAnalyticsSharePanel
                    eventId={shareTarget.id}
                    eventTitle={shareTarget.title}
                    embedded
                  />
                </div>
              </div>
            </div>,
            document.body
          )
        : null}

      <PostSubmitFeedbackDialog
        open={postSubmitFeedback != null}
        title={postSubmitFeedback?.title ?? ""}
        description={postSubmitFeedback?.description ?? ""}
      />

      <OrganizerSeatingDesignerModal
        open={seatingModalOpen}
        onClose={() => setSeatingModalOpen(false)}
        eventId={editingEvent?.id}
        eventTitle={editingEvent?.title || form.title}
        initialChartKey={form.pending_seatsio_chart_key || editingEvent?.seatsio_chart_key || ""}
        onDraftChartReady={(chartKey) => {
          const key = String(chartKey || "").trim();
          if (!key) {
            return;
          }
          setForm((prev) => ({ ...prev, pending_seatsio_chart_key: key }));
        }}
        onSaved={(saved) => {
          const key = String(saved?.chart_key || "").trim();
          setForm((prev) => ({
            ...prev,
            pending_seatsio_chart_key: key || prev.pending_seatsio_chart_key
          }));
          setEditingEvent((prev) =>
            prev
              ? {
                  ...prev,
                  seating_mode: saved?.seating_mode || SEATING_MODES.RESERVED,
                  seatsio_chart_key: saved?.chart_key || prev.seatsio_chart_key,
                  seatsio_event_key: saved?.event_key || prev.seatsio_event_key
                }
              : prev
          );
          loadEvents();
        }}
      />
      <SeatingSideToast toast={formToast} />
      <OrganizerSeatingChannelsModal
        open={seatingChannelsModalOpen}
        onClose={() => setSeatingChannelsModalOpen(false)}
        eventId={editingEvent?.id}
        eventTitle={editingEvent?.title || form.title}
      />
    </>
  );
});

OrganizerDashboardPage.displayName = "OrganizerDashboardPage";

export default OrganizerDashboardPage;
