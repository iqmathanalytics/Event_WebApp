import { Link, useLocation, useParams } from "react-router-dom";
import { absoluteListingUrl, eventDetailPath, listingParamMatches } from "../utils/listingPaths";
import ShareListingButton from "../components/ShareListingButton";
import ListingFavoriteButton from "../components/ListingFavoriteButton";
import BecomeSponsorButton from "../components/BecomeSponsorButton";
import BecomeInfluencerPartnerButton from "../components/BecomeInfluencerPartnerButton";
import EventSponsorContactDetails from "../components/EventSponsorContactDetails";
import HomeSpotlightChip from "../components/HomeSpotlightChip";
import { LandingTagList } from "../components/ListingTagIcon";
import { useCanonicalListingUrl } from "../utils/useCanonicalListingUrl";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { FiCalendar, FiClock, FiMapPin, FiUser, FiYoutube } from "react-icons/fi";
import { BookOpen, CheckCircle, Clock, Globe, Mic, Ticket, Users } from "lucide-react";
import { fetchEventById, trackEventView, trackEventPresence } from "../services/eventService";
import { trackEventPageView } from "../utils/googleAnalytics";
import { recordVendorLinkHit } from "../services/vendorShareService";
import {
  getOrCreatePageSessionKey,
  getOrCreateVendorSessionKey,
  resolveVendorCodeForEvent
} from "../utils/vendorAttribution";
import { formatCurrency, formatDateUS, formatEventDuration, formatTime12Hour } from "../utils/format";
import { normalizeEventTicketSalesMode } from "../utils/eventTicketSalesMode";
import { resolveEventListPrice } from "../utils/eventTicketLevels";
import useAuth from "../hooks/useAuth";
import useCityFilter from "../hooks/useCityFilter";
import { useRouteContentReady } from "../context/RouteContentReadyContext";
import EventDetailBanner from "../components/EventDetailBanner";
import EventAirbnbBookingShell from "../components/EventAirbnbBookingShell";
import RichTextContent from "../components/RichTextContent";
import { isHomeFeaturedEvent } from "../utils/eventHomeFeatured";
import { viewerOwnsEvent } from "../utils/sponsorTickets";
import { isEventPast } from "../utils/eventSchedule";
import PastEventTicketsNotice from "../components/PastEventTicketsNotice";
import EventSoldOutWaitlistPanel from "../components/EventSoldOutWaitlistPanel";
import EventPreSalePanel from "../components/EventPreSalePanel";
import {
  eventHasAnnouncedVenue,
  isEventPreSale,
  preSaleCityLabels
} from "../utils/eventPreSale";

const EventTicketCheckoutPanel = lazy(() => import("../components/EventTicketCheckoutPanel"));
import { EXCLUSIVE_DEAL_EVENT_LABEL } from "../constants/brand";
import { parsePromoVideoUrls } from "../utils/youtubeVideo";

function resolveEventLoadError(err) {
  const status = err?.response?.status;
  const data = err?.response?.data;
  const code = data?.details?.code || "";
  const apiMessage = typeof data?.message === "string" && data.message.trim() ? data.message.trim() : "";

  if (code === "EVENT_PENDING") {
    return {
      code,
      title: "Coming soon",
      message:
        apiMessage ||
        "This event isn’t published yet. Please check back soon, or browse other events happening near you."
    };
  }
  if (code === "EVENT_UNAVAILABLE") {
    return {
      code,
      title: "Event unavailable",
      message:
        apiMessage ||
        "This event isn’t available right now. Please try again later or browse other events."
    };
  }
  if (code === "EVENT_NOT_FOUND" || status === 404) {
    return {
      code: code || "EVENT_NOT_FOUND",
      title: "Event not found",
      message:
        apiMessage ||
        "We couldn’t find this event. It may have been removed, or the link may be incorrect."
    };
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return {
      code: "NETWORK",
      title: "You’re offline",
      message: "Check your internet connection, then try opening this event again."
    };
  }
  return {
    code: "LOAD_FAILED",
    title: "Something went wrong",
    message: "We couldn’t load this event right now. Please try again in a moment."
  };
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

function getEmbedMapUrl(googleMapsLink, venueName, venueAddress) {
  if (!googleMapsLink) {
    return null;
  }
  try {
    const parsed = new URL(googleMapsLink);
    if (parsed.pathname.includes("/maps/embed") || parsed.searchParams.get("output") === "embed") {
      return googleMapsLink;
    }
    const queryText = parsed.searchParams.get("q") || parsed.searchParams.get("query");
    if (queryText) {
      return `https://www.google.com/maps?q=${encodeURIComponent(queryText)}&output=embed`;
    }
  } catch (_err) {
    // fall back below for non-standard URL formats
  }

  const fallback = venueAddress || venueName || googleMapsLink;
  return `https://www.google.com/maps?q=${encodeURIComponent(fallback)}&output=embed`;
}

/** Desktop-only action row (top-right of the details card). Phones use inline Like / Share by the city label. */
function EventDetailActionRow({ children }) {
  return (
    <div className="event-detail-actions hidden min-w-0 flex-nowrap items-center lg:absolute lg:right-6 lg:top-6 lg:flex lg:max-w-[18rem] lg:justify-end lg:gap-2 lg:overflow-visible">
      {children}
    </div>
  );
}

function MobileInfoIcon({ Icon }) {
  return (
    <span className="grid h-9 w-9 shrink-0 place-content-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand-100">
      <Icon className="h-4 w-4" aria-hidden />
    </span>
  );
}

const MOBILE_INFO_LABEL = "text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400";
const MOBILE_INFO_VALUE = "text-[13px] font-semibold leading-snug text-slate-900";

function EventDetailsPage() {
  const { slug } = useParams();
  const location = useLocation();
  const { isAuthenticated, user } = useAuth();
  const { selectedCity } = useCityFilter();
  const [event, setEvent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [trackedView, setTrackedView] = useState(false);
  const [trackedVendorHit, setTrackedVendorHit] = useState(false);
  const [showMobileBookBar, setShowMobileBookBar] = useState(false);
  const [detailChapter, setDetailChapter] = useState("story");
  const checkoutRef = useRef(null);
  const loadedListingRef = useRef(null);
  const ownerPreview = Boolean(location.state?.ownerPreview);

  useCanonicalListingUrl(event, eventDetailPath);

  useEffect(() => {
    let active = true;

    const cached = loadedListingRef.current;
    if (
      cached?.listing &&
      cached.ownerPreview === ownerPreview &&
      listingParamMatches(cached.listing, slug)
    ) {
      setLoading(false);
      return undefined;
    }

    async function loadEvent() {
      try {
        setLoading(true);
        setError(null);
        const response = await fetchEventById(slug, { ownerPreview });
        if (active) {
          const next = response?.data || null;
          setEvent(next);
          loadedListingRef.current = next ? { listing: next, ownerPreview } : null;
          if (!next) {
            setError({
              code: "EVENT_NOT_FOUND",
              title: "Event not found",
              message:
                "We couldn’t find this event. It may have been removed, or the link may be incorrect."
            });
          }
        }
      } catch (err) {
        if (active) {
          setEvent(null);
          loadedListingRef.current = null;
          setError(resolveEventLoadError(err));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadEvent();
    return () => {
      active = false;
    };
  }, [slug, ownerPreview]);

  useEffect(() => {
    if (!event?.id || trackedView) {
      return;
    }
    if (event.viewer_preview) {
      setTrackedView(true);
      return;
    }
    trackEventPageView({
      eventId: event.id,
      eventTitle: event.title,
      ticketMode: event.ticket_sales_mode
    });
    trackEventView(event.public_slug || event.id).catch(() => {});
    setTrackedView(true);
  }, [event?.id, event?.title, event?.ticket_sales_mode, event?.viewer_preview, trackedView]);

  useEffect(() => {
    if (!event?.id || trackedVendorHit || event.viewer_preview) {
      return;
    }
    const code = resolveVendorCodeForEvent(event.id, location.search);
    if (!code) {
      return;
    }
    setTrackedVendorHit(true);
    void recordVendorLinkHit(event.id, {
      vendor_code: code,
      session_key: getOrCreateVendorSessionKey(),
      path: location.pathname || undefined
    }).catch(() => {});
  }, [event?.id, event?.viewer_preview, location.search, location.pathname, trackedVendorHit]);

  // Event-level live presence (all visitors) — powers organizer "Live now".
  useEffect(() => {
    if (!event?.id || event.viewer_preview) {
      return undefined;
    }

    let cancelled = false;
    const sessionKey = getOrCreatePageSessionKey();
    const ping = () => {
      if (cancelled || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
        return;
      }
      void trackEventPresence(event.public_slug || event.id, { session_key: sessionKey });
    };

    ping();
    const intervalId = window.setInterval(ping, 30000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        ping();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [event?.id, event?.public_slug, event?.viewer_preview]);

  // Partner-link live presence — powers vendor "Live now".
  useEffect(() => {
    if (!event?.id || event.viewer_preview) {
      return undefined;
    }
    const code = resolveVendorCodeForEvent(event.id, location.search);
    if (!code) {
      return undefined;
    }

    let cancelled = false;
    const sessionKey = getOrCreateVendorSessionKey();
    const sendHeartbeat = () => {
      if (cancelled || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
        return;
      }
      void recordVendorLinkHit(event.id, {
        vendor_code: code,
        session_key: sessionKey,
        path: location.pathname || undefined,
        heartbeat: true
      }).catch(() => {});
    };

    sendHeartbeat();
    const intervalId = window.setInterval(sendHeartbeat, 30000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        sendHeartbeat();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [event?.id, event?.viewer_preview, location.search, location.pathname]);

  useEffect(() => {
    setTrackedView(false);
    setTrackedVendorHit(false);
  }, [slug]);

  useEffect(() => {
    if (!event?.title) {
      return undefined;
    }
    const previousTitle = document.title;
    document.title = `${event.title} | Book My Tickets`;
    return () => {
      document.title = previousTitle;
    };
  }, [event?.title]);

  useRouteContentReady(loading);

  useEffect(() => {
    const node = checkoutRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      return undefined;
    }
    // Tickets chapter already shows checkout; keep the sticky bar for Story/Place only.
    if (detailChapter === "tickets") {
      setShowMobileBookBar(false);
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setShowMobileBookBar(!entry.isIntersecting);
      },
      { threshold: 0.15, rootMargin: "0px 0px -120px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [event?.id, loading, detailChapter]);

  const pricePerDay = resolveEventListPrice(event);

  if (loading) {
    return (
      <>
        <p className="hidden text-sm text-slate-500 lg:block">Loading event details...</p>
        <div className="space-y-3 lg:hidden" aria-busy="true" aria-label="Loading event details">
          <div className="h-48 animate-pulse rounded-3xl bg-slate-200" />
          <div className="h-6 w-2/3 animate-pulse rounded-full bg-slate-200" />
          <div className="h-4 w-1/2 animate-pulse rounded-full bg-slate-100" />
        </div>
      </>
    );
  }

  if (!event || error) {
    const title = error?.title || "Event not found";
    const message =
      error?.message ||
      "We couldn’t find this event. It may have been removed, or the link may be incorrect.";
    return (
      <div className="mx-auto max-w-xl rounded-3xl border border-slate-200 bg-gradient-to-b from-white to-slate-50 px-6 py-10 text-center shadow-soft sm:px-10">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Book My Tickets</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 sm:text-[1.75rem]">{title}</h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-slate-600 sm:text-[15px]">{message}</p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link
            to="/events"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-brand-600 px-5 text-sm font-semibold text-white sm:w-auto"
          >
            Browse events
          </Link>
          <Link
            to="/"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 sm:w-auto"
          >
            Go to home
          </Link>
        </div>
      </div>
    );
  }

  const highlights = parseHighlights(event.event_highlights);
  const isPreSale = isEventPreSale(event);
  const venueAnnounced = eventHasAnnouncedVenue(event);
  const venueName = venueAnnounced
    ? String(event.venue_name || event.venue).trim()
    : "Venue to be announced";
  const mapEmbedUrl = venueAnnounced || event.venue_address || event.google_maps_link
    ? getEmbedMapUrl(event.google_maps_link, venueAnnounced ? venueName : "", event.venue_address)
    : null;
  const cityLine =
    isPreSale && preSaleCityLabels(event).length
      ? preSaleCityLabels(event).join(" · ")
      : event.city_name || "City";
  const isGuest = !isAuthenticated;
  const isYayDealEvent =
    event.is_yay_deal_event === 1 ||
    event.is_yay_deal_event === true ||
    String(event.is_yay_deal_event || "") === "1";
  const ticketSalesMode = normalizeEventTicketSalesMode(event.ticket_sales_mode);
  const acceptsBookings =
    event.accept_bookings === undefined || event.accept_bookings === null
      ? true
      : event.accept_bookings !== false &&
        event.accept_bookings !== 0 &&
        String(event.accept_bookings) !== "false" &&
        String(event.accept_bookings) !== "0";
  const eventHasEnded = isEventPast(event);
  const isSoldOut =
    event.sold_out === true ||
    event.sold_out === 1 ||
    String(event.sold_out || "") === "1";
  // Sold out blocks the public waitlist page. The owning organizer still books normally.
  const showSoldOutGate = isSoldOut && !viewerOwnsEvent(event, user);
  const aboutText = event.description || "No event description provided yet.";

  const durationText = formatEventDuration(event.duration_hours, event.duration_minutes);
  const mobileFacts = [
    { key: "duration", label: "Duration", value: durationText, Icon: Clock },
    { key: "age", label: "Age", value: event.age_limit || "All Ages", Icon: Users },
    { key: "languages", label: "Languages", value: event.languages, Icon: Globe },
    { key: "genres", label: "Genres", value: event.genres, Icon: Mic }
  ].filter((fact) => String(fact.value || "").trim());
  const promoVideos = parsePromoVideoUrls(event.promo_video_urls);
  const hasPromoVideos = promoVideos.length > 0;
  const phoneChapter = (id) => (detailChapter === id ? "" : "max-lg:hidden");
  const eventChapters = [
    { id: "story", label: "About", Icon: BookOpen },
    { id: "tickets", label: "Tickets", Icon: Ticket, accent: true }
  ];
  const openChapter = (id) => {
    setDetailChapter(id);
    if (id !== "tickets") return;
    window.requestAnimationFrame(() => {
      checkoutRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const renderEventActionControls = () => (
    <>
      <ListingFavoriteButton
        listingType="event"
        listingId={event.id}
        embedded
        label="Like"
        className="event-action-btn"
      />
      {event.sponsor_inquiry_enabled &&
      (event.sponsor_contact_email || event.sponsor_contact_phone) ? (
        <BecomeSponsorButton
          email={event.sponsor_contact_email}
          phone={event.sponsor_contact_phone}
          eventTitle={event.title}
        />
      ) : null}
      {event.influencer_partner_enabled &&
      (event.influencer_partner_contact_email || event.influencer_partner_contact_phone) ? (
        <BecomeInfluencerPartnerButton
          email={event.influencer_partner_contact_email}
          phone={event.influencer_partner_contact_phone}
          eventTitle={event.title}
        />
      ) : null}
      <ShareListingButton
        url={absoluteListingUrl(eventDetailPath(event))}
        title={event.title}
        listingType="event"
        className="event-action-btn inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-sm ring-1 ring-slate-900/[0.03] backdrop-blur-sm transition hover:border-slate-300 hover:bg-white hover:text-slate-900 hover:shadow-md lg:px-3 lg:min-h-0"
      />
    </>
  );

  return (
    <motion.div
      /* Opacity only — a Y transform on this wrapper breaks `position: sticky` on the ticket cart. */
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="space-y-4 lg:space-y-6"
    >
      {event.viewer_preview ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p className="font-semibold">Preview only — this event is not visible on the public site.</p>
          <p className="mt-0.5 text-amber-900/80">
            Visitors will not see this listing until it is approved and set to Active.
          </p>
        </div>
      ) : null}
      <EventDetailBanner
        event={event}
        title={event.title}
        guestLocked={false}
        promoVideos={promoVideos}
        videoGuestLocked={false}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,400px)] lg:items-start lg:gap-8">
        <div className="relative rounded-2xl border border-slate-200/90 bg-white p-4 shadow-soft ring-1 ring-slate-900/[0.04] sm:p-5 lg:rounded-3xl lg:border-slate-200 lg:p-6 lg:shadow-sm lg:ring-0">
          <EventDetailActionRow>{renderEventActionControls()}</EventDetailActionRow>
          <div className="mb-1 flex items-center justify-between gap-3 lg:mb-2 lg:block">
            <p
              className={`min-w-0 truncate text-xs font-bold uppercase tracking-[0.16em] text-slate-500 lg:whitespace-normal lg:text-sm lg:font-normal lg:tracking-normal ${
                event.sponsor_inquiry_enabled || event.influencer_partner_enabled
                  ? "lg:pr-80"
                  : "lg:pr-32"
              }`}
            >
              {cityLine}
            </p>
            <div className="flex shrink-0 items-center gap-2 lg:hidden">
              <ListingFavoriteButton
                listingType="event"
                listingId={event.id}
                embedded
                className="!h-10 !w-10"
              />
              <ShareListingButton
                url={absoluteListingUrl(eventDetailPath(event))}
                title={event.title}
                listingType="event"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200/90 bg-white/95 text-slate-700 shadow-sm ring-1 ring-slate-900/[0.03] transition active:scale-95 [&_.event-action-label]:sr-only"
              />
            </div>
          </div>
          <h1
            className={`text-[1.15rem] font-bold leading-[1.2] tracking-tight text-slate-900 sm:text-2xl lg:text-3xl ${
              event.sponsor_inquiry_enabled || event.influencer_partner_enabled ? "lg:pr-80" : "lg:pr-8"
            }`}
          >
            {event.title}
          </h1>

          <div className="sticky top-16 z-30 -mx-4 mt-3 border-y border-slate-200/80 bg-white/95 px-3 py-2 backdrop-blur sm:top-20 sm:-mx-5 lg:hidden">
            <div role="tablist" aria-label="Event chapters" className="grid grid-cols-2 gap-1 rounded-full bg-slate-100 p-1">
              {eventChapters.map(({ id, label, Icon, accent }) => {
                const selected = detailChapter === id;
                const tabClass = accent
                  ? selected
                    ? "bg-gradient-to-r from-brand-700 via-rose-500 to-fuchsia-500 text-white shadow-md shadow-rose-500/35"
                    : "bg-gradient-to-r from-rose-100 via-pink-50 to-fuchsia-100 text-rose-700 ring-1 ring-rose-200/90"
                  : selected
                    ? "bg-slate-900 text-white shadow-sm"
                    : "text-slate-600";
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    id={`event-chapter-${id}`}
                    aria-selected={selected}
                    aria-controls={id === "tickets" ? "event-ticket-checkout" : `event-panel-${id}`}
                    onClick={() => openChapter(id)}
                    className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-2 text-sm font-semibold transition ${tabClass}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {isHomeFeaturedEvent(event) ? (
            <div className="mt-3">
              <HomeSpotlightChip />
            </div>
          ) : null}

          {Array.isArray(event.tags) && event.tags.length ? (
            <div className="mt-3 hidden lg:block">
              <LandingTagList
                tags={event.tags}
                classFor={() =>
                  "rounded-full border border-slate-200/90 bg-slate-50 px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 lg:px-3 lg:py-1 lg:text-[11px]"
                }
                mobileClassName="hidden"
                desktopClassName="hidden flex-wrap items-center gap-2 lg:flex"
              />
            </div>
          ) : null}

          <section
            aria-label="Event details"
            className="mt-3 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:mt-4"
          >
            <div className="grid grid-cols-2 divide-x divide-slate-100">
              <div className="flex min-w-0 items-center gap-2.5 px-3.5 py-3">
                <MobileInfoIcon Icon={FiCalendar} />
                <div className="min-w-0">
                  <p className={MOBILE_INFO_LABEL}>Date</p>
                  <p className={`truncate ${MOBILE_INFO_VALUE}`}>{formatEventScheduleLabel(event, isPreSale)}</p>
                </div>
              </div>
              <div className="flex min-w-0 items-center gap-2.5 px-3.5 py-3">
                <MobileInfoIcon Icon={FiClock} />
                <div className="min-w-0">
                  <p className={MOBILE_INFO_LABEL}>Time</p>
                  <p className={`truncate ${MOBILE_INFO_VALUE}`}>
                    {event.event_time
                      ? formatTime12Hour(event.event_time)
                      : isPreSale
                        ? "Time to be announced"
                        : formatTime12Hour(event.event_time)}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid border-t border-slate-100 lg:grid-cols-2 lg:divide-x lg:divide-slate-100">
              <div className="flex items-start gap-2.5 px-3.5 py-3">
                <MobileInfoIcon Icon={FiMapPin} />
                <div className="min-w-0 flex-1">
                  <p className={MOBILE_INFO_LABEL}>Venue</p>
                  <p className={`break-words ${MOBILE_INFO_VALUE}`}>{venueName}</p>
                  {event.venue_address ? (
                    <p className="mt-0.5 break-words text-xs font-medium text-slate-500">{event.venue_address}</p>
                  ) : null}
                </div>
              </div>

              <div className="flex items-start gap-2.5 border-t border-slate-100 px-3.5 py-3 lg:border-t-0">
                <MobileInfoIcon Icon={FiUser} />
                <div className="min-w-0 flex-1">
                  <p className={MOBILE_INFO_LABEL}>Hosted by</p>
                  <p className={`break-words ${MOBILE_INFO_VALUE}`}>{event.organizer_name || "Event Organizer"}</p>
                </div>
              </div>
            </div>

            {mobileFacts.length ? (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-3 border-t border-slate-100 bg-slate-50/70 px-3.5 py-3 lg:grid-cols-4 lg:gap-x-4">
                {mobileFacts.map(({ key, label, value, Icon }) => (
                  <div key={key} className="min-w-0">
                    <dt className={`flex items-center gap-1.5 ${MOBILE_INFO_LABEL}`}>
                      <Icon size={12} className="shrink-0 text-slate-400" aria-hidden />
                      {label}
                    </dt>
                    <dd className={`mt-0.5 break-words ${MOBILE_INFO_VALUE}`}>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </section>

          <div id="event-panel-story" className={`mt-5 border-t border-slate-100 pt-5 lg:mt-5 ${phoneChapter("story")}`}>
            <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500 lg:text-base lg:font-semibold lg:normal-case lg:tracking-normal lg:text-slate-900">
              About this event
            </h2>
            <div className="mt-2">
              <RichTextContent html={aboutText} />
            </div>
          </div>
          {isYayDealEvent ? (
            <div className={`mt-5 rounded-2xl border border-amber-200/90 bg-gradient-to-br from-amber-50 to-amber-50/40 p-4 lg:rounded-2xl lg:p-4 ${phoneChapter("story")}`}>
              <p className="text-sm font-semibold text-slate-900">{EXCLUSIVE_DEAL_EVENT_LABEL} — discount code</p>
              {event.deal_event_discount_code ? (
                <p className="mt-2 inline-flex rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
                  Code: {event.deal_event_discount_code}
                </p>
              ) : (
                <p className="mt-2 text-sm text-slate-600">No discount code was provided for this event.</p>
              )}
            </div>
          ) : null}

          {hasPromoVideos ? (
            <div className={`mt-5 border-t border-slate-100 pt-5 lg:mt-5 ${phoneChapter("story")}`}>
              <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500 lg:text-base lg:font-semibold lg:normal-case lg:tracking-normal lg:text-slate-900">
                Promo Video{promoVideos.length === 1 ? "" : "s"}
              </h2>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {promoVideos.map((watchUrl, index) => (
                  <a
                    key={watchUrl}
                    href={watchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex min-h-[44px] flex-1 items-center gap-3 rounded-xl border border-slate-200/90 bg-gradient-to-r from-white to-slate-50/80 px-4 py-3 text-left shadow-sm transition hover:border-rose-200/90 hover:from-rose-50/40 hover:to-white hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500 sm:min-w-[220px] sm:flex-none lg:min-h-0 lg:py-2.5"
                  >
                    <span className="grid h-10 w-10 shrink-0 place-content-center rounded-lg bg-red-600 text-white shadow-sm ring-1 ring-red-700/20 transition group-hover:bg-red-700">
                      <FiYoutube className="h-5 w-5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-slate-900 group-hover:text-rose-950">
                        {promoVideos.length === 1 ? "Watch promo video" : `Watch promo video ${index + 1}`}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-slate-500">Opens on YouTube</span>
                    </span>
                  </a>
                ))}
              </div>
            </div>
          ) : null}

          {(event.sponsor_inquiry_enabled &&
            (event.sponsor_contact_email || event.sponsor_contact_phone)) ||
          (event.influencer_partner_enabled &&
            (event.influencer_partner_contact_email || event.influencer_partner_contact_phone)) ? (
            <div className={`mt-5 space-y-4 border-t border-slate-100 pt-5 lg:mt-5 ${phoneChapter("story")}`}>
              {event.sponsor_inquiry_enabled &&
              (event.sponsor_contact_email || event.sponsor_contact_phone) ? (
                <EventSponsorContactDetails
                  variant="sponsor"
                  email={event.sponsor_contact_email}
                  phone={event.sponsor_contact_phone}
                  eventTitle={event.title}
                />
              ) : null}
              {event.influencer_partner_enabled &&
              (event.influencer_partner_contact_email || event.influencer_partner_contact_phone) ? (
                <EventSponsorContactDetails
                  variant="influencer"
                  email={event.influencer_partner_contact_email}
                  phone={event.influencer_partner_contact_phone}
                  eventTitle={event.title}
                />
              ) : null}
            </div>
          ) : null}

          {highlights.length > 0 ? (
            <div className={`mt-5 border-t border-slate-100 pt-5 lg:mt-5 ${phoneChapter("story")}`}>
              <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500 lg:text-base lg:font-semibold lg:normal-case lg:tracking-normal lg:text-slate-900">
                Event Highlights
              </h2>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {highlights.map((item) => (
                  <div
                    key={item}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3 py-2.5 text-[13px] text-slate-700 shadow-sm lg:py-2 lg:text-sm"
                  >
                    <CheckCircle size={16} className="shrink-0 text-emerald-600" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div id="event-panel-place" className={`mt-5 border-t border-slate-100 pt-5 lg:mt-5 ${phoneChapter("story")}`}>
            <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500 lg:text-base lg:font-semibold lg:normal-case lg:tracking-normal lg:text-slate-900">
              Location
            </h2>
            <div className="mt-3 space-y-2 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">{venueName}</p>
              {event.venue_address ? <p className="text-[15px] leading-relaxed lg:text-sm">{event.venue_address}</p> : null}
              {!event.venue_address ? (
                <p className="text-slate-500">
                  {isPreSale
                    ? "We’ll share the full address once the venue is confirmed."
                    : "Address not provided."}
                </p>
              ) : null}
            </div>

            {mapEmbedUrl ? (
              <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 lg:rounded-2xl">
                <iframe
                  title="Event location map"
                  src={mapEmbedUrl}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  className="h-52 w-full sm:h-60 md:h-64 lg:h-72"
                  allowFullScreen
                />
              </div>
            ) : null}
          </div>

          <Link
            to="/events"
            className={`mt-5 flex w-full items-center justify-center rounded-xl border border-dashed border-brand-300/70 bg-brand-50/50 py-3 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 lg:mt-5 lg:inline-flex lg:w-auto lg:border-0 lg:bg-transparent lg:py-0 lg:text-brand-600 ${phoneChapter("story")}`}
          >
            Browse more events
          </Link>
        </div>

        <aside
          ref={checkoutRef}
          id="event-ticket-checkout"
          className={`scroll-mt-28 lg:self-start ${phoneChapter("tickets")}`}
        >
          <div className="lg:sticky lg:top-24 lg:z-10">
            {eventHasEnded ? (
              <PastEventTicketsNotice />
            ) : showSoldOutGate ? (
              <EventSoldOutWaitlistPanel event={event} />
            ) : isPreSale ? (
              <EventPreSalePanel event={event} />
            ) : ticketSalesMode === "platform" && acceptsBookings ? (
              <Suspense
                fallback={
                  <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-soft">
                    Loading checkout…
                  </div>
                }
              >
                <EventTicketCheckoutPanel event={event} guestMode={!isAuthenticated} />
              </Suspense>
            ) : ticketSalesMode === "platform" && !acceptsBookings ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-6 text-center shadow-soft">
                <p className="text-base font-semibold text-amber-950">Ticket sales are paused</p>
                <p className="mt-1 text-sm leading-relaxed text-amber-900/80">
                  Tickets aren’t on sale for this event right now. You’re welcome to check back later, or reach out
                  to the organizer if you have questions.
                </p>
              </div>
            ) : (
              <EventAirbnbBookingShell
                event={event}
                ticketSalesMode={ticketSalesMode}
                isGuest={isGuest}
                scheduleLabel={formatEventScheduleLabel(event, isPreSale)}
                timeLabel={formatTime12Hour(event.event_time)}
                pricePerDay={pricePerDay}
              />
            )}
          </div>
        </aside>
      </div>
      {showMobileBookBar ? (
        <div
          className="fixed inset-x-0 z-[46] px-3 lg:hidden"
          style={{ bottom: "calc(4rem + env(safe-area-inset-bottom))" }}
        >
          <div className="mx-auto flex w-full max-w-lg min-w-0 items-center gap-3 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 shadow-soft backdrop-blur">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                {eventHasEnded || showSoldOutGate || isPreSale ? "Tickets" : acceptsBookings ? "From" : "Tickets"}
              </p>
              <p className="truncate text-sm font-semibold tabular-nums text-slate-900">
                {eventHasEnded
                  ? "Event ended"
                  : showSoldOutGate
                    ? "Sold out"
                    : isPreSale
                      ? "Pre-sale"
                      : acceptsBookings
                        ? pricePerDay != null
                          ? formatCurrency(pricePerDay)
                          : "See tickets"
                        : "Sales paused"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openChapter("tickets")}
              className={`inline-flex h-11 shrink-0 items-center justify-center rounded-full px-4 text-sm font-semibold active:scale-[0.98] ${
                eventHasEnded || showSoldOutGate || isPreSale || !acceptsBookings
                  ? "border border-slate-300 bg-white text-slate-700"
                  : "bg-brand-600 text-white"
              }`}
            >
              {eventHasEnded
                ? "See details"
                : showSoldOutGate
                  ? "Join waitlist"
                  : isPreSale
                    ? "Join pre-sale"
                    : acceptsBookings
                      ? "Book tickets"
                      : "View details"}
            </button>
          </div>
        </div>
      ) : null}
    </motion.div>
  );
}

function formatEventScheduleLabel(event, isPreSale = false) {
  const toDate = (value) => formatDateUS(value);
  if (event.schedule_type === "range" && event.event_start_date && event.event_end_date) {
    return `${toDate(event.event_start_date)} - ${toDate(event.event_end_date)}`;
  }
  const dates = Array.isArray(event.event_dates) ? event.event_dates : [];
  if (event.schedule_type === "multiple" && dates.length > 1) {
    return `${dates.length} dates available`;
  }
  if (event.schedule_type === "multiple" && dates.length === 1) {
    return toDate(dates[0]);
  }
  const label = toDate(event?.event_date || "");
  if (label) {
    return label;
  }
  return isPreSale ? "Date to be announced" : "";
}

export default EventDetailsPage;
